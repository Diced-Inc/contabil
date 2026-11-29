/** Arquivos (.xml ou .zip com XMLs) → notas lidas e os ignorados com o motivo. Mesmo caminho no navegador e no servidor. */
import { lerNota, type NotaLida } from "./index";
import { decodificarXml } from "./xml";
import { lerZip } from "./zip";

export type ArquivoNota = { nome: string; bytes: Uint8Array; documentoId?: string };
export type NotaDoArquivo = { arquivo: string; nota: NotaLida; documentoId?: string };
export type Ignorado = { arquivo: string; motivo: string };

export const MAX_BYTES_ARQUIVO = 25 * 1024 * 1024;

export async function lerArquivosDeNotas(arquivos: ArquivoNota[]) {
  const lidas: NotaDoArquivo[] = [];
  const ignorados: Ignorado[] = [];
  const ler = (arquivo: string, bytes: Uint8Array, documentoId?: string) => {
    try {
      lidas.push({ arquivo, nota: lerNota(decodificarXml(bytes)), ...(documentoId ? { documentoId } : {}) });
    } catch (e) {
      ignorados.push({ arquivo, motivo: (e as Error).message });
    }
  };
  for (const f of arquivos) {
    if (f.bytes.length > MAX_BYTES_ARQUIVO) { ignorados.push({ arquivo: f.nome, motivo: "Arquivo passa de 25 MB" }); continue; }
    if (/\.zip$/i.test(f.nome)) {
      try {
        const xs = (await lerZip(f.bytes)).filter((a) => /\.xml$/i.test(a.nome));
        if (!xs.length) ignorados.push({ arquivo: f.nome, motivo: "Nenhum XML dentro do .zip" });
        for (const a of xs) ler(`${f.nome} › ${a.nome}`, a.dados, f.documentoId);
      } catch (e) {
        ignorados.push({ arquivo: f.nome, motivo: (e as Error).message });
      }
    } else if (/\.xml$/i.test(f.nome)) ler(f.nome, f.bytes, f.documentoId);
    else ignorados.push({ arquivo: f.nome, motivo: "Formato não suportado (use .xml ou .zip)" });
  }
  return { lidas, ignorados };
}
