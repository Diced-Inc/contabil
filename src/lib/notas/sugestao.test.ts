import { describe, expect, it } from "vitest";
import { PLANO_ITG1000 } from "../../db/seed-plano";
import type { RegraLike } from "../classificacao/regras";
import { linhaNota } from "./ia";
import {
  chaveHistorico, contasParaIA, idsDeContrapartida, resumoItens, sugestaoDeterministica, validarRespostaIA, type ContaPlano,
} from "./sugestao";

// plano padrão: analíticas com id = código
const pais = new Set(PLANO_ITG1000.map(([c]) => c.slice(0, c.lastIndexOf("."))));
const CONTAS: ContaPlano[] = PLANO_ITG1000.filter(([c]) => !pais.has(c)).map(([codigo, nome, natureza, , papel]) => ({ id: codigo, codigo, nome, natureza, papel: papel ?? null }));

const regra = (p: Partial<RegraLike>): RegraLike => ({
  id: crypto.randomUUID(), tipoMatch: "memo_contem", padrao: "", sinal: "qualquer", contaId: "", historicoTemplate: "{memo}",
  prioridade: 100, ativa: true, createdAt: new Date(0), ...p,
});
const FORN = { documento: "11222333000181", nome: "KALUNGA COMERCIO E INDUSTRIA GRAFICA LTDA" };
const validas = { receber: idsDeContrapartida(CONTAS, "receber"), pagar: idsDeContrapartida(CONTAS, "pagar") };

describe("contas por direção", () => {
  it("a receber: só receitas 3.1 credoras (sem deduções, sem papel)", () => {
    const cs = contasParaIA(CONTAS, "receber").map((c) => c.codigo);
    expect(cs).toContain("3.1.1.03");
    expect(cs).not.toContain("3.1.1.04"); // (-) deduções
    expect(cs.every((c) => c.startsWith("3.1."))).toBe(true);
  });
  it("a pagar: custos/despesas 3.2, estoque e imobilizado; nunca Fornecedores, Clientes, banco ou redutora", () => {
    const cs = contasParaIA(CONTAS, "pagar").map((c) => c.codigo);
    expect(cs).toEqual(expect.arrayContaining(["3.2.2.08", "3.2.1.01", "1.1.3.01", "1.3.3.06", "1.3.4.01"]));
    for (const proibida of ["2.1.1.01", "1.1.2.01", "1.1.1.02", "1.3.3.07", "1.3.4.02", "3.1.1.03", "2.1.3.04"]) expect(cs).not.toContain(proibida);
  });
  it("histórico/regra aceitam o mesmo conjunto do seletor (sem papel, sem banco)", () => {
    expect(validas.pagar.has("2.1.1.01")).toBe(false);
    expect(validas.pagar.has("1.1.1.02")).toBe(false);
    expect(validas.pagar.has("3.2.2.08")).toBe(true);
  });
});

describe("precedência: histórico > regra > IA", () => {
  const nota = { direcao: "pagar" as const, contraparte: FORN };
  const hist = new Map([[chaveHistorico("pagar", FORN.documento), "3.2.2.08"]]);
  const regras = [regra({ padrao: "KALUNGA", contaId: "3.2.2.11" })];
  it("histórico da mesma contraparte e direção vence a regra", () => {
    expect(sugestaoDeterministica(nota, hist, regras, validas.pagar)).toEqual({ contaId: "3.2.2.08", origem: "historico" });
  });
  it("histórico de outra direção não vale; cai na regra", () => {
    const h = new Map([[chaveHistorico("receber", FORN.documento), "3.1.1.03"]]);
    expect(sugestaoDeterministica(nota, h, regras, validas.pagar)).toEqual({ contaId: "3.2.2.11", origem: "regra" });
  });
  it("regra pelo documento da contraparte", () => {
    const r = [regra({ tipoMatch: "documento", padrao: "11.222.333/0001-81", contaId: "3.2.2.06" })];
    expect(sugestaoDeterministica(nota, new Map(), r, validas.pagar)?.contaId).toBe("3.2.2.06");
  });
  it("regra de Fornecedores (papel), de valor exato ou do sinal oposto é pulada: vale a próxima válida", () => {
    const r = [
      regra({ padrao: "KALUNGA", contaId: "2.1.1.01", prioridade: 1 }),
      regra({ tipoMatch: "valor_exato", padrao: "1", contaId: "3.2.4.02", prioridade: 2 }),
      regra({ padrao: "KALUNGA", sinal: "entrada", contaId: "3.2.3.02", prioridade: 3 }),
      regra({ padrao: "kalunga", contaId: "3.2.2.08", prioridade: 4 }),
    ];
    expect(sugestaoDeterministica(nota, new Map(), r, validas.pagar)).toEqual({ contaId: "3.2.2.08", origem: "regra" });
  });
  it("histórico com conta que deixou de valer (papel) cai na regra; sem nada, null (vai para a IA)", () => {
    const h = new Map([[chaveHistorico("pagar", FORN.documento), "2.1.1.01"]]);
    expect(sugestaoDeterministica(nota, h, regras, validas.pagar)?.origem).toBe("regra");
    expect(sugestaoDeterministica(nota, new Map(), [], validas.pagar)).toBeNull();
  });
});

