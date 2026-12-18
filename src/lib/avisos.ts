/** Regras puras dos avisos automáticos por e-mail (o cron diário pergunta "o que mandar hoje?"). */
import { competenciaAtual, nomeCompetencia, type StatusCiclo } from "./ciclo";
import type { TipoNotificacao } from "@/db/schema";
import { diaEmSP } from "./format";

export const TIPOS_AVISO = ["pedido_extrato", "lembrete_extrato", "lembrete_das"] as const;
export type TipoAviso = (typeof TIPOS_AVISO)[number];
export type ConfigAvisos = {
  avisosAtivos: boolean;
  diaPedidoExtrato: number;
  lembretesExtratoDias: number[];
  /** Dias depois do envio de cada guia (guias.enviado_em) para lembrar, se não foi paga. */
  lembretesDasAposEnvio: number[];
  /** Dias antes do vencimento mais próximo entre as guias em aberto. */
  diasAntesVencimentoDas: number[];
};
export type GuiaAviso = { enviadoEm: Date | string | null; vencimento: string; pagoEm: Date | string | null };
export type CicloAviso = {
  competencia: string;
  status: StatusCiclo;
  extratoSolicitadoEm: Date | string | null;
  guias: GuiaAviso[];
};
export type Aviso = { tipo: TipoAviso; competencia: string; dataRef: string };

export const DIA_PEDIDO = { min: 1, max: 28 };
export const LEMBRETE_EXTRATO = { min: 1, max: 27 };
export const ANTES_DAS = { min: 0, max: 15 };
export const APOS_ENVIO_DAS = { min: 1, max: 15 };


const ultimoDiaDoMes = (d: string) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();
export const diasEntre = (de: string, ate: string) => Math.round((Date.parse(ate) - Date.parse(de)) / 86_400_000);
export const somarDias = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Dias dos lembretes do extrato, contados do dia em que o pedido saiu de fato (não do dia configurado: o pedido pode
 * sair depois, com os avisos ligados no meio do mês). O que passaria do fim do mês do pedido cai no último dia.
 */
export function diasLembreteExtrato(pedidoEm: Date | string, lembretes: number[]) {
  const dia = diaEmSP(pedidoEm);
  const fimMes = `${dia.slice(0, 8)}${ultimoDiaDoMes(dia)}`;
  return [...new Set(lembretes.map((d) => somarDias(dia, d)).map((d) => (d > fimMes ? fimMes : d)))].filter((d) => d > dia).sort();
}

/**
 * Avisos que saem hoje ("YYYY-MM-DD" em São Paulo). `ciclos` traz o ciclo da competência atual (se existir) e os ciclos com guias em aberto (cada um com as guias enviadas).
 * Dia do cron perdido não é recuperado, exceto o pedido: se passou do dia e ninguém pediu ainda nesta competência, pede hoje.
 */
export function avisosDoDia({ hoje, config, ciclos, membrosAtivos }: {
  hoje: string; config: ConfigAvisos; ciclos: CicloAviso[]; membrosAtivos: number;
}): Aviso[] {
  if (!config.avisosAtivos || membrosAtivos === 0) return [];
  const avisos: Aviso[] = [];
  const dia = Number(hoje.slice(8, 10));
  const fim = ultimoDiaDoMes(hoje);
  const competencia = competenciaAtual(hoje);
  const atual = ciclos.find((c) => c.competencia === competencia);
  const aguardando = !atual || atual.status === "aguardando_extrato";

  if (aguardando) {
    if (dia >= Math.min(config.diaPedidoExtrato, fim) && !atual?.extratoSolicitadoEm) {
      avisos.push({ tipo: "pedido_extrato", competencia, dataRef: hoje });
    } else if (atual?.extratoSolicitadoEm && diasLembreteExtrato(atual.extratoSolicitadoEm, config.lembretesExtratoDias).includes(hoje)) {
      avisos.push({ tipo: "lembrete_extrato", competencia, dataRef: hoje });
    }
  }

  // Guias em aberto: N dias depois do envio de cada guia e N dias antes do vencimento mais próximo. Um e-mail por mês por dia,
  // listando as guias em aberto. Vencida não lembra; todas pagas ou mês encerrado para.
  for (const c of ciclos) {
    if (c.status !== "das_enviado") continue;
    const pendentes = guiasDoLembrete(c.guias, hoje);
    if (pendentes.length === 0) continue;
    const faltam = diasEntre(hoje, pendentes[0].vencimento);
    const aposEnvio = pendentes.some(
      (g) => diasEntre(hoje, g.vencimento) > 0 && config.lembretesDasAposEnvio.includes(diasEntre(diaEmSP(g.enviadoEm!), hoje)),
    );
    if (aposEnvio || config.diasAntesVencimentoDas.includes(faltam)) {
      avisos.push({ tipo: "lembrete_das", competencia: c.competencia, dataRef: hoje });
    }
  }
  return avisos;
}

