import { describe, expect, it } from "vitest";
import { avisosDoDia, diasLembreteExtrato, etapasAvisos, retentativas, type Tentativa, guiasDoLembrete, listaPtBR, proximoPedido, type CicloAviso, type ConfigAvisos } from "./avisos";

const config: ConfigAvisos = { avisosAtivos: true, diaPedidoExtrato: 1, lembretesExtratoDias: [4, 9], lembretesDasAposEnvio: [3], diasAntesVencimentoDas: [3] };
const outubro = (c: Partial<CicloAviso> = {}): CicloAviso => ({
  competencia: "2026-10-01", status: "aguardando_extrato", extratoSolicitadoEm: null, guias: [], ...c,
});
const pedido = new Date("2026-11-01T11:00:00Z");
const rodar = (hoje: string, ciclos: CicloAviso[], cfg: Partial<ConfigAvisos> = {}, membrosAtivos = 1) =>
  avisosDoDia({ hoje, config: { ...config, ...cfg }, ciclos, membrosAtivos }).map((a) => `${a.tipo} ${a.competencia}`);

describe("avisosDoDia: pedido de extrato", () => {
  it("no dia do pedido, sem ciclo ainda", () => {
    expect(rodar("2026-11-01", [])).toEqual(["pedido_extrato 2026-10-01"]);
  });
  it("antes do dia do pedido, nada", () => {
    expect(rodar("2026-11-04", [], { diaPedidoExtrato: 5 })).toEqual([]);
  });
  it("devolve a data de referência de hoje", () => {
    expect(avisosDoDia({ hoje: "2026-11-01", config, ciclos: [], membrosAtivos: 2 })).toEqual([
      { tipo: "pedido_extrato", competencia: "2026-10-01", dataRef: "2026-11-01" },
    ]);
  });
  it("não pede se o cliente já mandou", () => {
    expect(rodar("2026-11-01", [outubro({ status: "extrato_recebido" })])).toEqual([]);
  });
  it("cron perdido: pede depois do dia se nunca pediu nesta competência", () => {
    expect(rodar("2026-11-03", [outubro()])).toEqual(["pedido_extrato 2026-10-01"]);
    expect(rodar("2026-11-03", [])).toEqual(["pedido_extrato 2026-10-01"]);
  });
  it("já pediu: não repete o pedido", () => {
    expect(rodar("2026-11-03", [outubro({ extratoSolicitadoEm: pedido })])).toEqual([]);
  });
  it("janeiro pede dezembro do ano anterior", () => {
    expect(rodar("2027-01-01", [])).toEqual(["pedido_extrato 2026-12-01"]);
  });
});

describe("avisosDoDia: lembretes de extrato", () => {
  it("nos dias pedido + d, enquanto aguarda", () => {
    const c = [outubro({ extratoSolicitadoEm: pedido })];
    expect(rodar("2026-11-05", c)).toEqual(["lembrete_extrato 2026-10-01"]);
    expect(rodar("2026-11-10", c)).toEqual(["lembrete_extrato 2026-10-01"]);
    expect(rodar("2026-11-06", c)).toEqual([]);
  });
  it("para quando o extrato chega", () => {
    expect(rodar("2026-11-05", [outubro({ status: "extrato_recebido", extratoSolicitadoEm: pedido })])).toEqual([]);
    expect(rodar("2026-11-10", [outubro({ status: "em_processamento", extratoSolicitadoEm: pedido })])).toEqual([]);
  });
  it("lembrete que passa do fim do mês cai no último dia", () => {
    const fev = [{ ...outubro({ extratoSolicitadoEm: new Date("2027-02-25T11:00:00Z") }), competencia: "2027-01-01" }];
    expect(rodar("2027-02-28", fev, { diaPedidoExtrato: 25, lembretesExtratoDias: [4, 9] })).toEqual(["lembrete_extrato 2027-01-01"]);
    expect(rodar("2027-02-27", fev, { diaPedidoExtrato: 25, lembretesExtratoDias: [4, 9] })).toEqual([]);
  });
  it("cron perdido no dia do lembrete: não recupera", () => {
    expect(rodar("2026-11-06", [outubro({ extratoSolicitadoEm: pedido })])).toEqual([]);
  });
  it("pedido que saiu depois do dia configurado: lembretes contam do dia em que saiu", () => {
    // avisos ligados no dia 12: o pedido sai no dia 12 e os lembretes no 16 e no 21 (não no 5 e no 10)
    const tarde = [outubro({ extratoSolicitadoEm: new Date("2026-11-12T11:00:00Z") })];
    expect(["2026-11-05", "2026-11-10", "2026-11-16", "2026-11-21"].map((d) => rodar(d, tarde).join())).toEqual([
      "", "", "lembrete_extrato 2026-10-01", "lembrete_extrato 2026-10-01",
    ]);
  });
  it("dia do pedido conta no fuso de São Paulo", () => {
    const noite = [outubro({ extratoSolicitadoEm: new Date("2026-11-13T01:00:00Z") })]; // 12/11 22h em SP
    expect(rodar("2026-11-16", noite)).toEqual(["lembrete_extrato 2026-10-01"]);
  });
  it("pedido no último dia do mês: lembrete não sai no mesmo dia", () => {
    expect(diasLembreteExtrato(new Date("2026-11-30T12:00:00Z"), [4, 9])).toEqual([]);
  });
  it("no dia de um lembrete sem pedido feito, manda só o pedido", () => {
    expect(rodar("2026-11-05", [outubro()])).toEqual(["pedido_extrato 2026-10-01"]);
  });
});

