"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen, ChevronDown, ChevronsUpDown, FileText, Gavel, Inbox, Landmark, LayoutDashboard, ListChecks,
  ListTree, Lock, LogOut, Mail, Menu, Receipt, Settings, ShieldCheck, Users, Wand2, type LucideIcon,
} from "lucide-react";
import { cn } from "cn";
import { sair } from "@/app/login/actions";
import { Avatar } from "@/components/avatar";
import { Logo, LogoWordmark } from "@/components/logo";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

const RELATORIOS = [
  ["balancete", "Balancete"],
  ["balanco", "Balanço patrimonial"],
  ["dre", "DRE"],
  ["diario", "Livro diário"],
  ["razao", "Razão"],
  ["anteriores", "Anteriores (outro contador)"],
] as const;

type Item = [string, string, LucideIcon];
const OPERACAO: Item[] = [
  ["", "Resumo", LayoutDashboard],
  ["/conciliacao", "Conciliação", ListChecks],
  ["/bancos", "Bancos", Landmark],
  ["/lancamentos", "Lançamentos", BookOpen],
  ["/titulos", "Títulos", Receipt],
  ["/fechamento", "Fechamento", Lock],
  ["/checagem", "Checagem", ShieldCheck],
];
/** O que o contador usa com o cliente: quem acessa e o que chegou. */
const PORTAL: Item[] = [
  ["/clientes", "Clientes", Users],
  ["/documentos", "Documentos recebidos", Inbox],
];
const CADASTROS: Item[] = [
  ["/plano-de-contas", "Plano de contas", ListTree],
  ["/regras", "Regras", Wand2],
  ["/configuracoes", "Configurações", Settings],
];

const item =
  "group relative flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";
const ativo =
  "bg-accent font-medium text-accent-foreground hover:bg-accent hover:text-accent-foreground before:absolute before:inset-y-2 before:-left-3 before:w-[3px] before:rounded-r-full before:bg-primary";
const secao = "px-2.5 pt-5 pb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground/80 uppercase";

