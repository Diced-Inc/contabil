/**
 * Sugestão de conta para as notas da revisão (servidor): histórico da contraparte > regra > IA em lotes paralelos.
 * A direção vem do chamador já recalculada pelo CNPJ da empresa.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { planoContas, regras } from "@/db/schema";
import type { Direcao, ItemNota, RetencaoNota } from "./index";
import { sugerirContasIA, type ExemploNotaIA, type NotaIA } from "./ia";
import { chaveHistorico, contasParaIA, idsDeContrapartida, sugestaoDeterministica, type ContaPlano, type SugestaoConta } from "./sugestao";

export const LOTE_IA_NOTAS = 15;
const PARALELO = 3;
const PRAZO_MS = 200_000; // folga sob os 300 s da função

export type NotaSugerir = {
  direcao: Direcao; contraparte: { documento: string; nome: string }; layout: string;
  bruto: string; retencoes: RetencaoNota[]; itens: ItemNota[];
};

/** Última contrapartida (lado da receita/custo, sem papel) de cada contraparte com título de nota, por direção. */
async function historico(empresaId: string, docs: string[]) {
  if (!docs.length) return new Map<string, string>();
  const rs = await db.execute<{ tipo: Direcao; doc: string; conta_id: string }>(sql`
    select distinct on (t.tipo, t.contraparte_documento) t.tipo, t.contraparte_documento as doc, p.conta_id
    from titulos t
    join partidas p on p.lancamento_id = t.lancamento_id
    join plano_contas pc on pc.id = p.conta_id
    where t.empresa_id = ${empresaId} and t.status <> 'cancelado' and t.origem in ('manual', 'nfe', 'nfse')
      and t.contraparte_documento in ${docs} and pc.papel is null
      and (case when t.tipo = 'receber' then p.credito > 0 else p.debito > 0 end)
    order by t.tipo, t.contraparte_documento, t.created_at desc, greatest(p.debito, p.credito) desc`);
  return new Map(rs.map((r) => [chaveHistorico(r.tipo, r.doc), r.conta_id]));
}

/** Few-shot: notas registradas mais recentes (contraparte, itens da descrição, conta), uma por contraparte e conta. */
async function exemplos(empresaId: string): Promise<ExemploNotaIA[]> {
  const rs = await db.execute<{ tipo: Direcao; contraparte: string; descricao: string; codigo: string }>(sql`
    select tipo, contraparte, descricao, codigo from (
      select distinct on (t.tipo, t.contraparte, pc.codigo) t.tipo, t.contraparte, t.descricao, pc.codigo, t.created_at
      from titulos t
      join partidas p on p.lancamento_id = t.lancamento_id
      join plano_contas pc on pc.id = p.conta_id
      where t.empresa_id = ${empresaId} and t.status <> 'cancelado' and t.origem in ('manual', 'nfe', 'nfse') and pc.papel is null
        and (case when t.tipo = 'receber' then p.credito > 0 else p.debito > 0 end)
      order by t.tipo, t.contraparte, pc.codigo, t.created_at desc
    ) x order by created_at desc limit 30`);
  return rs.map((r) => ({ direcao: r.tipo, contraparte: r.contraparte, descricao: r.descricao, contaCodigo: r.codigo }));
}

export async function sugerirContasDasNotas(empresaId: string, notas: NotaSugerir[], { ia = true } = {}) {
  const [contas, regrasAtivas, hist] = await Promise.all([
    db.select({ id: planoContas.id, codigo: planoContas.codigo, nome: planoContas.nome, natureza: planoContas.natureza, papel: planoContas.papel })
      .from(planoContas)
      .where(and(eq(planoContas.empresaId, empresaId), eq(planoContas.tipo, "analitica"), eq(planoContas.ativa, true))) as Promise<ContaPlano[]>,
    db.select().from(regras).where(and(eq(regras.empresaId, empresaId), eq(regras.ativa, true))),
    historico(empresaId, [...new Set(notas.map((n) => n.contraparte.documento).filter(Boolean))]),
  ]);
  const validas = { receber: idsDeContrapartida(contas, "receber"), pagar: idsDeContrapartida(contas, "pagar") };
  const out: (SugestaoConta | null)[] = notas.map((n) => sugestaoDeterministica(n, hist, regrasAtivas, validas[n.direcao]));
  const erros: string[] = [];

  const faltam = notas.map((n, i) => ({ n, i })).filter((x) => !out[x.i]);
  if (!ia || !faltam.length) return { sugestoes: out, erros };
  if (!process.env.ANTHROPIC_API_KEY) return { sugestoes: out, erros: ["IA desativada: ANTHROPIC_API_KEY ausente"] };

  const contasIA = { receber: contasParaIA(contas, "receber"), pagar: contasParaIA(contas, "pagar") };
  const pool = await exemplos(empresaId);
  const prazo = Date.now() + PRAZO_MS;
  const fila: { n: NotaIA; i: number }[][] = [];
  for (let k = 0; k < faltam.length; k += LOTE_IA_NOTAS) fila.push(faltam.slice(k, k + LOTE_IA_NOTAS));

  const rodar = async (lote: { n: NotaIA; i: number }[]) => {
    const r = await sugerirContasIA(lote.map((x) => x.n), contasIA, pool, { timeoutMs: prazo - Date.now() });
    for (const [j, s] of r) out[lote[j].i] = { contaId: s.contaId, origem: "ia", confianca: s.confianca, motivo: s.motivo };
    return lote.filter((x) => !out[x.i]);
  };
  const trabalhador = async () => {
    for (let lote = fila.shift(); lote; lote = fila.shift()) {
      if (prazo - Date.now() < 30_000) return;
      try {
        const sobra = await rodar(lote);
        // nota que a IA pulou ou respondeu com conta fora da lista: mais uma tentativa só com elas
        if (sobra.length && prazo - Date.now() > 30_000) await rodar(sobra);
      } catch (e) {
        erros.push(`IA (lote de ${lote.length}): ${(e as Error)?.message ?? String(e)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALELO }, trabalhador));
  return { sugestoes: out, erros };
}