describe("avisosDoDia: guias", () => {
  // Guia enviada em 10/11 às 15h em São Paulo (18h UTC), vence 20/11.
  const enviado = new Date("2026-11-10T18:00:00Z");
  const guia = (vencimento: string, g: { enviadoEm?: Date | null; pagoEm?: Date | null } = {}) => ({ vencimento, enviadoEm: enviado, pagoEm: null, ...g });
  const das = (vencimento: string, c: Partial<CicloAviso> = {}) =>
    outubro({ status: "das_enviado", extratoSolicitadoEm: pedido, guias: [guia(vencimento)], ...c });
  const dias = (de: number, ate: number) => Array.from({ length: ate - de + 1 }, (_, i) => `2026-11-${String(de + i).padStart(2, "0")}`);
  it("3 dias depois do envio e 3 dias antes do vencimento, nada mais", () => {
    expect(dias(11, 22).filter((d) => rodar(d, [das("2026-11-20")]).length)).toEqual(["2026-11-13", "2026-11-17"]);
  });
  it("dias depois do envio contam no fuso de São Paulo", () => {
    const tarde = das("2026-11-30", { guias: [guia("2026-11-30", { enviadoEm: new Date("2026-11-11T01:30:00Z") })] }); // 10/11 22h30 em SP
    expect(rodar("2026-11-13", [tarde])).toEqual(["lembrete_das 2026-10-01"]);
    expect(rodar("2026-11-14", [tarde])).toEqual([]);
  });
  it("lista configurável: 3 e 5 dias depois", () => {
    expect(rodar("2026-11-15", [das("2026-11-30")], { lembretesDasAposEnvio: [3, 5] })).toEqual(["lembrete_das 2026-10-01"]);
  });
  it("mesmo dia nas duas regras: um aviso só", () => {
    expect(rodar("2026-11-13", [das("2026-11-16")])).toEqual(["lembrete_das 2026-10-01"]);
  });
  it("sem lembrete no dia do vencimento nem depois de vencido", () => {
    expect(rodar("2026-11-20", [das("2026-11-20")])).toEqual([]);
    expect(rodar("2026-11-21", [das("2026-11-20")])).toEqual([]);
    expect(rodar("2026-11-13", [das("2026-11-12")])).toEqual([]); // depois do envio, mas já vencido
  });
  it("vale para competências antigas e atravessa o mês", () => {
    const set = das("2026-11-02", { competencia: "2026-09-01", guias: [guia("2026-11-02", { enviadoEm: new Date("2026-10-20T12:00:00Z") })] });
    expect(rodar("2026-10-30", [set])).toEqual(["lembrete_das 2026-09-01"]);
  });
  it("guias pagas ou mês encerrado não lembram", () => {
    const paga = das("2026-11-20", { guias: [guia("2026-11-20", { pagoEm: new Date("2026-11-11T12:00:00Z") })] });
    expect(rodar("2026-11-13", [paga])).toEqual([]);
    expect(rodar("2026-11-17", [paga])).toEqual([]);
    expect(rodar("2026-11-13", [das("2026-11-20", { status: "das_pago" })])).toEqual([]);
    expect(rodar("2026-11-13", [das("2026-11-20", { status: "encerrado" })])).toEqual([]);
  });
  it("pedido do mês e guias do mês anterior no mesmo dia", () => {
    expect(rodar("2026-11-01", [das("2026-11-04", { competencia: "2026-09-01" })])).toEqual([
      "pedido_extrato 2026-10-01",
      "lembrete_das 2026-09-01",
    ]);
  });

  // DAS vence 20/11 e DARF previdenciário 23/11, enviados juntos em 10/11.
  const duas = (g: Partial<Record<"das" | "inss", { enviadoEm?: Date | null; pagoEm?: Date | null }>> = {}) =>
    outubro({ status: "das_enviado", extratoSolicitadoEm: pedido, guias: [guia("2026-11-20", g.das), guia("2026-11-23", g.inss)] });
  it("várias guias: um e-mail 3 dias depois do envio e um 3 dias antes do vencimento mais próximo", () => {
    expect(dias(11, 24).filter((d) => rodar(d, [duas()]).length)).toEqual(["2026-11-13", "2026-11-17"]);
  });
  it("com a primeira paga, o vencimento que conta é o da que falta", () => {
    const pagoDas = duas({ das: { pagoEm: new Date("2026-11-12T12:00:00Z") } });
    expect(dias(14, 24).filter((d) => rodar(d, [pagoDas]).length)).toEqual(["2026-11-20"]);
  });
  it("guia enviada depois tem os 3 dias contados do envio dela", () => {
    const extra = duas({ inss: { enviadoEm: new Date("2026-11-12T15:00:00Z") } });
    expect(dias(11, 16).filter((d) => rodar(d, [extra]).length)).toEqual(["2026-11-13", "2026-11-15"]);
  });
  it("rascunho não entra; o lembrete lista só as guias em aberto e não vencidas", () => {
    const g = [guia("2026-11-20"), guia("2026-11-23", { enviadoEm: null }), guia("2026-11-10"), guia("2026-11-21", { pagoEm: enviado })];
    expect(guiasDoLembrete(g, "2026-11-13").map((x) => x.vencimento)).toEqual(["2026-11-20"]);
  });
});

