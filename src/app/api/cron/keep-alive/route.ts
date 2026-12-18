import { sql } from "drizzle-orm";
import { db } from "@/db";
import { executarCron } from "@/db/cron";

// Supabase Free pausa o projeto após 7 dias sem atividade. A Vercel chama esta rota
// diariamente (vercel.json) com `Authorization: Bearer ${CRON_SECRET}`.
export async function GET(request: Request) {
  return executarCron(request, "/api/cron/keep-alive", async () => {
    const [row] = await db.execute<{ agora: string }>(sql`select now()::text as agora`);
    return { ok: true, agora: row.agora };
  });
}
