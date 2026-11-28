import Link from "next/link";
import { Download, ExternalLink, History } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import type { RelatorioAnterior } from "@/db/schema";
import { fmtTamanho } from "@/lib/ciclo";
import { TIPOS_ANTERIOR } from "@/lib/relatorios-anteriores";

/** Contador anterior "Nome · CRC x", ou null. */
export const quemEscriturou = (d: Pick<RelatorioAnterior, "contadorAnterior" | "crc">) =>
  [d.contadorAnterior, d.crc && `CRC ${d.crc}`].filter(Boolean).join(" · ") || null;

/** Relatórios do contador anterior no lugar do relatório vazio do sistema (Balanço, DRE, Balancete, Diário, Razão). */
export function ListaAnteriores({ empresaId, docs }: { empresaId: string; docs: RelatorioAnterior[] }) {
  const base = `/e/${empresaId}/relatorios/anteriores`;
  return (
    <section className="grid gap-4">
      <div className="flex items-start gap-3 rounded-lg border border-violet/20 bg-violet-soft px-4 py-3 text-sm print:border-black print:bg-transparent">
        <History className="mt-0.5 size-4 shrink-0 text-violet print:text-black" />
        <div>
          <p className="font-medium">Escriturado por outro contador</p>
          <p className="text-muted-foreground print:text-black">
            Este período não tem lançamentos no sistema. Os relatórios abaixo foram enviados pelo contador anterior.
          </p>
        </div>
      </div>
      <ul className="divide-y rounded-lg border">
        {docs.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {TIPOS_ANTERIOR[d.tipo]} {d.exercicio}
                <span className="ml-2 font-normal text-muted-foreground">{d.nome} · {fmtTamanho(d.tamanho)}</span>
              </p>
              {(quemEscriturou(d) || d.observacao) && (
                <p className="text-xs text-muted-foreground">{[quemEscriturou(d), d.observacao].filter(Boolean).join(" — ")}</p>
              )}
            </div>
            <div className="no-print flex gap-1.5">
              <a href={`${base}/${d.id}`} target="_blank" rel="noopener" className={buttonVariants({ variant: "outline", size: "sm" })}>
                <ExternalLink />
                Abrir
              </a>
              <a href={`${base}/${d.id}?baixar=1`} className={buttonVariants({ variant: "ghost", size: "sm" })} aria-label={`Baixar ${d.nome}`}>
                <Download />
              </a>
            </div>
          </li>
        ))}
      </ul>
      <p className="no-print text-xs text-muted-foreground">
        Envie ou remova arquivos em <Link href={base} className="text-primary hover:underline">Relatórios anteriores</Link>.
      </p>
    </section>
  );
}
