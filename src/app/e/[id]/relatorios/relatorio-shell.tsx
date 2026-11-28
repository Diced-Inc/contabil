import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { logoDaEmpresa } from "@/supabase/server";
import { fmtCnpj, fmtCpf, fmtDataExtenso, fmtValor, PORTES, REGIMES } from "@/lib/format";
import { ContaDetalheProvider } from "./conta-detalhe";
import { ListaAnteriores } from "./anteriores/lista";
import { anterioresSemMovimento } from "./anteriores/queries";
import { Imprimir } from "./imprimir";

type Empresa = {
  id: string;
  razaoSocial: string;
  cnpj: string;
  regimeTributario: keyof typeof REGIMES;
  porte: keyof typeof PORTES | null;
  cidade: string | null;
  uf: string | null;
  responsavelNome: string | null;
  responsavelCpf: string | null;
  contadorNome: string | null;
  contadorCpf: string | null;
  contadorCrc: string | null;
  logoPath: string | null;
  capitalSubscrito: string | null;
  capitalIntegralizado: string | null;
};

const emitidoEm = () =>
  new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

const detalhe = "text-xs text-muted-foreground print:text-black";

function Assinatura({ nome, children }: { nome: string | null; children: ReactNode }) {
  return (
    <div className="w-[260px] max-w-full">
      <div className="border-t border-foreground print:border-black" />
      {nome ? (
        <>
          <p className="mt-1.5 text-sm font-medium uppercase">{nome}</p>
          <div className={detalhe}>{children}</div>
        </>
      ) : (
        <p className="mt-1.5 text-xs text-muted-foreground italic print:hidden">Cadastre em Configurações</p>
      )}
    </div>
  );
}

/** Local e data por extenso + linhas de assinatura do responsável legal e do contador. */
function Assinaturas({ empresa, data }: { empresa: Empresa; data: string }) {
  const { contadorCrc: crc, uf } = empresa;
  // CRC completo ("CE-015797/O") já traz a UF; só o número ("015797") recebe a UF da empresa.
  const registro = crc && (/^[A-Z]{2}-/i.test(crc) || !uf ? `Reg. no CRC sob o No. ${crc}` : `Reg. no CRC - ${uf} sob o No. ${crc}`);
  return (
    <footer className="mt-12 break-inside-avoid px-8 pb-8 print:px-0 print:pb-0">
      <p className="text-sm">
        {empresa.cidade && `${empresa.cidade.toUpperCase()}, `}
        {fmtDataExtenso(data)}
      </p>
      <div className="mt-16 flex flex-wrap justify-between gap-x-12 gap-y-10">
        <Assinatura nome={empresa.responsavelNome}>
          {empresa.responsavelCpf && <p>CPF: {fmtCpf(empresa.responsavelCpf)}</p>}
        </Assinatura>
        <Assinatura nome={empresa.contadorNome}>
          {registro && <p>{registro}</p>}
          {empresa.contadorCpf && <p>CPF: {fmtCpf(empresa.contadorCpf)}</p>}
        </Assinatura>
      </div>
    </footer>
  );
}

/** Página de relatório: título + Imprimir, filtros, e a "folha" com cabeçalho de demonstração e assinaturas. Renderizar dentro do Suspense. */
export async function RelatorioShell({ titulo, empresa, periodoLabel, dataAssinatura, filtros, provisorio: provisorioDoSistema, periodo, children }: {
  titulo: string;
  /** Marca a folha como PROVISÓRIO (ex.: balanço de exercício ainda não apurado). */
  provisorio?: string;
  empresa: Empresa;
  periodoLabel: string;
  /** Fim do período, "YYYY-MM-DD": data do local/data acima das assinaturas. */
  dataAssinatura: string;
  filtros?: ReactNode;
  /** Período do relatório: sem lançamento nele e com relatórios do contador anterior, mostra esses no lugar. */
  periodo?: { de: string; ate: string };
  children: ReactNode;
}) {
  const [logoUrl, anteriores] = await Promise.all([
    logoDaEmpresa(empresa),
    periodo ? anterioresSemMovimento(empresa.id, periodo.de, periodo.ate) : [],
  ]);
  const deOutro = anteriores.length > 0;
  const provisorio = deOutro ? undefined : provisorioDoSistema;
  return (
    <div className="print:p-0">
      <PageHeader className="no-print" title={titulo} description={`${empresa.razaoSocial} · ${periodoLabel}`} actions={<Imprimir />} />
      {filtros && <div className="no-print mb-4 rounded-xl border bg-card p-3 shadow-card">{filtros}</div>}
      <article className="print-flat overflow-hidden rounded-xl border bg-card shadow-card">
        <header className="flex items-end justify-between gap-6 border-b-2 border-foreground/80 px-8 pt-7 pb-4 print:px-0 print:pt-0">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-[11px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
              {titulo}
              {provisorio && (
                <span title={provisorio} className="rounded border border-warning/40 bg-warning-soft px-1.5 py-0.5 text-warning print:border-black print:bg-transparent print:text-black">
                  Provisório
                </span>
              )}
            </p>
            {provisorio && <p className="mt-0.5 text-xs text-muted-foreground print:text-black">{provisorio}</p>}
            <div className="mt-1.5 flex items-center gap-2.5">
              {logoUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- URL assinada do Storage; precisa carregar também na impressão.
                <img src={logoUrl} alt="" className="size-8 shrink-0 rounded-md object-cover" />
              )}
              <p className="font-display text-lg font-semibold tracking-[-0.02em]">{empresa.razaoSocial}</p>
            </div>
            <p className="text-sm text-muted-foreground tabular-nums print:text-black">CNPJ {fmtCnpj(empresa.cnpj)}</p>
            <p className="text-xs text-muted-foreground print:text-black">
              Regime: {REGIMES[empresa.regimeTributario]}
              {empresa.porte && ` · Porte: ${PORTES[empresa.porte]}`}
            </p>
            {empresa.capitalSubscrito && (
              <p className="text-xs text-muted-foreground tabular-nums print:text-black">
                Capital social: R$ {fmtValor(empresa.capitalSubscrito)}
                {empresa.capitalIntegralizado && Number(empresa.capitalIntegralizado) !== Number(empresa.capitalSubscrito) &&
                  ` (integralizado R$ ${fmtValor(empresa.capitalIntegralizado)})`}
              </p>
            )}
          </div>
          <dl className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
            <dt className="sr-only">Período</dt>
            <dd className="text-sm font-medium text-foreground">{periodoLabel}</dd>
            <dd className="mt-0.5">Por competência (mês)</dd>
            <dt className="sr-only">Emissão</dt>
            <dd className="mt-0.5">Emitido em {emitidoEm()}</dd>
          </dl>
        </header>
        {deOutro ? (
          <div className="px-8 pt-5 pb-8 print:px-0">
            <ListaAnteriores empresaId={empresa.id} docs={anteriores} />
          </div>
        ) : (
          <>
            <div className="px-4 pt-2 pb-6 print:px-0">
              <ContaDetalheProvider empresaId={empresa.id}>{children}</ContaDetalheProvider>
            </div>
            <Assinaturas empresa={empresa} data={dataAssinatura} />
          </>
        )}
      </article>
    </div>
  );
}
