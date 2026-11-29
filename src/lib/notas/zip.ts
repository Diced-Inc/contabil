/**
 * Lê um .zip sem dependência: diretório central + DecompressionStream("deflate-raw") (nativo no navegador e no Node 18+).
 * Só "stored" (0) e "deflate" (8); pastas e outros métodos são ignorados. `maxBytes` limita o total descompactado
 * (zip-bomb em arquivo enviado pelo cliente): passa disso, erro.
 */
export type ArquivoZip = { nome: string; dados: Uint8Array };

const LIMITE = "Arquivo .zip grande demais depois de descompactado";

async function inflar(dados: Uint8Array, resta: number) {
  const leitor = new Blob([dados as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (let r = await leitor.read(); !r.done; r = await leitor.read()) {
    total += r.value.length;
    if (total > resta) { await leitor.cancel(); throw new Error(LIMITE); }
    partes.push(r.value);
  }
  const out = new Uint8Array(total);
  let k = 0;
  for (const p of partes) { out.set(p, k); k += p.length; }
  return out;
}

export async function lerZip(buf: Uint8Array, { maxBytes = 200 * 1024 * 1024, maxArquivos = 5000 } = {}): Promise<ArquivoZip[]> {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let k = buf.length - 22; k >= Math.max(0, buf.length - 22 - 65_535); k--)
    if (v.getUint32(k, true) === 0x06054b50) { eocd = k; break; }
  if (eocd < 0) throw new Error("Arquivo .zip inválido");
  const total = v.getUint16(eocd + 10, true);
  if (total > maxArquivos) throw new Error(`Arquivo .zip com mais de ${maxArquivos} arquivos`);
  let p = v.getUint32(eocd + 16, true);
  const nomes = new TextDecoder("utf-8");
  const out: ArquivoZip[] = [];
  let usados = 0;
  for (let n = 0; n < total; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("Arquivo .zip inválido");
    const metodo = v.getUint16(p + 10, true);
    const comprimido = v.getUint32(p + 20, true);
    const lenNome = v.getUint16(p + 28, true), lenExtra = v.getUint16(p + 30, true), lenComent = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const nome = nomes.decode(buf.subarray(p + 46, p + 46 + lenNome));
    p += 46 + lenNome + lenExtra + lenComent;
    if (nome.endsWith("/") || (metodo !== 0 && metodo !== 8)) continue;
    const ini = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const bruto = buf.subarray(ini, ini + comprimido);
    if (metodo === 0 && usados + bruto.length > maxBytes) throw new Error(LIMITE);
    const dados = metodo === 0 ? bruto.slice() : await inflar(bruto, maxBytes - usados);
    usados += dados.length;
    out.push({ nome, dados });
  }
  return out;
}