describe("resposta da IA", () => {
  const permitidas = {
    receber: new Map(contasParaIA(CONTAS, "receber").map((c) => [c.codigo, c.id])),
    pagar: new Map(contasParaIA(CONTAS, "pagar").map((c) => [c.codigo, c.id])),
  };
  it("código desconhecido, de outro grupo ou de papel é rejeitado; n fora da faixa e repetido saem", () => {
    const r = validarRespostaIA([
      { n: 1, conta_codigo: "3.2.2.08", confianca: 0.9, motivo: "material de escritório" },
      { n: 2, conta_codigo: "9.9.9", confianca: 0.9, motivo: "" }, // não existe
      { n: 3, conta_codigo: "3.2.2.08", confianca: 0.9, motivo: "" }, // despesa numa nota a receber
      { n: 4, conta_codigo: "2.1.1.01", confianca: 0.9, motivo: "" }, // Fornecedores
      { n: 5, conta_codigo: "3.1.1.03", confianca: 2, motivo: "" },
      { n: 6, conta_codigo: "3.2.2.06", confianca: 0.7, motivo: "" },
      { n: 6, conta_codigo: "3.2.2.11", confianca: 0.7, motivo: "" },
      { n: 9, conta_codigo: "3.2.2.06", confianca: 0.7, motivo: "" },
    ], ["pagar", "pagar", "receber", "pagar", "receber", "pagar"], permitidas);
    expect([...r.keys()].sort()).toEqual([0, 4]);
    expect(r.get(0)).toEqual({ contaId: "3.2.2.08", confianca: 0.9, motivo: "material de escritório" });
    expect(r.get(4)?.confianca).toBe(1);
  });
});

describe("texto para a IA e para o título", () => {
  it("linha da nota traz direção, contraparte, itens com CFOP/NCM e retenções", () => {
    const l = linhaNota({ direcao: "pagar", contraparte: FORN, layout: "NF-e", bruto: "300.00", retencoes: [{ tipo: "irrf", valor: "4.50" }],
      itens: [{ descricao: "Papel A4", cfop: "5102", ncm: "48025610", valor: "300.00" }] }, 0);
    expect(l).toMatch(/^1\. RECEBIDA \(a pagar\) \| NF-e \| KALUNGA .* 11222333000181 \| bruto 300.00 \| retenções irrf 4.50/);
    expect(l).toMatch(/Papel A4 \| CFOP 5102 \| NCM 48025610 \| 300.00/);
  });
  it("resumo dos itens: únicos, cabe no limite, conta o resto", () => {
    expect(resumoItens([{ descricao: "Notebook" }, { descricao: "Mouse" }, { descricao: "Notebook" }])).toBe("Notebook; Mouse");
    expect(resumoItens([{ descricao: "a".repeat(10) }, { descricao: "b".repeat(10) }], 15)).toBe(`${"a".repeat(10)} (+1)`);
    expect(resumoItens([])).toBe("");
  });
});
