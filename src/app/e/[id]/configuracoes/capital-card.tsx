import { Suspense } from "react";
import { connection } from "next/server";
import { eq } from "drizzle-orm";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { db } from "@/db";
import { planoContas } from "@/db/schema";
import { patrimonial } from "@/lib/abertura";
import { ehContaCapital } from "@/lib/capital";
import { contrapartidaSugerida, situacaoCapital } from "@/lib/capital-registro";
import { cents } from "@/lib/format";
import { mesesFechados } from "@/lib/lancamentos";
import { compararCodigo } from "@/lib/relatorios/hierarquia";
import { getEmpresa } from "../empresa";
import { CapitalAcerto } from "./capital-acerto";

async function Conteudo({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  await getEmpresa(id);
  const [s, contas, fechados] = await Promise.all([
    situacaoCapital(db, id),
    db.select({ id: planoContas.id, codigo: planoContas.codigo, nome: planoContas.nome, tipo: planoContas.tipo, ativa: planoContas.ativa, papel: planoContas.papel })
      .from(planoContas).where(eq(planoContas.empresaId, id)),
    mesesFechados(db, id),
  ]);
  const sugerida = s.caminho ? await contrapartidaSugerida(db, id, s.caminho) : null;
  const analiticas = contas.filter((c) => c.tipo === "analitica").sort((a, b) => compararCodigo(a.codigo, b.codigo));
  const opcoes = analiticas.filter((c) => c.ativa && !ehContaCapital(c) && (s.caminho !== "abertura" || patrimonial(c.codigo)));
  return (
    <CapitalAcerto
      empresaId={id}
      informado={s.informado}
      saldo={s.saldo}
      contasCapital={{ subscritoId: s.subscrito?.id ?? null, integralizarId: s.integralizar?.id ?? null }}
      caminho={s.caminho}
      abertura={s.abertura ? {
        id: s.abertura.id, numero: s.abertura.numero, data: s.abertura.data,
        saldos: s.abertura.partidas.map((p) => ({ contaId: p.contaId, saldo: cents(p.debito) - cents(p.credito) })),
      } : null}
      contas={analiticas.map(({ id, codigo, nome, papel }) => ({ id, codigo, nome, papel }))}
      opcoes={opcoes.map(({ id, codigo, nome, papel }) => ({ id, codigo, nome, papel }))}
      sugerida={opcoes.some((c) => c.id === sugerida) ? sugerida : null}
      fechados={[...fechados]}
    />
  );
}

export function CapitalCard({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Card id="capital" className="mt-6 scroll-mt-6">
      <CardHeader className="border-b">
        <CardTitle>Capital social no PL</CardTitle>
        <CardDescription>Confere o capital informado nos dados da empresa com o escriturado em Capital Social (2.3.1) e lança a diferença.</CardDescription>
      </CardHeader>
      <CardContent>
        <Suspense fallback={<div className="h-24 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Carregando" />}>
          <Conteudo params={params} />
        </Suspense>
      </CardContent>
    </Card>
  );
}