describe("avisosDoDia: desligado", () => {
  it("sem avisos ativos ou sem clientes ativos, nada", () => {
    expect(rodar("2026-11-01", [], { avisosAtivos: false })).toEqual([]);
    expect(rodar("2026-11-01", [], {}, 0)).toEqual([]);
  });
});

describe("textos", () => {
  it("listaPtBR", () => {
    expect(listaPtBR([5])).toBe("5");
    expect(listaPtBR([5, 10])).toBe("5 e 10");
    expect(listaPtBR([5, 10, 15])).toBe("5, 10 e 15");
  });
  it("etapasAvisos monta a linha do tempo", () => {
    expect(etapasAvisos(config, "2026-11-13").map((e) => `${e.quando}: ${e.texto}`)).toEqual([
      "Dia 1: pedimos os extratos de outubro",
      "Dias 5 e 10: lembramos se ainda não enviou",
      "Ao enviar as guias: o cliente recebe as guias do mês por e-mail",
      "3 dias depois: se não marcou como pago, lembramos",
      "3 dias antes do vencimento: último lembrete, se ainda não pagou",
    ]);
    const outra = etapasAvisos({ diaPedidoExtrato: 25, lembretesExtratoDias: [9], lembretesDasAposEnvio: [3, 5], diasAntesVencimentoDas: [] }, "2027-02-10");
    expect(outra.map((e) => e.quando)).toEqual(["Dia 25", "Dia 28", "Ao enviar as guias", "3 e 5 dias depois"]);
  });
  it("proximoPedido", () => {
    expect(proximoPedido("2026-11-13", 1)).toBe("2026-12-01");
    expect(proximoPedido("2026-11-13", 20)).toBe("2026-11-20");
    expect(proximoPedido("2026-11-20", 20)).toBe("2026-12-20");
    expect(proximoPedido("2026-12-05", 1)).toBe("2027-01-01");
  });
});

