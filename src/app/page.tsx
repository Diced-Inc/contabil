import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { and, asc, count, eq, isNotNull, isNull } from "drizzle-orm";
import { Building2, ChevronRight, Gavel, Inbox, Mail, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Topo } from "@/components/topo";
import { NovaEmpresaDialog } from "@/components/empresa-form";
import { Carregando, EmptyState, PageHeader } from "@/components/page-header";
import { db } from "@/db";
import { membroTemSenha } from "@/db/acesso";
import { problemasDasRotinas } from "@/db/cron";
import { ciclosMensais, documentosRecebidos, empresas, guias, membros } from "@/db/schema";
import { competenciaAtual, nomeCompetencia, STATUS_CICLO, type StatusCiclo } from "@/lib/ciclo";
import { resumoGuias } from "@/lib/guias";
import { fmtCnpj, fmtData, hoje, PORTES, REGIMES } from "@/lib/format";
import { logoDaEmpresa, requireUser } from "@/supabase/server";
import { Avatar } from "@/components/avatar";

const REGIME_BADGE = { simples: "brand", mei: "success", presumido: "info", real: "violet" } as const;

function iniciais(nome: string) {
  const p = nome.split(/\s+/).filter((w) => w.length > 2);
  return ((p[0]?.[0] ?? nome[0] ?? "?") + (p[1]?.[0] ?? "")).toUpperCase();
}

/** portal: ninguém convidado, convite sem aceite ou cliente com acesso. guias: contagem por guia, de qualquer mês. */
type Painel = {
  status: StatusCiclo | null; novos: number; guias: { abertas: number; vencidas: number; proxima: string | null }; portal: "sem" | "convidado" | "ativo";
};

/**
 * Situação do ciclo por empresa na competência atual. Sem ciclo: "aguardando extrato" só se há cliente com acesso.
 * Guias: as enviadas e não pagas de meses ainda em aberto (das_enviado), contadas uma a uma.
 */
async function paineis(competencia: string, hj: string) {
  const [ciclos, abertas, novos, clientes] = await Promise.all([
    db.select({ empresaId: ciclosMensais.empresaId, status: ciclosMensais.status }).from(ciclosMensais).where(eq(ciclosMensais.competencia, competencia)),
    db
      .select({ empresaId: guias.empresaId, valor: guias.valor, vencimento: guias.vencimento, pagoEm: guias.pagoEm })
      .from(guias)
      .innerJoin(ciclosMensais, eq(ciclosMensais.id, guias.cicloId))
      .where(and(eq(ciclosMensais.status, "das_enviado"), isNotNull(guias.enviadoEm), isNull(guias.pagoEm)))
      .orderBy(asc(guias.vencimento)),
    db
      .select({ empresaId: documentosRecebidos.empresaId, n: count() })
      .from(documentosRecebidos)
      .where(isNull(documentosRecebidos.processadoEm))
      .groupBy(documentosRecebidos.empresaId),
    db.select({ empresaId: membros.empresaId, ativo: membroTemSenha }).from(membros),
  ]);
  const comCliente = new Set(clientes.filter((c) => c.ativo).map((c) => c.empresaId));
  const convidadas = new Set(clientes.map((c) => c.empresaId));
  const guiasDe = Map.groupBy(abertas, (g) => g.empresaId);
  return (empresaId: string): Painel => {
    const gs = guiasDe.get(empresaId) ?? [];
    const r = resumoGuias(gs, hj);
    return {
      status: ciclos.find((c) => c.empresaId === empresaId)?.status ?? (comCliente.has(empresaId) ? "aguardando_extrato" : null),
      novos: novos.find((n) => n.empresaId === empresaId)?.n ?? 0,
      guias: { abertas: r.abertas, vencidas: r.vencidas, proxima: gs.find((g) => g.vencimento >= hj)?.vencimento ?? null },
      portal: comCliente.has(empresaId) ? "ativo" : convidadas.has(empresaId) ? "convidado" : "sem",
    };
  };
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

function Resumo({ itens, competencia }: { itens: Painel[]; competencia: string }) {
  const contar = (f: (p: Painel) => boolean) => itens.filter(f).length;
  const somar = (f: (p: Painel) => number) => itens.reduce((s, p) => s + f(p), 0);
  const abertas = somar((p) => p.guias.abertas);
  const vencidas = somar((p) => p.guias.vencidas);
  const partes: [number, string, string][] = [
    [contar((p) => p.status === "aguardando_extrato"), "aguardando extrato", "bg-warning"],
    [contar((p) => p.novos > 0), "com documentos novos", "bg-info"],
    [abertas, abertas === 1 ? "guia em aberto" : "guias em aberto", "bg-primary"],
    [vencidas, vencidas === 1 ? "guia vencida" : "guias vencidas", "bg-danger"],
    [contar((p) => p.portal !== "ativo"), "sem portal ativo", "bg-muted-foreground"],
  ];
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm shadow-card">
      <span className="font-medium text-foreground">Extratos de {nomeCompetencia(competencia)}</span>
      {partes.map(([n, rotulo, cor]) => (
        <span key={rotulo} className={cn("flex items-center gap-2", n === 0 ? "text-muted-foreground" : "text-foreground")}>
          <span className={cn("size-2 rounded-full", n === 0 ? "bg-border" : cor)} />
          <b className="font-semibold tabular-nums">{n}</b> {rotulo}
        </span>
      ))}
    </div>
  );
}

