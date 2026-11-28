/**
 * Saldos iniciais (puro, roda no cliente e no servidor): partidas do lançamento de abertura, leitura e casamento do
 * CSV do balancete com o plano, e saldo do extrato na data da abertura.
 */
import { dividir, parseValor } from "./csv";
import { cents, fmtValor, fromCents } from "./format";
import type { PartidaInput } from "./lancamentos";
import { norm } from "./tributos";

export type ContaAbertura = { id: string; codigo: string; nome: string; natureza: "D" | "C"; tipo: "analitica" | "sintetica" };
/** Só contas patrimoniais (classes 1 e 2) têm saldo inicial; o resultado começa zerado. */
export const patrimonial = (codigo: string) => /^[12](\.|$)/.test(codigo);

/** Saldo de uma conta em centavos, D − C (positivo devedor). */
export type SaldoConta = { contaId: string; saldo: number };

/**
 * Uma partida por conta com saldo. D ≠ C é erro, salvo `diferenca`: a sobra vai para Lucros acumulados (crédito, se
 * sobram débitos) ou Prejuízos acumulados (débito, se sobram créditos).
 */
export function partidasAbertura(saldos: SaldoConta[], diferenca?: { lucrosId: string; prejuizosId: string } | null) {
  const partidas: PartidaInput[] = [];
  let total = 0;
  for (const s of saldos) {
    if (!Number.isInteger(s.saldo)) throw new Error("Saldo inválido");
    if (s.saldo === 0) continue;
    partidas.push(s.saldo > 0 ? { contaId: s.contaId, debito: fromCents(s.saldo) } : { contaId: s.contaId, credito: fromCents(-s.saldo) });
    total += s.saldo;
  }
  if (total !== 0) {
    if (!diferenca)
      throw new Error(`Débitos e créditos não fecham (diferença de R$ ${fmtValor(fromCents(Math.abs(total)))}): corrija os saldos ou lance a diferença em Lucros/Prejuízos acumulados`);
    partidas.push(total > 0 ? { contaId: diferenca.lucrosId, credito: fromCents(total) } : { contaId: diferenca.prejuizosId, debito: fromCents(-total) });
  }
  if (partidas.length < 2) throw new Error("Informe o saldo de ao menos duas contas");
  return { partidas, diferenca: total };
}

export type LinhaCsv = { linha: number; codigo: string; nome: string; saldo: number; natureza: "D" | "C" | null };

const NATUREZA = /^(nat|d\/?c$|tipo)/;

/**
 * Colunas de um cabeçalho, ou null se não for um. Balancete exportado de outro sistema costuma ter "Código" (reduzido)
 * e "Classificação" (o código hierárquico), e "Saldo anterior" antes de "Saldo atual": vale a classificação e o saldo
 * atual/final; a natureza é a coluna D/C logo depois do saldo escolhido, se houver.
 */
function colunas(cab: string[]) {
  const col = (re: RegExp, fora: (c: string) => boolean = () => false, menos = -1) =>
    cab.findIndex((c, i) => i !== menos && re.test(c) && !fora(c));
  const classif = col(/^classifica/);
  const codigo = classif >= 0 ? classif : col(/^cod/);
  const nome = col(/^(nome|descri|conta)/, () => false, codigo);
  const atual = col(/^saldo (atual|final)/);
  const saldo = atual >= 0 ? atual : col(/^(saldo|valor)/, (c) => /anterior|inicial/.test(c));
  if (saldo < 0 || (codigo < 0 && nome < 0)) return null;
  const natureza = NATUREZA.test(cab[saldo + 1] ?? "") ? saldo + 1 : col(NATUREZA);
  return { codigo, nome, saldo, natureza };
}

/** "D", "Devedor(a)" → D; "C", "Credor(a)" → C. */
const lado = (s: string): "D" | "C" | null => (/^d/i.test(s.trim()) ? "D" : /^c/i.test(s.trim()) ? "C" : null);

/**
 * CSV do balancete com cabeçalho: código e/ou nome, saldo e natureza (D/C, opcional). Separador ; , ou tab. O cabeçalho
 * é a primeira linha (entre as 30 primeiras) que tem as colunas: linhas de título antes dele (empresa, período) são
 * puladas. Saldo pode vir com o lado no fim ("1.234,56 D"). Linhas sem saldo ou com saldo zero são puladas.
 */
