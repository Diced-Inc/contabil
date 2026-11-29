import Anthropic from "@anthropic-ai/sdk";
import type { Direcao, ItemNota, RetencaoNota } from "./index";
import { validarRespostaIA, type ItemRespostaIA } from "./sugestao";

export type NotaIA = {
  direcao: Direcao; contraparte: { documento: string; nome: string }; layout: string;
  bruto: string; retencoes: RetencaoNota[]; itens: ItemNota[];
};
export type ContaIA = { id: string; codigo: string; nome: string };
export type ExemploNotaIA = { direcao: Direcao; contraparte: string; descricao: string; contaCodigo: string };

const SYSTEM = `Você é um contador brasileiro registrando notas fiscais de uma pequena empresa (regime de competência, ITG 1000).
Para cada nota da lista, escolha a conta de contrapartida do reconhecimento:
- Nota EMITIDA pela empresa (a receber): a conta de receita (venda de serviços, de mercadorias, de produtos, outras receitas).
- Nota RECEBIDA pela empresa (a pagar): o custo ou despesa do que foi comprado; ou estoque, quando é mercadoria/insumo para revenda ou produção; ou imobilizado, quando é bem durável de uso próprio (computador, máquina, móvel, veículo) com valor relevante; ou intangível, quando é licença de software de uso permanente (assinatura/mensalidade é despesa).
Clientes e Fornecedores são a conta do próprio título e não estão na lista: nunca as sugira.
Atenção ao CFOP: na nota recebida ele é o CFOP de saída do fornecedor (5.xxx/6.xxx, ex. 5102 "venda de mercadoria"); isso NÃO é receita da empresa, é uma compra.
Use a descrição dos itens, o NCM e o código de serviço para decidir; o nome do fornecedor ajuda. Bem de pequeno valor (material de escritório, periféricos baratos, ferramentas simples) vai para despesa.
Peças e componentes para um bem que a empresa já tem (memória RAM, SSD/HD, placa, peça de máquina ou veículo): depende da finalidade. Reparo ou reposição é despesa de manutenção; melhoria que aumenta a vida útil ou a capacidade do bem é imobilizado. A nota não diz isso: escolha a mais provável, confiança no máximo 0.5 e motivo "manutenção ou melhoria do ativo? conferir".
Se uma nota anterior desta empresa (exemplos) tem a mesma contraparte ou o mesmo tipo de item, siga a conta dela.
Confiança de 0 a 1; abaixo de 0.6 quando houver dúvida real (ex.: não dá para saber se é revenda ou uso próprio) e diga no motivo o que falta saber. Motivo: até 12 palavras.
Use só códigos da lista da direção da nota. Responda chamando a ferramenta sugerir_contas uma única vez, com um item para cada nota (n = número da nota na lista).`;

const TOOL: Anthropic.Tool = {
  name: "sugerir_contas",
  description: "Conta de contrapartida de cada nota fiscal, pelo número na lista",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["itens"],
    properties: {
      itens: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["n", "conta_codigo", "confianca", "motivo"],
          properties: {
            n: { type: "integer", description: "Número da nota, como na lista" },
            conta_codigo: { type: "string", description: "Código da conta, exatamente como na lista da direção da nota" },
            confianca: { type: "number", description: "Confiança de 0 a 1" },
            motivo: { type: "string" },
          },
        },
      },
    },
  },
};

let client: Anthropic | undefined; // lazy: importar sem ANTHROPIC_API_KEY não pode quebrar

const ROTULO: Record<Direcao, string> = { receber: "EMITIDA (a receber)", pagar: "RECEBIDA (a pagar)" };
const corta = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** Uma linha por nota: direção, contraparte, valores e até 8 itens (descrição | CFOP | NCM | serviço | valor). */
export function linhaNota(n: NotaIA, i: number) {
  const rets = n.retencoes.length ? ` | retenções ${n.retencoes.map((r) => `${r.tipo} ${r.valor}`).join(", ")}` : "";
  const itens = n.itens.slice(0, 8).map((it) =>
    `   - ${corta(it.descricao, 300)}${it.cfop ? ` | CFOP ${it.cfop}` : ""}${it.ncm ? ` | NCM ${it.ncm}` : ""}${it.servico ? ` | serviço ${it.servico}` : ""}${it.valor ? ` | ${it.valor}` : ""}`);
  const mais = n.itens.length > 8 ? [`   (+${n.itens.length - 8} itens)`] : [];
  return [`${i + 1}. ${ROTULO[n.direcao]} | ${n.layout} | ${n.contraparte.nome || "(sem nome)"} ${n.contraparte.documento} | bruto ${n.bruto}${rets}`, ...itens, ...mais].join("\n");
}

/**
 * Sugere a conta de um lote (até ~15 notas) numa chamada. Devolve só os itens válidos (código da lista da direção, n
 * único); os que faltarem ficam sem sugestão. Lança em falha de API, recusa ou resposta cortada.
 */
export async function sugerirContasIA(
  notas: NotaIA[], contas: Record<Direcao, ContaIA[]>, exemplos: ExemploNotaIA[], { timeoutMs = 120_000 }: { timeoutMs?: number } = {},
) {
  client ??= new Anthropic({ maxRetries: 1 });
  const dirs = new Set(notas.map((n) => n.direcao));
  const plano = (["receber", "pagar"] as const).filter((d) => dirs.has(d))
    .map((d) => `Contas para nota ${ROTULO[d]} (código | nome):\n${contas[d].map((c) => `${c.codigo} | ${c.nome}`).join("\n")}`).join("\n\n");
  const user = `${plano}\n\n` +
    (exemplos.length
      ? `Notas já registradas pelo contador nesta empresa (direção | contraparte | itens → conta):\n${exemplos.map((e) => `${e.direcao} | ${e.contraparte} | ${corta(e.descricao, 160)} → ${e.contaCodigo}`).join("\n")}\n\n`
      : "") +
    `Notas:\n${notas.map(linhaNota).join("\n")}`;
  const permitidas = {
    receber: new Map(contas.receber.map((c) => [c.codigo, c.id])),
    pagar: new Map(contas.pagar.map((c) => [c.codigo, c.id])),
  };

  const prazo = Date.now() + timeoutMs;
  // tool_choice forçado dá 400 nos modelos atuais: auto + strict + instrução, com 1 nova tentativa.
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const resta = prazo - Date.now();
    if (resta < 5_000) break;
    const res = await client.messages.create({
      model: process.env.IA_MODEL ?? "claude-sonnet-5-5",
      max_tokens: 8000,
      output_config: { effort: "low" },
      system: SYSTEM,
      messages: [{ role: "user", content: user }],
      tools: [TOOL],
      tool_choice: { type: "auto", disable_parallel_tool_use: true },
    }, { signal: AbortSignal.timeout(resta) });
    if (res.stop_reason === "refusal") throw new Error("IA recusou sugerir");
    if (res.stop_reason === "max_tokens") throw new Error("Resposta da IA cortada (max_tokens)");
    const tu = res.content.find((b) => b.type === "tool_use");
    if (!tu) continue;
    return validarRespostaIA((tu.input as { itens: ItemRespostaIA[] }).itens ?? [], notas.map((n) => n.direcao), permitidas);
  }
  throw new Error("IA não retornou sugestão");
}
