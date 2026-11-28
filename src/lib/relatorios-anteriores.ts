/**
 * Relatórios de exercícios escriturados por outro contador (puro, roda no cliente e no servidor): tipos aceitos e a
 * normalização das linhas lidas de um balancete/balanço para a revisão dos Saldos iniciais.
 */
import type { LinhaCsv } from "./abertura";
import { cents } from "./format";

export const TIPOS_ANTERIOR = {
  balanco: "Balanço Patrimonial",
  dre: "DRE",
  balancete: "Balancete",
  diario: "Livro Diário",
  razao: "Livro Razão",
  outro: "Outro",
} as const;
export type TipoAnterior = keyof typeof TIPOS_ANTERIOR;
export const ehTipoAnterior = (t: string): t is TipoAnterior => t in TIPOS_ANTERIOR;

/** Só Balanço e Balancete têm os saldos por conta para virar saldos iniciais. */
export const viraSaldos = (t: TipoAnterior) => t === "balanco" || t === "balancete";

export const MIME_ANTERIOR: Record<string, string> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  csv: "text/csv",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};
export const MAX_ANTERIOR = 20 * 1024 * 1024;
const extensao = (nome: string) => (nome.includes(".") ? nome.toLowerCase().split(".").pop()! : "");
export const mimeAnterior = (nome: string) => MIME_ANTERIOR[extensao(nome)] ?? null;

/**
 * Tira as linhas de grupo/total do balancete de origem: código que é pai de outro código da lista ("1.1" de "1.1.01").
 * Sem isso o grupo "Fornecedores" do outro contador casaria por nome com a analítica e somaria em dobro.
 */
export function semGrupos(linhas: LinhaCsv[]) {
  const codigos = linhas.map((l) => l.codigo).filter(Boolean);
  const pai = (c: string) => !!c && codigos.some((x) => x !== c && x.startsWith(`${c}.`));
  const ficam = linhas.filter((l) => !pai(l.codigo) && !(!l.codigo && /^total/i.test(l.nome.trim())));
  return { linhas: ficam, grupos: linhas.length - ficam.length };
}

/** Linha como a IA devolve do PDF/imagem: saldo final (positivo) no lado D/C, seção e se é total de grupo. */
export type LinhaIA = {
  codigo: string; nome: string; saldo: number; natureza: "D" | "C" | ""; secao: "ativo" | "passivo" | "pl" | "resultado" | ""; totalizador: boolean;
};

/**
 * Linhas da IA → linhas da revisão (mesmo formato do CSV). Totais de grupo e contas de resultado ficam de fora
 * (`ignoradas`): o resultado do ano entra na abertura pela diferença em Lucros/Prejuízos acumulados.
 */
export function linhasDaIA(rows: LinhaIA[]) {
  const linhas: LinhaCsv[] = [];
  let ignoradas = 0;
  rows.forEach((r, i) => {
    const saldo = Number.isFinite(r.saldo) ? cents(Math.abs(r.saldo)) : 0;
    if (r.totalizador || r.secao === "resultado") return void ignoradas++;
    if (!saldo || (!r.codigo.trim() && !r.nome.trim())) return;
    // saldo negativo sem lado: credor (convenção de balancete exportado com sinal)
    const natureza = r.natureza || (r.saldo < 0 ? "C" : null);
    linhas.push({ linha: i + 1, codigo: r.codigo.trim(), nome: r.nome.replace(/\s+/g, " ").trim(), saldo, natureza });
  });
  return { linhas, ignoradas };
}
