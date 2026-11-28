import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PLANO_ITG1000 } from "@/db/seed-plano";
import { casarCsv, lerCsvAbertura, type ContaAbertura } from "./abertura";
import { linhasDaIA, semGrupos } from "./relatorios-anteriores";
import { xlsxParaCsv } from "./xlsx";

// plano padrão: id = código, analítica quando nenhum outro código é filho dela
const contas: ContaAbertura[] = PLANO_ITG1000.map(([codigo, nome, natureza]) => ({
  id: codigo, codigo, nome, natureza,
  tipo: PLANO_ITG1000.some(([c]) => c.startsWith(`${codigo}.`)) ? "sintetica" : "analitica",
}));

/** Mesmo caminho do servidor: leitura → sem grupos do outro contador → casamento com o plano. */
const revisar = (texto: string) => {
  const { linhas, grupos } = semGrupos(lerCsvAbertura(texto));
  return { ...casarCsv(linhas, contas), grupos };
};

const esperado = new Map([
  ["1.1.1.01", 150000], // Caixa D
  ["1.1.1.02", 4850000], // Bancos D
  ["1.1.2.01", 2000000], // Clientes D
  ["2.3.1.01", -5000000], // Capital subscrito C
  ["2.3.3.01", -500000], // Lucros acumulados C
]);

describe("balancete do contador anterior → revisão dos saldos iniciais", () => {
  it("CSV exportado: pula o título, usa Classificação e Saldo atual, tira grupos e totais, casa por nome", () => {
    const r = revisar(readFileSync("test/fixtures/balancete-anterior.csv", "utf8"));
    expect(r.saldos).toEqual(esperado);
    // o grupo "Fornecedores" do outro plano não casa com a nossa analítica Fornecedores: só a conta dele fica pendente
    expect(r.pendentes.map((p) => [p.codigo, p.nome, p.saldo, p.natureza])).toEqual([["2.01.02.001", "Fornecedor ABC Ltda", 1500000, "C"]]);
    expect(r.grupos).toBe(8); // 1, 1.01, 1.01.01, 1.01.02, 2, 2.01, 2.01.02, 2.03
    // D = C depois de lançar a pendente: 70.000 de cada lado
    const total = [...r.saldos.values()].reduce((s, v) => s + v, 0) - 1500000;
    expect(total).toBe(0);
  });

  it("XLSX (gravado por outro programa): número vira valor BR com 2 casas, D/C da coluna ao lado do saldo atual", () => {
    const csv = xlsxParaCsv(new Uint8Array(readFileSync("test/fixtures/balancete-anterior.xlsx")));
    expect(csv.split("\n")[0]).toBe("BDX EXEMPLO LTDA - Balancete em 31/12/2025");
    const r = revisar(csv);
    expect(r.saldos).toEqual(esperado);
    expect(r.pendentes.map((p) => p.nome)).toEqual(["Fornecedor ABC Ltda"]);
  });

  it("linhas da IA (PDF): totais e resultado fora, saldo no lado informado", () => {
    const { linhas, ignoradas } = linhasDaIA([
      { codigo: "1.01.01", nome: "DISPONÍVEL", saldo: 50000, natureza: "D", secao: "ativo", totalizador: true },
      { codigo: "1.01.01.002", nome: "Bancos  Conta Movimento", saldo: 48500, natureza: "D", secao: "ativo", totalizador: false },
      { codigo: "2.03.01.001", nome: "Capital Subscrito", saldo: 50000, natureza: "C", secao: "pl", totalizador: false },
      { codigo: "", nome: "Lucros Acumulados", saldo: -1500.5, natureza: "", secao: "pl", totalizador: false },
      { codigo: "3.01", nome: "Receita de serviços", saldo: 9000, natureza: "C", secao: "resultado", totalizador: false },
      { codigo: "1.01.09", nome: "Zerada", saldo: 0, natureza: "D", secao: "ativo", totalizador: false },
    ]);
    expect(ignoradas).toBe(2);
    const r = casarCsv(linhas, contas);
    expect(r.saldos).toEqual(new Map([["1.1.1.02", 4850000], ["2.3.1.01", -5000000], ["2.3.3.01", -150050]]));
    expect(r.pendentes).toEqual([]);
  });
});
