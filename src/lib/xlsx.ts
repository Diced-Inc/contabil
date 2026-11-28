import { inflateRawSync } from "node:zlib";

/**
 * Leitor mínimo de XLSX (só servidor): a primeira planilha vira texto CSV com ";" para o mesmo leitor do balancete.
 * Zip pelo diretório central (tamanhos certos mesmo com data descriptor), entradas "stored" ou "deflate".
 * ponytail: sem estilos/datas/fórmulas (usa o valor em cache); balancete exportado só precisa de texto e número.
 */
function entradasZip(buf: Uint8Array) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--)
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("Arquivo XLSX inválido");
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, () => Uint8Array>();
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("Arquivo XLSX inválido");
    const metodo = dv.getUint16(p + 10, true);
    const tamanho = dv.getUint32(p + 20, true);
    const lNome = dv.getUint16(p + 28, true), lExtra = dv.getUint16(p + 30, true), lCom = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const nome = dec.decode(buf.subarray(p + 46, p + 46 + lNome));
    out.set(nome, () => {
      const ini = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const dados = buf.subarray(ini, ini + tamanho);
      if (metodo === 0) return dados;
      if (metodo === 8) return new Uint8Array(inflateRawSync(dados));
      throw new Error("Compressão do XLSX não suportada");
    });
    p += 46 + lNome + lExtra + lCom;
  }
  return out;
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const texto = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m);
/** Todo o texto dos <t> de um trecho (string simples ou rich text com vários <r><t>). */
const textos = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => texto(m[1])).join("");
const coluna = (ref: string) => [...ref.replace(/\d+$/, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
/** Número com 2 casas e vírgula: "1234.5" → "1234,50" ("1.234" seria lido como milhar). */
const numero = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) ? (Math.round(n * 100) / 100).toFixed(2).replace(".", ",") : v;
};
const celulaCsv = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function xlsxParaCsv(buf: Uint8Array): string {
  const zip = entradasZip(buf);
  const ler = (nome: string) => new TextDecoder().decode(zip.get(nome)!());
  const compartilhadas = zip.has("xl/sharedStrings.xml")
    ? [...ler("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textos(m[1]))
    : [];
  const planilha = zip.has("xl/worksheets/sheet1.xml")
    ? "xl/worksheets/sheet1.xml"
    : [...zip.keys()].filter((k) => /^xl\/worksheets\/[^/]+\.xml$/.test(k)).sort()[0];
  if (!planilha) throw new Error("XLSX sem planilha");
  const linhas: string[] = [];
  for (const [, corpo] of ler(planilha).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cel: string[] = [];
    for (const m of corpo.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = m[1], dentro = m[2] ?? "";
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const tipo = /\bt="(\w+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(dentro)?.[1];
      const valor = tipo === "s" ? compartilhadas[Number(v)] ?? ""
        : tipo === "inlineStr" ? textos(dentro)
          : tipo === "str" || tipo === "b" || tipo === "e" ? texto(v ?? "")
            : v !== undefined ? numero(v) : "";
      cel[ref ? coluna(ref) : cel.length] = valor.trim();
    }
    linhas.push(Array.from(cel, (x) => celulaCsv(x ?? "")).join(";"));
  }
  return linhas.join("\n");
}
