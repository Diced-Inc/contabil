import { Suspense } from "react";
import { connection } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { planoContas, relatoriosAnteriores } from "@/db/schema";
import { Carregando, PageHeader } from "@/components/page-header";
import { cents, hoje } from "@/lib/format";
import { aberturaAtiva, extratosParaAbertura, primeiroMovimento } from "@/lib/abertura-registro";
import { mesesFechados } from "@/lib/lancamentos";
import { compararCodigo } from "@/lib/relatorios/hierarquia";
import { getEmpresa } from "../../empresa";
import { SaldosIniciais } from "./saldos-iniciais";

// "Ler relatório anterior" chama a IA (PDF/imagem) numa server action desta página
export const maxDuration = 300;

/** Véspera de "YYYY-MM-DD". */
const vespera = (d: string) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) - 1)).toISOString().slice(0, 10);

async function Conteudo({ params, searchParams }: PageProps<"/e/[id]/lancamentos/saldos-iniciais">) {
  await connection();
  const { id } = await params;
  const { anterior } = await searchParams;
  await getEmpresa(id);
  const [contas, atual, primeiro, extratos, fechados, anteriores] = await Promise.all([
    db.select({ id: planoContas.id, codigo: planoContas.codigo, nome: planoContas.nome, natureza: planoContas.natureza, tipo: planoContas.tipo, ativa: planoContas.ativa })
      .from(planoContas).where(eq(planoContas.empresaId, id)),
    aberturaAtiva(db, id),
    primeiroMovimento(db, id),
    extratosParaAbertura(id),
    mesesFechados(db, id),
    db.select({ id: relatoriosAnteriores.id, nome: relatoriosAnteriores.nome, tipo: relatoriosAnteriores.tipo, exercicio: relatoriosAnteriores.exercicio })
      .from(relatoriosAnteriores)
      .where(and(eq(relatoriosAnteriores.empresaId, id), inArray(relatoriosAnteriores.tipo, ["balanco", "balancete"])))
      .orderBy(desc(relatoriosAnteriores.exercicio), desc(relatoriosAnteriores.createdAt)),
  ]);
  const saldos: Record<string, number> = {};
  for (const p of atual?.partidas ?? []) saldos[p.contaId] = (saldos[p.contaId] ?? 0) + cents(p.debito) - cents(p.credito);
  const data = atual?.data ?? (primeiro ? vespera(primeiro) : hoje());
  return (
    <SaldosIniciais
      empresaId={id}
      contas={contas.filter((c) => c.ativa).sort((a, b) => compararCodigo(a.codigo, b.codigo))}
      atual={atual ? { numero: atual.numero, data: atual.data, id: atual.id } : null}
      inicial={{ data, saldos }}
      primeiroMovimento={primeiro}
      extratos={extratos}
      fechados={[...fechados]}
      anteriores={anteriores}
      anteriorInicial={anteriores.find((a) => a.id === anterior)?.id ?? null}
    />
  );
}

export default function SaldosIniciaisPage(props: PageProps<"/e/[id]/lancamentos/saldos-iniciais">) {
  return (
    <div>
      <PageHeader
        title="Saldos iniciais"
        description="Balancete do último dia antes do início da escrituração: um lançamento de abertura com os saldos do Ativo, Passivo e PL."
      />
      <Suspense fallback={<Carregando />}>
        <Conteudo {...props} />
      </Suspense>
    </div>
  );
}
