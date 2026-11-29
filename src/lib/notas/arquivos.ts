/** Arquivos (.xml ou .zip com XMLs) → notas lidas e os ignorados com o motivo. Mesmo caminho no navegador e no servidor. */
import { lerNota, NaoENota, type NotaLida } from "./index";
import { decodificarXml } from "./xml";
import { lerZip } from "./zip";

export type ArquivoNota = { nome: string; bytes: Uint8Array; documentoId?: string };
export type NotaDoArquivo = { arquivo: string; nota: NotaLida; documentoId?: string };
/**
 * `documentoId`: o arquivo do portal de onde veio; com algo ignorado que não seja `esperado` (evento, nota cancelada), ele não
 * sai de "Novo" ao registrar as notas.
 */
export type Ignorado = { arquivo: string; motivo: string; documentoId?: string; esperado?: boolean };

export const MAX_BYTES_ARQUIVO = 25 * 1024 * 1024;

export async function lerArquivosDeNotas(arquivos: ArquivoNota[]) {
  const lidas: NotaDoArquivo[] = [];
  const ignorados: Ignorado[] = [];
  for (const f of arquivos) {
    const doc = f.documentoId ? { documentoId: f.documentoId } : {};
    const fora = (arquivo: string, motivo: string, esperado = false) => ignorados.push({ arquivo, motivo, ...doc, ...(esperado ? { esperado } : {}) });
    const ler = (arquivo: string, bytes: Uint8Array) => {
      try {
        lidas.push({ arquivo, nota: lerNota(decodificarXml(bytes)), ...doc });
      } catch (e) {
        fora(arquivo, (e as Error).message, e instanceof NaoENota);
      }
    };
    if (f.bytes.length > MAX_BYTES_ARQUIVO) { fora(f.nome, "Arquivo passa de 25 MB"); continue; }
    if (/\.zip$/i.test(f.nome)) {
      try {
        const xs = (await lerZip(f.bytes)).filter((a) => /\.xml$/i.test(a.nome));
        if (!xs.length) fora(f.nome, "Nenhum XML dentro do .zip");
        for (const a of xs) ler(`${f.nome} › ${a.nome}`, a.dados);
      } catch (e) {
        fora(f.nome, (e as Error).message);
      }
    } else if (/\.xml$/i.test(f.nome)) ler(f.nome, f.bytes);
    else fora(f.nome, "Formato não suportado (use .xml ou .zip)");
  }
  return { lidas, ignorados };
}
