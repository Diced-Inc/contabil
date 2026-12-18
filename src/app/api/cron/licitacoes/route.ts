import { executarCron } from "@/db/cron";
import { classificarPendentes, enviarAlertasLicitacoes, sincronizarLicitacoes, ufsParaSincronizar } from "@/db/licitacoes";

// A Vercel chama às 10:30 e às 10:45 UTC (07:30/07:45 em Brasília) com `Authorization: Bearer ${CRON_SECRET}` (vercel.json).
// Sincroniza as UFs configuradas (o que faltar continua na execução seguinte: a das 10:45 retoma a página onde a primeira
// parou), classifica as novas e manda os alertas das buscas salvas.
export const maxDuration = 300;

export async function GET(request: Request) {
  return executarCron(request, "/api/cron/licitacoes", async () => {
    const inicio = Date.now();
    const ufs = await ufsParaSincronizar();
    // CE (~26 páginas) leva 2 a 4 min; 180 s + uma página lenta com novas tentativas (até ~105 s) cabem nos 300 s
    const sync = await sincronizarLicitacoes({ ufs, prazoMs: 180_000 });
    // até 60 s de IA, sem passar de ~230 s no total (um lote em andamento ainda pode levar até o timeout da IA); o que sobrar fica para amanhã
    const classificacao = await classificarPendentes({ prazoMs: Math.max(0, Math.min(60_000, 230_000 - (Date.now() - inicio))) });
    const site = process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin;
    const alertas = await enviarAlertasLicitacoes(site);
    return { ok: sync.every((s) => s.status !== "erro"), sync, classificacao, alertas };
  });
}
