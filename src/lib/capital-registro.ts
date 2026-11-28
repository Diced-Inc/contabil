import { and, eq, inArray, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { empresas, partidas, lancamentos, planoContas } from "@/db/schema";
import { patrimonial } from "./abertura";
import { aberturaAtiva, primeiroMovimento, salvarAbertura } from "./abertura-registro";
import { caminhoCapital, contasCapital, partidasCapital, saldosComAcerto, type CapitalInformado, type SaldoCapital } from "./capital";
import { cents, fmtCompetencia, fmtData, primeiroDiaDoMes } from "./format";
import { criarLancamento, mesesFechados } from "./lancamentos";
import { contaPorPapel } from "./titulos";

type Exec = typeof db | Tx;

/**
 * Capital informado na empresa × escriturado (todas as partidas nas contas do capital, sem corte de data: o informado
 * é o capital atual), as contas onde o acerto entra e o caminho (saldos iniciais ou lançamento manual).
 */
export async function situacaoCapital(exec: Exec, empresaId: string) {
  const [[e], contas, abertura] = await Promise.all([
    exec.select({ subscrito: empresas.capitalSubscrito, integralizado: empresas.capitalIntegralizado, data: empresas.capitalData })
      .from(empresas).where(eq(empresas.id, empresaId)),
    exec.select({ id: planoContas.id, codigo: planoContas.codigo, nome: planoContas.nome, natureza: planoContas.natureza, tipo: planoContas.tipo, ativa: planoContas.ativa })
      .from(planoContas).where(eq(planoContas.empresaId, empresaId)),
    aberturaAtiva(exec, empresaId),
  ]);
  const cc = contasCapital(contas);
  const ids = [...cc.credoras, ...cc.devedoras].map((c) => c.id);
  const somas = ids.length
    ? await exec.select({ contaId: partidas.contaId, saldo: sql<string>`sum(${partidas.debito} - ${partidas.credito})::text` })
      .from(partidas).innerJoin(lancamentos, eq(lancamentos.id, partidas.lancamentoId))
      .where(and(eq(lancamentos.empresaId, empresaId), inArray(partidas.contaId, ids))).groupBy(partidas.contaId)
    : [];
  const soma = (cs: { id: string }[]) => cs.reduce((s, c) => s + cents(somas.find((x) => x.contaId === c.id)?.saldo ?? 0), 0);
  const saldo: SaldoCapital = { subscrito: soma(cc.credoras), integralizar: soma(cc.devedoras) };
  const informado: CapitalInformado | null = e?.subscrito && e.data
    ? { subscrito: cents(e.subscrito), integralizado: cents(e.integralizado ?? e.subscrito), data: e.data }
    : null;
  const ativa = <T extends { ativa: boolean }>(c: T | null) => (c?.ativa ? c : null);
  return {
    informado, saldo, abertura,
    subscrito: ativa(cc.subscrito), integralizar: ativa(cc.integralizar),
    caminho: informado ? caminhoCapital(informado.data, abertura ?? null) : null,
  };
}
export type SituacaoCapital = Awaited<ReturnType<typeof situacaoCapital>>;

/** Contrapartida sugerida: no lançamento manual, a conta contábil do banco com mais movimento; na abertura, Lucros acumulados. */
export async function contrapartidaSugerida(exec: Exec, empresaId: string, caminho: "abertura" | "manual") {
  if (caminho === "abertura") return (await contaPorPapel(exec as Tx, empresaId, "lucros_acumulados").catch(() => null))?.id ?? null;
  const [b] = await exec.execute<{ id: string }>(sql`
    SELECT cb.conta_contabil_id AS id FROM contas_bancarias cb
    WHERE cb.empresa_id = ${empresaId} AND cb.ativa
    ORDER BY (SELECT count(*) FROM transacoes_bancarias t WHERE t.conta_bancaria_id = cb.id) DESC, cb.nome LIMIT 1`);
  return b?.id ?? null;
}

/** O que a prévia usou: qualquer diferença no servidor (outra aba mudou o capital, a data ou a abertura) recusa. */
export type PreviaCapital = SaldoCapital & {
  informado: CapitalInformado; caminho: "abertura" | "manual"; aberturaId: string | null;
};

/**
 * Lança o acerto do capital (sempre depois da prévia): nos saldos iniciais (estorno + nova abertura, mês aberto) ou
 * num lançamento manual na data do contrato. Sem saldos iniciais e com o contrato antes do primeiro movimento (ou sem
 * movimento), pede `confirmar`: o normal é o capital entrar nos saldos iniciais, e o lançamento antigo passaria a ser o
 * primeiro movimento da empresa.
 */
export async function lancarCapital(tx: Tx, p: {
  empresaId: string; contrapartidaId: string; esperado: PreviaCapital; confirmar?: boolean; usuarioId?: string | null;
}): Promise<{ confirmar: string } | { caminho: "abertura" | "manual"; lancamento: typeof lancamentos.$inferSelect }> {
  // duas confirmações simultâneas não lançam o acerto duas vezes
  await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.id, p.empresaId)).for("update");
  const s = await situacaoCapital(tx, p.empresaId);
  if (!s.informado || !s.caminho) throw new Error("Informe o capital social nos dados da empresa (Configurações)");
  const e = p.esperado;
  if (s.saldo.subscrito !== e.subscrito || s.saldo.integralizar !== e.integralizar || s.caminho !== e.caminho
    || (s.abertura?.id ?? null) !== e.aberturaId || s.informado.subscrito !== e.informado.subscrito
    || s.informado.integralizado !== e.informado.integralizado || s.informado.data !== e.informado.data)
    throw new Error("O capital mudou desde a prévia (informado, escriturado ou saldos iniciais): revise antes de lançar");
  const acerto = partidasCapital({
    informado: s.informado, saldo: s.saldo, subscritoId: s.subscrito?.id ?? null, integralizarId: s.integralizar?.id ?? null,
    contrapartidaId: p.contrapartidaId,
  });
  if (s.caminho === "abertura" && s.abertura) {
    const [contra] = await tx.select({ codigo: planoContas.codigo }).from(planoContas)
      .where(and(eq(planoContas.id, p.contrapartidaId), eq(planoContas.empresaId, p.empresaId)));
    if (!contra || !patrimonial(contra.codigo)) throw new Error("Nos saldos iniciais a contrapartida precisa ser do Ativo, Passivo ou PL");
    const atuais = s.abertura.partidas.map((x) => ({ contaId: x.contaId, saldo: cents(x.debito) - cents(x.credito) }));
    const r = await salvarAbertura(tx, {
      empresaId: p.empresaId, data: s.abertura.data, saldos: saldosComAcerto(atuais, acerto), confirmar: true, usuarioId: p.usuarioId,
    });
    if ("confirmar" in r) throw new Error(r.confirmar);
    return { caminho: "abertura" as const, lancamento: r.lancamento };
  }
  const data = s.informado.data;
  if ((await mesesFechados(tx, p.empresaId)).has(primeiroDiaDoMes(data)))
    throw new Error(`O mês ${fmtCompetencia(data)} está fechado: reabra-o em Fechamento para lançar o capital social`);
  if (!p.confirmar && !s.abertura) {
    const primeiro = await primeiroMovimento(tx, p.empresaId);
    if (!primeiro || data < primeiro)
      return { confirmar: `A empresa ainda não tem saldos iniciais e o contrato (${fmtData(data)}) é anterior ${primeiro ? `ao primeiro movimento (${fmtData(primeiro)})` : "a qualquer movimento"}. Se a empresa já existia antes da escrituração aqui, lance os saldos iniciais primeiro (o capital entra neles): este lançamento passaria a ser o primeiro movimento. Lançar mesmo assim (ex.: empresa nova, capital depositado agora)?` };
  }
  const lancamento = await criarLancamento(tx, {
    empresaId: p.empresaId, data, historico: `Capital social conforme contrato de ${fmtData(data)}`, origem: "manual",
    usuarioId: p.usuarioId, partidas: acerto,
  });
  return { caminho: "manual" as const, lancamento };
}