const quandoSP = (d: Date) => d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Rotina automática (cron) que falhou ou parou de rodar: aparece aqui até a próxima execução dar certo. */
async function AlertaRotinas() {
  await connection();
  await requireUser();
  // o alerta nunca derruba a lista de empresas
  const problemas = await problemasDasRotinas().catch((e) => (console.error("[rotinas]", e), []));
  if (problemas.length === 0) return null;
  return (
    <Alert className="mb-6 border-warning/25 bg-warning-soft text-warning *:data-[slot=alert-description]:text-warning/90">
      <TriangleAlert />
      <AlertTitle>Rotina automática com problema</AlertTitle>
      <AlertDescription>
        <ul className="grid gap-1">
          {problemas.map((p) => (
            <li key={p.rota}>
              <b className="font-semibold">{p.nome}</b>{" "}
              {p.falhou ? `falhou em ${quandoSP(p.quando)}${p.erro ? ` (${p.erro.replace(/\.$/, "")})` : ""}.` : `não roda desde ${quandoSP(p.quando)}.`}
            </li>
          ))}
        </ul>
        <p className="mt-1">Avise o Marcelo. A próxima execução tenta de novo sozinha.</p>
      </AlertDescription>
    </Alert>
  );
}

async function ListaEmpresas() {
  await connection();
  await requireUser();
  const hj = hoje();
  const competencia = competenciaAtual(hj);
  const [lista, painelDe] = await Promise.all([db.select().from(empresas).orderBy(asc(empresas.razaoSocial)), paineis(competencia, hj)]);
  const logos = await Promise.all(lista.map(logoDaEmpresa));
  const itens = lista.map((e) => painelDe(e.id));
  if (lista.length === 0) {
    return (
      <EmptyState
        icon={Building2}
        title="Nenhuma empresa cadastrada"
        hint="Cadastre a primeira empresa para importar extratos e começar a conciliar."
        action={<NovaEmpresaDialog />}
      />
    );
  }
  return (
    <>
      <Resumo itens={itens} competencia={competencia} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {lista.map((e, i) => (
          <Link
            key={e.id}
            href={`/e/${e.id}`}
            className="group flex items-center gap-4 rounded-xl border bg-card p-5 shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {logos[i] ? (
              <Avatar url={logos[i]} texto="" className="size-12 rounded-lg" />
            ) : (
              <span className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-accent text-base font-semibold text-accent-foreground">
                {iniciais(e.razaoSocial)}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 font-semibold leading-snug text-foreground">{e.razaoSocial}</span>
              <span className="mt-0.5 block text-sm text-muted-foreground tabular-nums">CNPJ {fmtCnpj(e.cnpj)}</span>
              <span className="mt-2 flex flex-wrap gap-1.5">
                <Badge variant={REGIME_BADGE[e.regimeTributario]}>{REGIMES[e.regimeTributario]}</Badge>
                {e.porte && <Badge variant="muted">{PORTES[e.porte]}</Badge>}
              </span>
              <span className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t pt-3 text-xs">
                {itens[i].portal === "sem" && <span className="text-muted-foreground">Portal do cliente não configurado</span>}
                {itens[i].portal === "convidado" && <span className="text-muted-foreground">Convite do portal aguardando aceite</span>}
                {itens[i].status && <Badge variant={STATUS_CICLO[itens[i].status].badge}>{STATUS_CICLO[itens[i].status].rotulo}</Badge>}
                {itens[i].novos > 0 && (
                  <span className="flex items-center gap-1 font-medium text-info">
                    <Inbox className="size-3.5" />
                    {itens[i].novos} {itens[i].novos === 1 ? "documento novo" : "documentos novos"}
                  </span>
                )}
                {itens[i].guias.vencidas > 0 && (
                  <span className="font-semibold text-danger">{plural(itens[i].guias.vencidas, "guia vencida", "guias vencidas")}</span>
                )}
                {itens[i].guias.abertas > 0 && (
                  <span className="text-warning">
                    {plural(itens[i].guias.abertas, "guia em aberto", "guias em aberto")}
                    {itens[i].guias.proxima && <>, a próxima vence {fmtData(itens[i].guias.proxima!).slice(0, 5)}</>}
                  </span>
                )}
              </span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
          </Link>
        ))}
      </div>
    </>
  );
}

export default function Home() {
  return (
    <div className="flex min-h-svh flex-1 flex-col">
      <Topo>
        <Link href="/licitacoes" title="Licitações abertas" className={buttonVariants({ variant: "outline", size: "sm" })}>
          <Gavel />
          <span className="hidden md:inline">Licitações</span>
        </Link>
        <Link href="/configuracoes-gerais/emails" title="E-mails do escritório" className={buttonVariants({ variant: "outline", size: "sm" })}>
          <Mail />
          <span className="hidden md:inline">E-mails do escritório</span>
        </Link>
      </Topo>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <PageHeader
          title="Empresas"
          description="Escolha a empresa para trabalhar. Cada uma tem seu plano de contas, bancos e lançamentos."
          actions={<NovaEmpresaDialog />}
        />
        <Suspense>
          <AlertaRotinas />
        </Suspense>
        <Suspense fallback={<Carregando />}>
          <ListaEmpresas />
        </Suspense>
      </main>
    </div>
  );
}