export type Tentativa = { cicloId: string | null; tipo: string; para: string; dataRef: string; status: string };
export const DIAS_RETENTATIVA = 3;

/**
 * Avisos do cron que falharam (status erro) nos últimos 3 dias e ainda fazem sentido hoje: saem de novo só para quem
 * falhou. Não reenvia se a pessoa já recebeu um do mesmo tipo e mês depois da falha (o pedido, em qualquer dia).
 * Só a falha original conta (sem erro na véspera): a reenviada que falha de novo não reinicia os 3 dias.
 * `tentativas` precisa vir desde hoje - (DIAS_RETENTATIVA + 1), para ver a véspera da mais antiga.
 */
export function retentativas({ hoje, tentativas, ciclos }: {
  hoje: string; tentativas: Tentativa[]; ciclos: (CicloAviso & { id: string })[];
}): { tipo: TipoAviso; competencia: string; para: string }[] {
  const desde = somarDias(hoje, -DIAS_RETENTATIVA);
  const competencia = competenciaAtual(hoje);
  const recebeu = (f: Tentativa) =>
    tentativas.some((t) => t.status === "enviado" && t.cicloId === f.cicloId && t.tipo === f.tipo && t.para === f.para && (t.tipo === "pedido_extrato" || t.dataRef >= f.dataRef));
  const aindaVale = (tipo: TipoAviso, c: CicloAviso) =>
    tipo === "lembrete_das"
      ? c.status === "das_enviado" && guiasDoLembrete(c.guias, hoje).length > 0
      : c.competencia === competencia && c.status === "aguardando_extrato";
  const saida = new Map<string, { tipo: TipoAviso; competencia: string; para: string }>();
  for (const f of tentativas) {
    if (f.status !== "erro" || f.dataRef >= hoje || f.dataRef < desde) continue;
    const vespera = somarDias(f.dataRef, -1);
    if (tentativas.some((t) => t.status === "erro" && t.cicloId === f.cicloId && t.tipo === f.tipo && t.para === f.para && t.dataRef === vespera)) continue;
    const tipo = f.tipo as TipoAviso;
    const c = ciclos.find((x) => x.id === f.cicloId);
    if (!c || !TIPOS_AVISO.includes(tipo) || !aindaVale(tipo, c) || recebeu(f)) continue;
    saida.set(`${f.cicloId}|${tipo}|${f.para}`, { tipo, competencia: c.competencia, para: f.para });
  }
  return [...saida.values()];
}

/** Guias que entram no lembrete: enviadas, não pagas e não vencidas, da que vence antes à que vence depois. */
export const guiasDoLembrete = <T extends GuiaAviso>(guias: T[], hoje: string) =>
  guias
    .filter((g) => g.enviadoEm && !g.pagoEm && diasEntre(hoje, g.vencimento) >= 0)
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento));

