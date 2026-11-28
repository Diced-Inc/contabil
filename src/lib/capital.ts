/**
 * Capital social (puro, roda no cliente e no servidor): contas do capital no plano, comparação informado × escriturado
 * e as partidas que acertam o PL (lançamento manual na data do contrato ou ajuste dos saldos iniciais).
 */
import type { SaldoConta } from "./abertura";
import { cents, fmtValor, fromCents } from "./format";
import type { PartidaInput } from "./lancamentos";

type ContaBase = { id: string; codigo: string; nome: string; natureza: "D" | "C"; tipo: "sintetica" | "analitica" };
const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Analíticas do capital: grupo 2.3.1 ou "capital social" no nome (a mesma regra da checagem). */
export const ehContaCapital = (c: Pick<ContaBase, "codigo" | "nome" | "tipo">) =>
  c.tipo === "analitica" && (c.codigo === "2.3.1" || c.codigo.startsWith("2.3.1.") || /capital social/.test(semAcento(c.nome)));

/**
 * Contas onde o acerto entra: Capital subscrito (credora; prefere "subscrito" no nome) e (-) Capital a integralizar
 * (devedora; prefere "integraliz"). `credoras`/`devedoras`: todas as do capital, cujos saldos somados se comparam.
 */
export function contasCapital<T extends ContaBase>(contas: T[]) {
  const todas = contas.filter(ehContaCapital);
  const credoras = todas.filter((c) => c.natureza === "C");
  const devedoras = todas.filter((c) => c.natureza === "D");
  return {
    credoras, devedoras,
    subscrito: credoras.find((c) => /subscrito/.test(semAcento(c.nome))) ?? credoras[0] ?? null,
    integralizar: devedoras.find((c) => /integraliz/.test(semAcento(c.nome))) ?? devedoras[0] ?? null,
  };
}

/** Capital informado em centavos. */
export type CapitalInformado = { subscrito: number; integralizado: number; data: string };
/** Saldos escriturados (D − C, centavos): soma das credoras e das devedoras do capital. */
export type SaldoCapital = { subscrito: number; integralizar: number };

/** Esperado: subscrito credor S e a integralizar devedor S − I (capital líquido = integralizado). */
export const capitalConfere = (inf: Pick<CapitalInformado, "subscrito" | "integralizado">, s: SaldoCapital) =>
  s.subscrito === -inf.subscrito && s.integralizar === inf.subscrito - inf.integralizado;

const reais = (c: number) => `R$ ${fmtValor(fromCents(Math.abs(c)))}`;
/** Texto da diferença para a checagem e a tela. */
export function descreverCapital(inf: Pick<CapitalInformado, "subscrito" | "integralizado">, s: SaldoCapital) {
  const escrit = `escriturado: subscrito ${reais(s.subscrito)}${s.integralizar ? `, a integralizar ${reais(s.integralizar)}` : ""}`;
  const info = `informado: subscrito ${reais(inf.subscrito)}${inf.integralizado !== inf.subscrito ? `, integralizado ${reais(inf.integralizado)}` : ""}`;
  return `${info}; ${escrit}`;
}

/**
 * Partidas que levam o capital escriturado ao informado: a diferença do subscrito (crédito em Capital subscrito), a do
 * a integralizar (débito em (-) Capital a integralizar) e o que sobra na contrapartida (banco, Lucros acumulados...).
 * Constituição do zero: C Subscrito S, D A integralizar S − I, D contrapartida I.
 */
export function partidasCapital(p: {
  informado: Pick<CapitalInformado, "subscrito" | "integralizado">; saldo: SaldoCapital;
  subscritoId: string | null; integralizarId: string | null; contrapartidaId: string;
}): PartidaInput[] {
  const { subscrito: S, integralizado: I } = p.informado;
  if (!Number.isInteger(S) || !Number.isInteger(I) || S <= 0 || I < 0 || I > S) throw new Error("Capital inválido: o integralizado vai de zero até o subscrito");
  if (!p.subscritoId) throw new Error("Falta a conta Capital Subscrito (grupo 2.3.1) no plano de contas");
  const dS = -S - p.saldo.subscrito;
  const dI = S - I - p.saldo.integralizar;
  if (dI && !p.integralizarId) throw new Error("Falta a conta (-) Capital a Integralizar (grupo 2.3.1) no plano de contas");
  if (!dS && !dI) throw new Error("O capital escriturado já é o informado");
  const contra = -(dS + dI);
  if (contra && [p.subscritoId, p.integralizarId].includes(p.contrapartidaId))
    throw new Error("A contrapartida não pode ser uma conta do capital social");
  const lado = (contaId: string, v: number): PartidaInput => (v > 0 ? { contaId, debito: fromCents(v) } : { contaId, credito: fromCents(-v) });
  return [
    ...(dI ? [lado(p.integralizarId!, dI)] : []),
    ...(contra ? [lado(p.contrapartidaId, contra)] : []),
    ...(dS ? [lado(p.subscritoId, dS)] : []),
  ];
}

/** Saldos da abertura com o acerto somado (o que salvarAbertura grava no lugar da atual: estorno + nova). */
export function saldosComAcerto(abertura: SaldoConta[], acerto: PartidaInput[]): SaldoConta[] {
  const m = new Map<string, number>();
  const somar = (id: string, v: number) => m.set(id, (m.get(id) ?? 0) + v);
  for (const s of abertura) somar(s.contaId, s.saldo);
  for (const p of acerto) somar(p.contaId, cents(p.debito || 0) - cents(p.credito || 0));
  return [...m].map(([contaId, saldo]) => ({ contaId, saldo }));
}

/**
 * Onde o acerto entra: com saldos iniciais na data do contrato ou depois, o capital já existia na abertura e o acerto
 * vai nela (estorno + nova); senão (sem abertura, ou contrato posterior a ela: aumento/integralização) é um lançamento
 * manual na data informada.
 */
export const caminhoCapital = (data: string, abertura: { data: string } | null): "abertura" | "manual" =>
  abertura && abertura.data >= data ? "abertura" : "manual";
