/**
 * Conta de contrapartida sugerida para cada nota importada (puro): histórico da contraparte > regra > IA.
 * A contrapartida é a receita (a receber) ou o custo/despesa/estoque/imobilizado (a pagar); Clientes e Fornecedores são a
 * conta do próprio título e nunca entram aqui (contas de papel ficam fora de tudo).
 */
import { primeiraRegra, type RegraLike } from "../classificacao/regras";
import { contasDeContrapartida } from "../operacoes";
import type { Direcao } from "./index";

export type OrigemSugestao = "historico" | "regra" | "ia";
export type SugestaoConta = { contaId: string; origem: OrigemSugestao; confianca?: number; motivo?: string };
export type ContaPlano = { id: string; codigo: string; nome: string; natureza: "D" | "C"; papel: string | null };

const em = (codigo: string, prefixo: string) => codigo === prefixo || codigo.startsWith(`${prefixo}.`);

/** Grupos que a IA pode sugerir: receita (3.1, natureza credora) a receber; custo/despesa (3.2), estoque (1.1.3), imobilizado (1.3.3) e intangível (1.3.4) a pagar. */
const GRUPOS_IA: Record<Direcao, { prefixos: string[]; natureza: "D" | "C" }> = {
  receber: { prefixos: ["3.1"], natureza: "C" },
  pagar: { prefixos: ["3.2", "1.1.3", "1.3.3", "1.3.4"], natureza: "D" },
};

/** Contas que a IA pode sugerir na direção (sem papel; sem redutoras como deduções e depreciação acumulada). */
export function contasParaIA<T extends ContaPlano>(contas: T[], d: Direcao): T[] {
  const g = GRUPOS_IA[d];
  return contas.filter((c) => !c.papel && c.natureza === g.natureza && g.prefixos.some((p) => em(c.codigo, p)));
}

/** Contas aceitas como contrapartida (as mesmas do seletor): valem para histórico e regra, que são escolhas do contador. */
export const idsDeContrapartida = (contas: ContaPlano[], d: Direcao) => new Set(contasDeContrapartida(contas, d).map((c) => c.id));

export type NotaParaSugerir = { direcao: Direcao; contraparte: { documento: string; nome: string } };

/** Chave do histórico: direção + documento da contraparte. */
export const chaveHistorico = (d: Direcao, documento: string) => `${d}|${documento}`;

/**
 * Histórico (última conta usada com a mesma contraparte, na mesma direção) e, sem ele, a primeira regra ativa cujo padrão
 * casa com o nome/documento da contraparte. Regras de valor exato não fazem sentido para nota; regra (ou histórico) que
 * aponta para conta inválida como contrapartida (Fornecedores, banco) é ignorada, para não esconder uma regra válida depois.
 */
export function sugestaoDeterministica<R extends RegraLike>(
  n: NotaParaSugerir, historico: ReadonlyMap<string, string>, regras: R[], validas: ReadonlySet<string>,
): SugestaoConta | null {
  const h = n.contraparte.documento && historico.get(chaveHistorico(n.direcao, n.contraparte.documento));
  if (h && validas.has(h)) return { contaId: h, origem: "historico" };
  const aplicaveis = regras.filter((r) => r.tipoMatch !== "valor_exato" && validas.has(r.contaId));
  const memo = `${n.contraparte.nome} ${n.contraparte.documento}`.trim();
  const r = memo && primeiraRegra(aplicaveis, { memo, valor: n.direcao === "receber" ? "1" : "-1", data: "" });
  return r ? { contaId: r.contaId, origem: "regra" } : null;
}

export type ItemRespostaIA = { n: number; conta_codigo: string; confianca: number; motivo: string };

/**
 * Valida a resposta da IA para um lote de `total` notas: só códigos permitidos para a direção de cada nota; n fora da
 * faixa ou repetido (ambíguo) sai. Devolve índice (0-based) → sugestão.
 */
export function validarRespostaIA(
  itens: ItemRespostaIA[], direcoes: Direcao[], permitidas: Record<Direcao, ReadonlyMap<string, string>>,
): Map<number, { contaId: string; confianca: number; motivo: string }> {
  const r = new Map<number, { contaId: string; confianca: number; motivo: string }>();
  const repetidos = new Set<number>();
  for (const it of itens) {
    const i = it.n - 1;
    if (!Number.isInteger(i) || i < 0 || i >= direcoes.length) continue;
    const contaId = permitidas[direcoes[i]].get(it.conta_codigo);
    if (!contaId) continue;
    if (r.has(i)) repetidos.add(i);
    const confianca = Number.isFinite(it.confianca) ? Math.min(1, Math.max(0, it.confianca)) : 0;
    r.set(i, { contaId, confianca, motivo: String(it.motivo ?? "").slice(0, 200) });
  }
  for (const i of repetidos) r.delete(i);
  return r;
}

/** Confiança abaixo disso: a sugestão aparece destacada para revisão. */
export const CONFIANCA_BAIXA = 0.6;

/** Resumo dos itens para a descrição do título (e exemplo futuro da IA): "Notebook; Mouse (+3)". */
export function resumoItens(itens: { descricao: string }[], max = 160) {
  const ds = [...new Set(itens.map((i) => i.descricao.replace(/\s+/g, " ").trim()).filter(Boolean))];
  if (!ds.length) return "";
  let s = ds[0];
  let k = 1;
  for (; k < ds.length && s.length + ds[k].length + 2 <= max; k++) s += `; ${ds[k]}`;
  if (k < ds.length) s += ` (+${ds.length - k})`;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
