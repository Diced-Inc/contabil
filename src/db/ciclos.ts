import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { enviarEmail, type Email, type ResultadoEmail } from "@/lib/email";
import { adminClient } from "@/supabase/admin";
import { createClient } from "@/supabase/server";
import { db } from ".";
import { CRON_WHERE, TIPOS_CRON, ciclosMensais, guias, notificacoes, type TipoNotificacao } from "./schema";

const ehCron = (t: TipoNotificacao) => (TIPOS_CRON as readonly TipoNotificacao[]).includes(t);

type BaseNotificacao = { empresaId: string; cicloId: string | null; tipo: TipoNotificacao };

/**
 * Grava a tentativa no histórico. E-mail de evento (convite, extrato recebido, guia paga...) vira uma linha a cada envio;
 * os do cron atualizam a linha do dia (nova tentativa no mesmo dia não duplica).
 */
export async function registrarNotificacao(base: BaseNotificacao, para: string, assunto: string, r: ResultadoEmail) {
  const v = { status: r.status, resendId: r.id ?? null, erro: r.erro ?? null, assunto };
  const q = db.insert(notificacoes).values({ ...base, para, ...v });
  if (!ehCron(base.tipo) || !base.cicloId) return void (await q);
  await q.onConflictDoUpdate({
    target: [notificacoes.cicloId, notificacoes.tipo, notificacoes.para, notificacoes.dataRef],
    targetWhere: CRON_WHERE,
    set: { ...v, createdAt: new Date() },
  });
}

/** Envia e registra a tentativa (ver registrarNotificacao). */
export async function notificar(base: BaseNotificacao, para: string, email: Omit<Email, "para">) {
  const r = await enviarEmail({ para, ...email });
  if (r.status === "erro") console.error(`[notificacao] ${base.tipo} para ${para}:`, r.erro);
  await registrarNotificacao(base, para, email.assunto, r);
  return r.status;
}

/** Ciclo da competência, criado na primeira vez que alguém precisa dele. */
export async function garantirCiclo(empresaId: string, competencia: string) {
  await db.insert(ciclosMensais).values({ empresaId, competencia }).onConflictDoNothing();
  const [c] = await db
    .select()
    .from(ciclosMensais)
    .where(and(eq(ciclosMensais.empresaId, empresaId), eq(ciclosMensais.competencia, competencia)));
  return c;
}

/**
 * Bucket "documentos": service role quando configurada; senão o client da sessão (policies por pode_acessar_empresa).
 * Quem chama já autorizou com requireMembro/requireUser.
 */
export async function bucketDocumentos() {
  return (adminClient() ?? (await createClient())).storage.from("documentos");
}

/** Metadados reais dos objetos já enviados (tamanho e MIME vêm do Storage, não do navegador). */
export async function objetosDocumentos(paths: string[]) {
  if (paths.length === 0) return new Map<string, { tamanho: number; mime: string }>();
  const linhas = await db.execute<{ name: string; tamanho: string | null; mime: string | null }>(sql`
    select name, metadata->>'size' as tamanho, metadata->>'mimetype' as mime
    from storage.objects where bucket_id = 'documentos' and name in ${paths}`);
  return new Map(linhas.map((l) => [l.name, { tamanho: Number(l.tamanho ?? 0), mime: l.mime ?? "application/octet-stream" }]));
}

/** Guias dos ciclos, por vencimento. Sem `comRascunhos`, só as já enviadas ao cliente. Quem chama já autorizou. */
export function listarGuias(cicloIds: string[], { comRascunhos }: { comRascunhos: boolean }) {
  if (cicloIds.length === 0) return Promise.resolve([]);
  return db
    .select()
    .from(guias)
    .where(and(inArray(guias.cicloId, cicloIds), comRascunhos ? undefined : isNotNull(guias.enviadoEm)))
    .orderBy(asc(guias.vencimento), asc(guias.createdAt));
}