export function lerCsvAbertura(texto: string): LinhaCsv[] {
  const linhas = texto.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (!linhas.some((l) => l.trim())) throw new Error("Arquivo vazio");
  let achado: { i0: number; sep: string; c: NonNullable<ReturnType<typeof colunas>> } | null = null;
  for (let i = 0; i < Math.min(linhas.length, 30) && !achado; i++) {
    if (!linhas[i].trim()) continue;
    for (const sep of [";", "\t", ","]) {
      const c = linhas[i].includes(sep) ? colunas(dividir(linhas[i], sep).map(norm)) : null;
      if (c) { achado = { i0: i, sep, c }; break; }
    }
  }
  if (!achado) throw new Error("Cabeçalho não reconhecido: use as colunas codigo (ou nome), saldo e natureza (D/C)");
  const { i0, sep, c: { codigo, nome, saldo, natureza } } = achado;
  const out: LinhaCsv[] = [];
  linhas.forEach((l, i) => {
    if (i <= i0 || !l.trim()) return;
    const c = dividir(l, sep).map((x) => x.trim());
    let bruto = c[saldo] ?? "";
    let nat = natureza >= 0 ? lado(c[natureza] ?? "") : null;
    const sufixo = /\s*([DC])$/i.exec(bruto);
    if (sufixo) { nat ??= lado(sufixo[1]); bruto = bruto.slice(0, sufixo.index); }
    const v = parseValor(bruto);
    if (v === null || cents(v) === 0) return;
    const n = nome >= 0 ? c[nome] ?? "" : "";
    // coluna "Conta" com códigos: vale como código
    const cod = codigo >= 0 ? c[codigo] ?? "" : /^\d+(\.\d+)*$/.test(n) ? n : "";
    out.push({ linha: i + 1, codigo: cod, nome: cod === n ? "" : n, saldo: cents(v), natureza: nat });
  });
  return out;
}

export type Pendente = LinhaCsv & { motivo: string };

/**
 * Casa as linhas do CSV com as analíticas patrimoniais: pelo código, senão pelo nome normalizado (único). Saldo no
 * lado da natureza informada (sem ela, no da conta); negativo inverte. Linhas da mesma conta somam. Linhas de
 * sintéticas são totais do balancete e ficam de fora (`ignoradas`); o resto sem conta vai para `pendentes`.
 */
export function casarCsv(linhas: LinhaCsv[], contas: ContaAbertura[]) {
  const saldos = new Map<string, number>();
  const pendentes: Pendente[] = [];
  let ignoradas = 0;
  const porNome = (n: string) => {
    const xs = contas.filter((c) => c.tipo === "analitica" && patrimonial(c.codigo) && norm(c.nome) === norm(n));
    return xs.length === 1 ? xs[0] : null;
  };
  for (const l of linhas) {
    const pc = l.codigo ? contas.find((c) => c.codigo === l.codigo) : undefined;
    if (pc?.tipo === "sintetica") { ignoradas++; continue; }
    const conta = pc ?? (l.nome ? porNome(l.nome) : null);
    if (!conta) { pendentes.push({ ...l, motivo: "Sem conta no plano" }); continue; }
    if (!patrimonial(conta.codigo)) { pendentes.push({ ...l, motivo: `${conta.codigo} é de resultado: apure antes da abertura` }); continue; }
    const valor = l.saldo * ((l.natureza ?? conta.natureza) === "D" ? 1 : -1);
    saldos.set(conta.id, (saldos.get(conta.id) ?? 0) + valor);
  }
  return { saldos, pendentes, ignoradas };
}

/** Saldo do extrato no fim do dia `data`, a partir do saldo de um OFX (em `dataSaldo`) e dos movimentos por dia. */
export function saldoExtratoNaData(ref: { saldo: number; dataSaldo: string }, dias: { data: string; valor: number }[], data: string) {
  let s = ref.saldo;
  for (const d of dias) {
    if (d.data > data && d.data <= ref.dataSaldo) s -= d.valor;
    else if (d.data > ref.dataSaldo && d.data <= data) s += d.valor;
  }
  return s;
}