describe("avisosDoDia: mês encerrado sem guias", () => {
  const encerrado = (c: Partial<CicloAviso> = {}) => outubro({ status: "encerrado", ...c });
  it("não pede o extrato, nem no dia nem depois", () => {
    expect(rodar("2026-11-01", [encerrado()])).toEqual([]);
    expect(rodar("2026-11-03", [encerrado()])).toEqual([]);
  });
  it("não lembra o extrato", () => {
    expect(rodar("2026-11-05", [encerrado({ extratoSolicitadoEm: pedido })])).toEqual([]);
  });
  it("não lembra as guias, mesmo com guia enviada antes de encerrar", () => {
    const enviado = new Date("2026-11-10T18:00:00Z");
    expect(rodar("2026-11-13", [encerrado({ guias: [{ vencimento: "2026-11-20", enviadoEm: enviado, pagoEm: null }] })])).toEqual([]);
    expect(rodar("2026-11-17", [encerrado({ guias: [{ vencimento: "2026-11-20", enviadoEm: enviado, pagoEm: null }] })])).toEqual([]);
  });
});

describe("retentativas", () => {
  const hoje = "2026-11-12";
  const ciclo = { id: "c-out", ...outubro({ extratoSolicitadoEm: pedido }) };
  const t = (x: Partial<Tentativa>): Tentativa => ({ cicloId: "c-out", tipo: "lembrete_extrato", para: "a@x.com", dataRef: "2026-11-10", status: "erro", ...x });
  const rodarR = (tentativas: Tentativa[], ciclos = [ciclo]) => retentativas({ hoje, tentativas, ciclos }).map((r) => `${r.tipo} ${r.para}`);

  it("falha dos últimos 3 dias sai de novo, só para quem falhou", () => {
    expect(rodarR([t({}), t({ para: "b@x.com", status: "enviado" })])).toEqual(["lembrete_extrato a@x.com"]);
  });
  it("falha com mais de 3 dias não volta", () => {
    expect(rodarR([t({ dataRef: "2026-11-08" })])).toEqual([]);
    expect(rodarR([t({ dataRef: "2026-11-09" })])).toEqual(["lembrete_extrato a@x.com"]);
  });
  it("não reenvia o que já foi entregue depois da falha (nem duas vezes a mesma falha)", () => {
    expect(rodarR([t({}), t({ dataRef: "2026-11-11", status: "enviado" })])).toEqual([]);
    expect(rodarR([t({}), t({ dataRef: "2026-11-11" })])).toEqual(["lembrete_extrato a@x.com"]);
  });
  it("pedido: falhou para um, entregue a outro; não repete se já recebeu em qualquer dia", () => {
    const p = (x: Partial<Tentativa>) => t({ tipo: "pedido_extrato", ...x });
    expect(rodarR([p({ para: "b@x.com", status: "enviado" }), p({})])).toEqual(["pedido_extrato a@x.com"]);
    expect(rodarR([p({ status: "enviado", dataRef: "2026-11-01" }), p({})])).toEqual([]);
  });
  it("não reenvia o que deixou de fazer sentido (extrato chegou, guia paga)", () => {
    expect(rodarR([t({})], [{ ...ciclo, status: "extrato_recebido" }])).toEqual([]);
    const das = { ...ciclo, status: "das_enviado" as const, guias: [{ enviadoEm: new Date("2026-11-05T12:00:00Z"), vencimento: "2026-11-20", pagoEm: null }] };
    expect(rodarR([t({ tipo: "lembrete_das" })], [das])).toEqual(["lembrete_das a@x.com"]);
    expect(rodarR([t({ tipo: "lembrete_das" })], [{ ...das, guias: [{ ...das.guias[0], pagoEm: new Date() }] }])).toEqual([]);
  });
  it("reenvio que falha de novo não estica o prazo: cada falha original tenta nos 3 dias seguintes", () => {
    // falhou dia 8 (original), 9, 10 e 11 (reenvios): dia 12 não tenta mais
    expect(rodarR(["2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11"].map((dataRef) => t({ dataRef })))).toEqual([]);
    // original no dia 9: dia 12 ainda é o 3º dia
    expect(rodarR(["2026-11-09", "2026-11-10", "2026-11-11"].map((dataRef) => t({ dataRef })))).toEqual(["lembrete_extrato a@x.com"]);
  });
  it("tentativa de hoje e status nao_configurado não contam como falha a reenviar", () => {
    expect(rodarR([t({ dataRef: hoje }), t({ status: "nao_configurado" })])).toEqual([]);
  });
});