export function AppSidebar({ empresaId, empresaNome, logoUrl, pendentes, documentosNovos, email, nome, avatarUrl }: {
  empresaId: string;
  empresaNome: string;
  logoUrl: string | null;
  pendentes: number;
  /** Documentos do cliente ainda não processados. */
  documentosNovos: number;
  email: string;
  nome: string;
  avatarUrl: string | null;
}) {
  const pathname = usePathname();
  const base = `/e/${empresaId}`;
  const isAtivo = (href: string) => (href === base ? pathname === base : pathname.startsWith(href));
  const emRelatorio = pathname.startsWith(`${base}/relatorios`);
  const [aberto, setAberto] = useState(emRelatorio);
  const [emRelatorioAntes, setEmRelatorioAntes] = useState(emRelatorio);
  if (emRelatorio !== emRelatorioAntes) {
    setEmRelatorioAntes(emRelatorio);
    if (emRelatorio) setAberto(true);
  }
  // Gaveta do celular: fecha sozinha quando a navegação muda de página.
  const [gaveta, setGaveta] = useState(false);
  const [rotaAntes, setRotaAntes] = useState(pathname);
  if (pathname !== rotaAntes) {
    setRotaAntes(pathname);
    setGaveta(false);
  }

  const link = ([path, label, Icon]: Item) => {
    const href = base + path;
    const on = isAtivo(href);
    return (
      <Link key={href} href={href} aria-current={on ? "page" : undefined} className={cn(item, on && ativo)}>
        <Icon className={cn("size-4 shrink-0 text-muted-foreground group-hover:text-foreground", on && "text-primary group-hover:text-primary")} />
        <span className="flex-1 truncate">{label}</span>
        {path === "/conciliacao" && pendentes > 0 && (
          <span className="rounded-full bg-warning-soft px-1.5 py-px text-[11px] font-semibold text-warning ring-1 ring-warning/25 ring-inset tabular-nums">
            {pendentes}
          </span>
        )}
        {path === "/documentos" && documentosNovos > 0 && (
          <span className="rounded-full bg-info-soft px-1.5 py-px text-[11px] font-semibold text-info ring-1 ring-info/25 ring-inset tabular-nums">
            {documentosNovos}
          </span>
        )}
      </Link>
    );
  };

  const painel = (
    <>
      <div className="px-4 pt-4 pb-3">
        <Link href="/" className="block px-1">
          <LogoWordmark />
        </Link>
        <Link
          href="/"
          title={`${empresaNome}. Trocar empresa`}
          className="mt-4 flex items-center gap-2.5 rounded-lg border bg-card px-2.5 py-2 shadow-xs transition-colors hover:bg-muted"
        >
          <Avatar url={logoUrl} texto={empresaNome} className="rounded-md" />
          <span className="min-w-0 flex-1 leading-tight">
            <span className="line-clamp-2 text-sm font-medium break-words text-foreground">{empresaNome}</span>
            <span className="block text-xs text-muted-foreground">Trocar empresa</span>
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-4">
        <p className={cn(secao, "pt-2")}>Operação</p>
        <div className="space-y-0.5">{OPERACAO.map(link)}</div>

        <p className={secao}>Portal do cliente</p>
        <div className="space-y-0.5">{PORTAL.map(link)}</div>

        <button
          type="button"
          onClick={() => setAberto((a) => !a)}
          aria-expanded={aberto}
          className={cn(secao, "flex w-full cursor-pointer items-center justify-between rounded-md hover:text-foreground")}
        >
          Relatórios
          <ChevronDown className={cn("size-3.5 transition-transform", !aberto && "-rotate-90")} />
        </button>
        {aberto && (
          <div className="space-y-0.5">
            {RELATORIOS.map(([slug, label]) => link([`/relatorios/${slug}`, label, FileText]))}
          </div>
        )}

        <p className={secao}>Cadastros</p>
        <div className="space-y-0.5">{CADASTROS.map(link)}</div>
      </nav>

      <div className="flex items-center gap-2.5 border-t px-4 py-3">
        <Avatar url={avatarUrl} texto={nome || email} />
        <span className="min-w-0 flex-1 leading-tight" title={nome ? `${nome} (${email})` : email}>
          {nome && <span className="block truncate text-sm font-medium text-foreground">{nome}</span>}
          <span className={cn("block truncate", nome ? "text-xs text-muted-foreground" : "text-sm text-foreground")}>{email}</span>
        </span>
        <Link
          href="/licitacoes"
          aria-label="Licitações"
          title="Licitações"
          className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Gavel className="size-4" />
        </Link>
        <Link
          href="/configuracoes-gerais/emails"
          aria-label="E-mails do escritório"
          title="E-mails do escritório"
          className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Mail className="size-4" />
        </Link>
        <form action={sair}>
          <button
            type="submit"
            aria-label="Sair"
            title="Sair"
            className="flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <LogOut className="size-4" />
          </button>
        </form>
      </div>
    </>
  );

  return (
    <>
      <aside className="sticky top-0 hidden h-svh w-56 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground lg:flex xl:w-64">
        {painel}
      </aside>
      {/* Celular e tablet: barra compacta no topo; o menu abre numa gaveta à esquerda. */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-sidebar px-3 lg:hidden print:hidden">
        <Sheet open={gaveta} onOpenChange={setGaveta}>
          <SheetTrigger
            aria-label="Abrir menu"
            className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted"
          >
            <Menu className="size-5" />
          </SheetTrigger>
          <SheetContent side="left" className="w-72 gap-0 bg-sidebar p-0 text-sidebar-foreground data-[side=left]:w-72">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            {painel}
          </SheetContent>
        </Sheet>
        <Link href="/" aria-label="DB Contador: empresas" className="shrink-0">
          <Logo size={28} />
        </Link>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{empresaNome}</span>
      </header>
    </>
  );
}