/** "5", "5 e 10", "5, 10 e 15". */
export const listaPtBR = (itens: (string | number)[]) =>
  itens.length <= 1 ? itens.join("") : `${itens.slice(0, -1).join(", ")} e ${itens.at(-1)}`;

const ordenar = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);

/** Padrão das colunas em empresas (schema): dia 1, lembretes +4 e +9; guias 3 dias depois do envio e 3 dias antes do vencimento. */
export const PADRAO_AVISOS: Omit<ConfigAvisos, "avisosAtivos"> = {
  diaPedidoExtrato: 1, lembretesExtratoDias: [4, 9], lembretesDasAposEnvio: [3], diasAntesVencimentoDas: [3],
};

export type EtapaAviso = { quando: string; texto: string; tipo: TipoAviso | "guias_disponiveis" };

/** Linha do tempo do mês em português, para o contador conferir antes de ligar. */
export function etapasAvisos(config: Omit<ConfigAvisos, "avisosAtivos">, hoje: string): EtapaAviso[] {
  const fim = ultimoDiaDoMes(hoje);
  const mes = nomeCompetencia(competenciaAtual(hoje)).split(" ")[0];
  const etapas: EtapaAviso[] = [{ quando: `Dia ${config.diaPedidoExtrato}`, texto: `pedimos os extratos de ${mes}`, tipo: "pedido_extrato" }];
  const lembretes = ordenar(config.lembretesExtratoDias.map((d) => Math.min(config.diaPedidoExtrato + d, fim)));
  if (lembretes.length) {
    etapas.push({ quando: `${lembretes.length === 1 ? "Dia" : "Dias"} ${listaPtBR(lembretes)}`, texto: "lembramos se ainda não enviou", tipo: "lembrete_extrato" });
  }
  etapas.push({ quando: "Ao enviar as guias", texto: "o cliente recebe as guias do mês por e-mail", tipo: "guias_disponiveis" });
  const apos = ordenar(config.lembretesDasAposEnvio);
  if (apos.length) {
    etapas.push({ quando: `${listaPtBR(apos)} ${apos.at(-1) === 1 ? "dia" : "dias"} depois`, texto: "se não marcou como pago, lembramos", tipo: "lembrete_das" });
  }
  const antes = ordenar(config.diasAntesVencimentoDas).reverse();
  if (antes.length) {
    const quando = antes.map((d) => (d === 0 ? "no dia do vencimento" : d === 1 ? "1 dia antes" : `${d} dias antes`));
    const ultimo = antes.length === 1 && antes[0] > 0;
    etapas.push({
      quando: `${listaPtBR(quando).replace(/^./, (l) => l.toUpperCase())}${antes.every((d) => d > 0) ? " do vencimento" : ""}`,
      texto: ultimo ? "último lembrete, se ainda não pagou" : "lembramos, se ainda não pagou",
      tipo: "lembrete_das",
    });
  }
  return etapas;
}

/** Próxima data ("YYYY-MM-DD") do pedido do extrato: este mês se o dia ainda não chegou, senão no seguinte. */
export function proximoPedido(hoje: string, dia: number) {
  const [ano, mes] = [Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7))];
  const [a, m] = Number(hoje.slice(8, 10)) < dia ? [ano, mes] : mes === 12 ? [ano + 1, 1] : [ano, mes + 1];
  return `${a}-${String(m).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** Tipo de e-mail (tabela notificacoes) em português, para o histórico e a simulação. */
export const ROTULO_NOTIFICACAO: Record<TipoNotificacao, string> = {
  convite: "Convite",
  pedido_extrato: "Pedido de extrato",
  lembrete_extrato: "Lembrete de extrato",
  extrato_recebido: "Extrato recebido",
  extrato_por_fora: "Extrato por outro canal",
  das_disponivel: "DAS disponível", // legado: antes das várias guias por mês
  guias_disponiveis: "Guias disponíveis",
  lembrete_das: "Lembrete das guias",
  das_pago: "Guia paga pelo cliente",
  recuperacao_senha: "Recuperação de senha",
};
