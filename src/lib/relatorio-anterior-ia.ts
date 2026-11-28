import Anthropic from "@anthropic-ai/sdk";
import type { LinhaIA } from "./relatorios-anteriores";

const SYSTEM = `Você transcreve balancetes e balanços patrimoniais brasileiros (PDF ou imagem) feitos por outro contador.
Regras:
- Liste TODAS as contas com saldo, de todas as páginas, na ordem em que aparecem, incluindo linhas de grupo e de total.
- codigo: a classificação/código hierárquico impresso (ex.: "1.1.1.02"); se só houver código reduzido, use ele; "" se não houver.
- nome: o nome da conta como impresso.
- saldo: o saldo FINAL da conta (saldo atual / do período / do exercício), número positivo com ponto decimal. Nunca o saldo anterior, nem débitos/créditos do período. Num balanço comparativo, use a coluna do exercício mais recente.
- natureza: "D" para saldo devedor e "C" para credor, pelo sufixo D/C, pelo sinal ou pelo grupo (Ativo D; Passivo e PL C, retificadoras ao contrário); "" se não der para saber.
- secao: "ativo", "passivo", "pl" (patrimônio líquido) ou "resultado" (receitas, custos, despesas, apuração); "" se não der para saber.
- totalizador: true para linha de grupo/subtotal/total (soma de outras contas listadas abaixo ou acima dela), false para conta que recebe lançamento.
- data_saldos: a data a que os saldos se referem (fim do período), YYYY-MM-DD; "" se não constar.
Não invente contas nem valores. Responda chamando a ferramenta registrar_saldos uma única vez.`;

const TOOL: Anthropic.Tool = {
  name: "registrar_saldos",
  description: "Registra os saldos por conta lidos do balancete ou balanço",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["data_saldos", "contas"],
    properties: {
      data_saldos: { type: "string", description: "YYYY-MM-DD" },
      contas: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["codigo", "nome", "saldo", "natureza", "secao", "totalizador"],
          properties: {
            codigo: { type: "string" },
            nome: { type: "string" },
            saldo: { type: "number" },
            natureza: { type: "string", enum: ["D", "C", ""] },
            secao: { type: "string", enum: ["ativo", "passivo", "pl", "resultado", ""] },
            totalizador: { type: "boolean" },
          },
        },
      },
    },
  },
};

let client: Anthropic | undefined; // lazy: importar sem ANTHROPIC_API_KEY não pode quebrar

/** Saldos por conta de um balancete/balanço em PDF ou imagem (PNG/JPEG). */
export async function extrairSaldosIA(buf: Uint8Array, mime: string): Promise<{ contas: LinhaIA[]; data?: string }> {
  client ??= new Anthropic();
  const data = Buffer.from(buf).toString("base64");
  const arquivo: Anthropic.ContentBlockParam = mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
    : { type: "image", source: { type: "base64", media_type: mime === "image/png" ? "image/png" : "image/jpeg", data } };
  // tool_choice forçado dá 400 nos modelos atuais: auto + strict + instrução, com 1 nova tentativa (igual a extrato-ia.ts).
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const res = await client.messages.create({
      model: process.env.IA_MODEL ?? "claude-sonnet-5-5",
      max_tokens: 16000,
      output_config: { effort: "low" }, // transcrição; o orçamento vai para a saída, não para raciocínio
      system: SYSTEM,
      messages: [{ role: "user", content: [arquivo, { type: "text", text: "Transcreva os saldos por conta deste relatório." }] }],
      tools: [TOOL],
      tool_choice: { type: "auto", disable_parallel_tool_use: true },
    });
    if (res.stop_reason === "refusal") throw new Error("a IA recusou o documento");
    if (res.stop_reason === "max_tokens") throw new Error("relatório longo demais para uma leitura; envie o balancete em CSV ou XLSX");
    const tu = res.content.find((b) => b.type === "tool_use");
    if (!tu) continue;
    const i = tu.input as { data_saldos: string; contas: LinhaIA[] };
    return { contas: i.contas, ...(/^\d{4}-\d{2}-\d{2}$/.test(i.data_saldos) && { data: i.data_saldos }) };
  }
  throw new Error("a IA não retornou os saldos");
}
