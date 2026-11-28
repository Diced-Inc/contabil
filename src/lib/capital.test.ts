import { describe, expect, it } from "vitest";
import { partidasAbertura } from "./abertura";
import { caminhoCapital, capitalConfere, contasCapital, partidasCapital, saldosComAcerto } from "./capital";

const ids = { subscritoId: "sub", integralizarId: "ai", contrapartidaId: "banco" };
const zero = { subscrito: 0, integralizar: 0 };

describe("partidasCapital", () => {
  it("constituição totalmente integralizada: D banco / C subscrito", () => {
    expect(partidasCapital({ ...ids, informado: { subscrito: 10000000, integralizado: 10000000 }, saldo: zero }))
      .toEqual([{ contaId: "banco", debito: "100000.00" }, { contaId: "sub", credito: "100000.00" }]);
  });
  it("parte a integralizar: D a integralizar (S − I), D contrapartida (I) / C subscrito (S)", () => {
    expect(partidasCapital({ ...ids, informado: { subscrito: 10000000, integralizado: 4000000 }, saldo: zero })).toEqual([
      { contaId: "ai", debito: "60000.00" }, { contaId: "banco", debito: "40000.00" }, { contaId: "sub", credito: "100000.00" },
    ]);
  });
  it("aumento e integralização sobre o já escriturado: só a diferença", () => {
    // escriturado: subscrito 100k, a integralizar 60k → informado: subscrito 150k, integralizado 150k
    expect(partidasCapital({ ...ids, informado: { subscrito: 15000000, integralizado: 15000000 }, saldo: { subscrito: -10000000, integralizar: 6000000 } }))
      .toEqual([{ contaId: "ai", credito: "60000.00" }, { contaId: "banco", debito: "110000.00" }, { contaId: "sub", credito: "50000.00" }]);
  });
  it("já confere, inválido ou sem conta: erro", () => {
    const saldo = { subscrito: -10000000, integralizar: 0 };
    expect(capitalConfere({ subscrito: 10000000, integralizado: 10000000 }, saldo)).toBe(true);
    expect(() => partidasCapital({ ...ids, informado: { subscrito: 10000000, integralizado: 10000000 }, saldo })).toThrow(/já é o informado/);
    expect(() => partidasCapital({ ...ids, informado: { subscrito: 100, integralizado: 200 }, saldo: zero })).toThrow(/integralizado/);
    expect(() => partidasCapital({ ...ids, integralizarId: null, informado: { subscrito: 100, integralizado: 50 }, saldo: zero })).toThrow(/a Integralizar/);
    expect(() => partidasCapital({ ...ids, contrapartidaId: "sub", informado: { subscrito: 100, integralizado: 100 }, saldo: zero })).toThrow(/contrapartida/);
  });
});

describe("capital nos saldos iniciais", () => {
  it("abertura sem capital (diferença em Lucros acumulados): o acerto tira de Lucros e a abertura continua fechando", () => {
    const abertura = [{ contaId: "banco", saldo: 5000000 }, { contaId: "lucros", saldo: -5000000 }];
    const acerto = partidasCapital({ ...ids, contrapartidaId: "lucros", informado: { subscrito: 3000000, integralizado: 2000000 }, saldo: zero });
    const nova = saldosComAcerto(abertura, acerto);
    expect(nova).toEqual([
      { contaId: "banco", saldo: 5000000 }, { contaId: "lucros", saldo: -3000000 }, { contaId: "ai", saldo: 1000000 }, { contaId: "sub", saldo: -3000000 },
    ]);
    expect(partidasAbertura(nova).diferenca).toBe(0);
  });
  it("caminho: abertura na data do contrato ou depois → abertura; contrato depois dela ou sem abertura → manual", () => {
    expect(caminhoCapital("2018-03-01", { data: "2025-12-31" })).toBe("abertura");
    expect(caminhoCapital("2025-12-31", { data: "2025-12-31" })).toBe("abertura");
    expect(caminhoCapital("2026-05-10", { data: "2025-12-31" })).toBe("manual");
    expect(caminhoCapital("2026-05-10", null)).toBe("manual");
  });
});

describe("contasCapital", () => {
  it("acha subscrito e a integralizar pelo grupo 2.3.1 ou pelo nome", () => {
    const c = contasCapital([
      { id: "g", codigo: "2.3.1", nome: "Capital Social", natureza: "C" as const, tipo: "sintetica" as const },
      { id: "sub", codigo: "2.3.1.01", nome: "Capital Subscrito", natureza: "C" as const, tipo: "analitica" as const },
      { id: "ai", codigo: "2.3.1.02", nome: "(-) Capital a Integralizar", natureza: "D" as const, tipo: "analitica" as const },
      { id: "x", codigo: "2.3.9.01", nome: "Capital social - aumento", natureza: "C" as const, tipo: "analitica" as const },
    ]);
    expect([c.subscrito?.id, c.integralizar?.id, c.credoras.map((x) => x.id)]).toEqual(["sub", "ai", ["sub", "x"]]);
  });
});

describe("checagem do capital", () => {
  const linha = (id: string, codigo: string, nome: string, natureza: "D" | "C", saldoAtual: string) =>
    ({ id, codigo, nome, natureza, tipo: "analitica" as const, saldoAtual, papel: null });
  const an = [linha("sub", "2.3.1.01", "Capital Subscrito", "C", "-100000.00"), linha("ai", "2.3.1.02", "(-) Capital a Integralizar", "D", "0.00")];
  const inf = { subscrito: 10000000, integralizado: 6000000, data: "2026-02-10" };
  it("compara informado × escriturado só depois da data do contrato e aponta o acerto", async () => {
    const { itemCapital } = await import("./checagem");
    const dif = itemCapital(an, inf, "/e/x", "2026-12-31");
    expect([dif.status, dif.titulo, dif.link]).toEqual(["alerta", "Capital social diferente do informado", "/e/x/configuracoes#capital"]);
    expect(dif.detalhe).toMatch(/integralizado R\$ 60\.000,00.*Lançar capital social/);
    expect(itemCapital(an, { ...inf, integralizado: 10000000 }, "/e/x", "2026-12-31").status).toBe("ok");
    expect(itemCapital(an, inf, "/e/x", "2025-12-31").status).toBe("ok");
    expect(itemCapital([], null, "/e/x", "2026-12-31").titulo).toBe("Capital social não registrado");
  });
});
