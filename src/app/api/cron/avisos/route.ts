import { and, eq, gte, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { garantirCiclo, listarGuias, notificar } from "@/db/ciclos";
import { executarCron } from "@/db/cron";
import { ciclosMensais, empresas, membros, notificacoes, type CicloMensal, type Guia } from "@/db/schema";
import { avisosDoDia, diasEntre, DIAS_RETENTATIVA, guiasDoLembrete, retentativas, somarDias, TIPOS_AVISO, type Aviso } from "@/lib/avisos";
import { competenciaAtual, nomeCompetencia } from "@/lib/ciclo";
import { emailLembreteGuias, emailPedidoExtrato } from "@/lib/email";
import { rotuloGuia } from "@/lib/guias";
import { hoje as hojeSP } from "@/lib/format";
import { requireUser } from "@/supabase/server";

// A Vercel chama diariamente às 11:00 UTC (08:00 em Brasília) com `Authorization: Bearer ${CRON_SECRET}` (vercel.json).
// O contador logado pode simular uma empresa: POST ?empresa=<id>&simular=1 (sempre sem enviar).

type Linha = { tipo: Aviso["tipo"]; competencia: string; para: string; assunto: string; status: string };
type Resumo = { id: string; nome: string; avisos: Linha[]; erro?: string };

const cronAutorizado = (request: Request) => {
  const segredo = process.env.CRON_SECRET;
  return !!segredo && request.headers.get("authorization") === `Bearer ${segredo}`;
};

/** Lembrete das guias: só as em aberto (enviadas, não pagas, não vencidas); `dias` = até a que vence primeiro. */
function montarEmail(a: Aviso, ciclo: (CicloMensal & { guias: Guia[] }) | undefined, empresa: string, link: string, hoje: string) {
  const competencia = nomeCompetencia(a.competencia);
  if (a.tipo !== "lembrete_das") return emailPedidoExtrato({ empresa, competencia, link, lembrete: a.tipo === "lembrete_extrato" });
  const abertas = guiasDoLembrete(ciclo!.guias, hoje);
  return emailLembreteGuias({
    empresa,
    competencia,
    guias: abertas.map((g) => ({ nome: rotuloGuia(g), valor: g.valor, vencimento: g.vencimento })),
    dias: diasEntre(hoje, abertas[0].vencimento),
    link,
  });
}

async function rodar({ empresaId, simular, site }: { empresaId: string | null; simular: boolean; site: string }) {
  const hoje = hojeSP();
  const competencia = competenciaAtual(hoje);
  const lista = await db
    .select()
    .from(empresas)
    .where(
      and(
        empresaId ? eq(empresas.id, empresaId) : undefined,
        simular ? undefined : eq(empresas.avisosAtivos, true), // a simulação mostra o que a configuração salva faria
      ),
    );
  const ids = lista.map((e) => e.id);
  const [clientes, ciclos] = await Promise.all([
    db
      .select({ empresaId: membros.empresaId, email: membros.email })
      .from(membros)
      .where(and(inArray(membros.empresaId, ids), isNotNull(membros.userId), isNotNull(membros.aceitoEm))),
    db
      .select()
      .from(ciclosMensais)
      .where(
        and(
          inArray(ciclosMensais.empresaId, ids),
          or(eq(ciclosMensais.competencia, competencia), eq(ciclosMensais.status, "das_enviado")),
        ),
      ),
  ]);
  const guiasDe = Map.groupBy(await listarGuias(ciclos.map((c) => c.id), { comRascunhos: false }), (g) => g.cicloId);
  const atuais = ciclos.filter((c) => c.competencia === competencia).map((c) => c.id);
  // Tentativas recentes (para reenviar as que falharam) e o pedido da competência atual em qualquer dia.
  const tentativas = await db
    .select({ empresaId: notificacoes.empresaId, cicloId: notificacoes.cicloId, tipo: notificacoes.tipo, para: notificacoes.para, dataRef: notificacoes.dataRef, status: notificacoes.status })
    .from(notificacoes)
    .where(
      and(
        inArray(notificacoes.empresaId, ids),
        inArray(notificacoes.tipo, [...TIPOS_AVISO]),
        or(gte(notificacoes.dataRef, somarDias(hoje, -(DIAS_RETENTATIVA + 1))), and(eq(notificacoes.tipo, "pedido_extrato"), inArray(notificacoes.cicloId, atuais))),
      ),
    );
  // Já entregues: os de hoje e o pedido da competência atual em qualquer dia (por destinatário).
  const chave = (cicloId: string | null, tipo: string, para: string, dataRef: string) => `${cicloId}|${tipo}|${para}|${tipo === "pedido_extrato" ? "" : dataRef}`;
  const enviados = new Set(
    tentativas
      .filter((n) => n.status === "enviado" && (n.dataRef === hoje || (n.tipo === "pedido_extrato" && atuais.includes(n.cicloId!))))
      .map((n) => chave(n.cicloId, n.tipo, n.para, n.dataRef)),
  );

  const resumo: Resumo[] = [];
  for (const e of lista) {
    const r: Resumo = { id: e.id, nome: e.razaoSocial, avisos: [] };
    resumo.push(r);
    try {
      const para = clientes.filter((c) => c.empresaId === e.id).map((c) => c.email);
      const cs = ciclos.filter((c) => c.empresaId === e.id).map((c) => ({ ...c, guias: guiasDe.get(c.id) ?? [] }));
      const avisos = avisosDoDia({ hoje, config: { ...e, avisosAtivos: simular || e.avisosAtivos }, ciclos: cs, membrosAtivos: para.length });
      // Os de hoje vão para todos; as falhas dos últimos dias, só para quem falhou (e ainda é cliente ativo).
      const lista: { a: Aviso; para: string[] }[] = avisos.map((a) => ({ a, para }));
      if (e.avisosAtivos) {
        const falhas = retentativas({ hoje, tentativas: tentativas.filter((t) => t.empresaId === e.id), ciclos: cs });
        for (const f of falhas) {
          if (!para.includes(f.para) || avisos.some((a) => a.tipo === f.tipo && a.competencia === f.competencia)) continue;
          const item = lista.find((l) => l.a.tipo === f.tipo && l.a.competencia === f.competencia);
          if (item) item.para.push(f.para);
          else lista.push({ a: { tipo: f.tipo, competencia: f.competencia, dataRef: hoje }, para: [f.para] });
        }
      }
      for (const { a, para } of lista) {
        let ciclo = cs.find((c) => c.competencia === a.competencia);
        if (!ciclo && !simular) ciclo = { ...(await garantirCiclo(e.id, a.competencia)), guias: [] }; // só o pedido cria ciclo
        const email = montarEmail(a, ciclo, e.razaoSocial, `${site}/portal/${e.id}`, hoje);
        let algumEnviado = false;
        for (const p of para) {
          const linha = { tipo: a.tipo, competencia: a.competencia, para: p, assunto: email.assunto };
          if (ciclo && enviados.has(chave(ciclo.id, a.tipo, p, a.dataRef))) {
            r.avisos.push({ ...linha, status: "ja_enviado" });
            continue;
          }
          const status = simular ? "simulado" : await notificar({ empresaId: e.id, cicloId: ciclo!.id, tipo: a.tipo }, p, email);
          algumEnviado ||= status === "enviado";
          r.avisos.push({ ...linha, status });
        }
        if (algumEnviado && a.tipo === "pedido_extrato") {
          await db
            .update(ciclosMensais)
            .set({ extratoSolicitadoEm: new Date() })
            .where(and(eq(ciclosMensais.id, ciclo!.id), isNull(ciclosMensais.extratoSolicitadoEm)));
        }
      }
    } catch (err) {
      console.error(`[avisos] empresa ${e.id}:`, err);
      r.erro = err instanceof Error ? err.message : String(err);
    }
  }

  const todos = resumo.flatMap((r) => r.avisos);
  const conta = (s: string) => todos.filter((a) => a.status === s).length;
  const erros = conta("erro") + resumo.filter((r) => r.erro).length;
  return {
    // e-mail que não saiu também conta como falha (a Vercel mostra o cron em vermelho; amanhã ele tenta de novo)
    ok: erros === 0,
    hoje,
    simular,
    totais: {
      empresas: resumo.length,
      enviados: conta("enviado"),
      erros,
      naoConfigurado: conta("nao_configurado"),
      jaEnviados: conta("ja_enviado"),
      simulados: conta("simulado"),
    },
    empresas: resumo,
  };
}

const params = (request: Request) => {
  const url = new URL(request.url);
  const empresa = url.searchParams.get("empresa");
  return {
    empresaId: empresa,
    valido: !empresa || z.uuid().safeParse(empresa).success,
    simular: url.searchParams.get("simular") === "1",
    site: process.env.NEXT_PUBLIC_SITE_URL || url.origin,
  };
};

export async function GET(request: Request) {
  const p = params(request);
  return executarCron(request, "/api/cron/avisos", async () => (p.valido ? rodar(p) : { ok: false, erro: "Empresa inválida." }));
}

/** Simulação pelo botão em Configurações (contador logado). Com o segredo do cron, aceita os mesmos parâmetros do GET. */
export async function POST(request: Request) {
  const p = params(request);
  if (!cronAutorizado(request)) {
    await requireUser();
    if (!p.empresaId) return Response.json({ ok: false, erro: "Informe a empresa." }, { status: 400 });
    p.simular = true;
  }
  if (!p.valido) return Response.json({ ok: false, erro: "Empresa inválida." }, { status: 400 });
  return Response.json(await rodar(p));
}
