"use server";

import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { bucketDocumentos, objetosDocumentos } from "@/db/ciclos";
import { relatoriosAnteriores } from "@/db/schema";
import { lerCsvAbertura, type LinhaCsv } from "@/lib/abertura";
import { nomeParaPath } from "@/lib/ciclo";
import { decodificar } from "@/lib/csv";
import { extrairSaldosIA } from "@/lib/relatorio-anterior-ia";
import { linhasDaIA, MAX_ANTERIOR, mimeAnterior, semGrupos, TIPOS_ANTERIOR, viraSaldos, type TipoAnterior } from "@/lib/relatorios-anteriores";
import { xlsxParaCsv } from "@/lib/xlsx";
import { requireUser } from "@/supabase/server";

type Resultado<T = object> = { erro: string } | ({ ok: true } & T);
const uuid = z.uuid();
/** Pasta dos relatórios anteriores; o prefixo anterior- deixa o arquivo só para contadores (policy do bucket). */
const prefixo = (empresaId: string) => `${empresaId}/anteriores/anterior-`;

/** Passo 1: valida o arquivo e devolve a URL assinada de upload (o arquivo não passa pela server action). */
export async function prepararAnterior(empresaId: string, arquivo: { nome: string; tamanho: number }): Promise<Resultado<{ path: string; token: string; mime: string }>> {
  await requireUser();
  if (!uuid.safeParse(empresaId).success) return { erro: "Empresa inválida." };
  const mime = mimeAnterior(arquivo.nome);
  if (!mime) return { erro: `${arquivo.nome}: formato não aceito (use PDF, XLSX, XLS, CSV, PNG ou JPG).` };
  if (!(arquivo.tamanho > 0) || arquivo.tamanho > MAX_ANTERIOR) return { erro: `${arquivo.nome}: o limite é 20 MB.` };
  const { data, error } = await (await bucketDocumentos()).createSignedUploadUrl(`${prefixo(empresaId)}${randomUUID()}-${nomeParaPath(arquivo.nome)}`);
  if (error) return { erro: `Não foi possível preparar o envio: ${error.message}` };
  return { ok: true, path: data.path, token: data.token, mime };
}

const opcional = (max: number) => z.string().trim().max(max).transform((s) => s || null);
const registroSchema = z.object({
  path: z.string().max(400),
  nome: z.string().trim().min(1).max(200),
  exercicio: z.number().int().min(1950, "Exercício inválido.").max(2100, "Exercício inválido."),
  tipo: z.enum(Object.keys(TIPOS_ANTERIOR) as [TipoAnterior, ...TipoAnterior[]], "Escolha o tipo do relatório."),
  contadorAnterior: opcional(200),
  crc: opcional(40),
  observacao: opcional(1000),
});

/** Passo 2: confere que o arquivo chegou ao Storage (tamanho e tipo reais) e grava o registro. */
export async function registrarAnterior(empresaId: string, dados: z.input<typeof registroSchema>): Promise<Resultado> {
  const user = await requireUser();
  const r = registroSchema.safeParse(dados);
  if (!r.success || !uuid.safeParse(empresaId).success) return { erro: r.error?.issues[0].message ?? "Empresa inválida." };
  if (!r.data.path.startsWith(prefixo(empresaId)) || r.data.path.includes("..")) return { erro: "Arquivo fora da pasta da empresa." };
  const obj = (await objetosDocumentos([r.data.path])).get(r.data.path);
  if (!obj) return { erro: "O arquivo não chegou. Envie de novo." };
  if (obj.tamanho > MAX_ANTERIOR) {
    await (await bucketDocumentos()).remove([r.data.path]);
    return { erro: "O arquivo passa de 20 MB." };
  }
  await db.insert(relatoriosAnteriores).values({ empresaId, ...r.data, mime: obj.mime, tamanho: obj.tamanho, createdBy: user.id }).onConflictDoNothing();
  revalidatePath(`/e/${empresaId}`, "layout");
  return { ok: true };
}

/** Upload abandonado (erro no registro): apaga do Storage se nenhum registro usa. */
export async function descartarAnterior(empresaId: string, path: string): Promise<Resultado> {
  await requireUser();
  if (!uuid.safeParse(empresaId).success || !path.startsWith(prefixo(empresaId)) || path.includes("..")) return { erro: "Arquivo inválido." };
  const [usado] = await db.select({ id: relatoriosAnteriores.id }).from(relatoriosAnteriores).where(eq(relatoriosAnteriores.path, path));
  if (!usado) await (await bucketDocumentos()).remove([path]);
  return { ok: true };
}

async function doc(empresaId: string, id: string) {
  if (!uuid.safeParse(empresaId).success || !uuid.safeParse(id).success) return null;
  const [d] = await db.select().from(relatoriosAnteriores).where(and(eq(relatoriosAnteriores.id, id), eq(relatoriosAnteriores.empresaId, empresaId)));
  return d ?? null;
}

export async function removerAnterior(empresaId: string, id: string): Promise<Resultado> {
  await requireUser();
  const d = await doc(empresaId, id);
  if (!d) return { erro: "Relatório não encontrado." };
  const { error } = await (await bucketDocumentos()).remove([d.path]);
  if (error) return { erro: `Não foi possível apagar o arquivo: ${error.message}` };
  await db.delete(relatoriosAnteriores).where(eq(relatoriosAnteriores.id, id));
  revalidatePath(`/e/${empresaId}`, "layout");
  return { ok: true };
}

/**
 * "Usar como saldos iniciais": lê o Balanço/Balancete enviado e devolve as linhas no formato da importação CSV dos
 * Saldos iniciais (a tela casa com o plano e o contador revisa; nada é lançado aqui). CSV/XLSX direto; PDF e imagem pela IA.
 */
export async function lerAnteriorAction(empresaId: string, id: string): Promise<Resultado<{ linhas: LinhaCsv[]; ignoradas: number; data: string; fonte: "planilha" | "ia" }>> {
  await requireUser();
  const d = await doc(empresaId, id);
  if (!d) return { erro: "Relatório não encontrado." };
  if (!viraSaldos(d.tipo)) return { erro: "Só Balanço Patrimonial ou Balancete viram saldos iniciais." };
  const { data: blob, error } = await (await bucketDocumentos()).download(d.path);
  if (error || !blob) return { erro: "Não foi possível abrir o arquivo enviado." };
  const buf = new Uint8Array(await blob.arrayBuffer());
  const ext = d.nome.toLowerCase().split(".").pop();
  const fim = `${d.exercicio}-12-31`;
  try {
    if (ext === "xls") return { erro: "XLS antigo não dá para ler: salve como XLSX ou CSV e envie de novo." };
    if (ext === "csv" || ext === "xlsx") {
      const texto = ext === "csv" ? decodificar(buf).texto : xlsxParaCsv(buf);
      const { linhas, grupos } = semGrupos(lerCsvAbertura(texto));
      return { ok: true, linhas, ignoradas: grupos, data: fim, fonte: "planilha" };
    }
    const ia = await extrairSaldosIA(buf, d.mime);
    const { linhas: brutas, ignoradas } = linhasDaIA(ia.contas);
    const { linhas, grupos } = semGrupos(brutas);
    return { ok: true, linhas, ignoradas: ignoradas + grupos, data: ia.data ?? fim, fonte: "ia" };
  } catch (e) {
    console.error("[anteriores] leitura:", e);
    return { erro: `Não foi possível ler os saldos: ${(e as Error).message}` };
  }
}
