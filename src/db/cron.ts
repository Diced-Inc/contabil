import { desc, eq, sql } from "drizzle-orm";
import { db } from ".";
import { cronExecucoes } from "./schema";

/** Rotas de vercel.json com o nome que o contador vê. */
export const ROTINAS = {
  "/api/cron/avisos": "Avisos por e-mail aos clientes",
  "/api/cron/licitacoes": "Busca de licitações",
  "/api/cron/keep-alive": "Manter o banco ativo",
} as const;
export type Rota = keyof typeof ROTINAS;

const autorizado = (request: Request) => {
  const segredo = process.env.CRON_SECRET;
  return !!segredo && request.headers.get("authorization") === `Bearer ${segredo}`;
};

/**
 * Roda o cron registrando a execução em cron_execucoes. ok=false (ou exceção) devolve HTTP 500, para a Vercel
 * marcar a execução como falha; o resumo vai no corpo e fica gravado.
 */
export async function executarCron(request: Request, rota: Rota, rodar: () => Promise<{ ok: boolean }>) {
  if (!autorizado(request)) return new Response("Unauthorized", { status: 401 });
  // o registro nunca impede a rotina de rodar
  const e = await db.insert(cronExecucoes).values({ rota }).returning({ id: cronExecucoes.id }).then(([x]) => x, (err) => void console.error("[cron] registro:", err));
  let resumo: { ok: boolean; erro?: string };
  try {
    resumo = await rodar();
  } catch (err) {
    console.error(`[cron] ${rota}:`, err);
    resumo = { ok: false, erro: err instanceof Error ? err.message : String(err) };
  }
  if (e) await db.update(cronExecucoes).set({ fim: new Date(), ok: resumo.ok, resumo }).where(eq(cronExecucoes.id, e.id)).catch((err) => console.error("[cron] registro:", err));
  return Response.json(resumo, { status: resumo.ok ? 200 : 500 });
}

/** Rotina que falhou na última execução ou não roda há mais de 26 h (a Vercel chama uma vez por dia, em algum minuto da hora). */
export type ProblemaRotina = { rota: Rota; nome: string; falhou: boolean; quando: Date; erro: string | null };

export async function problemasDasRotinas(agora = new Date()): Promise<ProblemaRotina[]> {
  const ultimas = await db
    .selectDistinctOn([cronExecucoes.rota], {
      rota: cronExecucoes.rota, inicio: cronExecucoes.inicio, ok: cronExecucoes.ok, erro: sql<string | null>`${cronExecucoes.resumo}->>'erro'`,
    })
    .from(cronExecucoes)
    .orderBy(cronExecucoes.rota, desc(cronExecucoes.inicio));
  const problemas: ProblemaRotina[] = [];
  for (const u of ultimas) {
    if (!(u.rota in ROTINAS)) continue;
    const rota = u.rota as Rota;
    const parada = agora.getTime() - u.inicio.getTime() > 26 * 3_600_000;
    // ok null e recente = ainda rodando
    if (u.ok === false || parada) problemas.push({ rota, nome: ROTINAS[rota], falhou: u.ok === false && !parada, quando: u.inicio, erro: u.erro });
  }
  return problemas;
}
