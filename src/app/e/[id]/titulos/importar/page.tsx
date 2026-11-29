import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { and, eq, isNull, sql } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";
import { db } from "@/db";
import { bucketDocumentos } from "@/db/ciclos";
import { ciclosMensais, documentosRecebidos } from "@/db/schema";
import { Carregando, PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { lerArquivosDeNotas, type ArquivoNota, type Ignorado } from "@/lib/notas/arquivos";
import { contrapartidasLembradas } from "@/lib/notas/registro";
import { listarMesesFechados } from "../../conciliacao/queries";
import { getEmpresa } from "../../empresa";
import { listarContasAnaliticas } from "../../lancamentos/queries";
import { ImportarNotas } from "./importar-notas";

// a sugestão de conta (IA em lotes) roda como action desta página
export const maxDuration = 300;

const DESCRICAO = "XML de NF-e (modelo 55) e de NFS-e (padrão nacional ou municipal ABRASF), vários de uma vez ou em .zip. A conta de cada nota vem sugerida; revise antes de registrar.";
const MAX_DOCS = 200;
const XML_OU_ZIP = sql`lower(${documentosRecebidos.nomeArquivo}) ~ '\\.(xml|zip)$'`;

/**
 * XMLs que o cliente enviou pelo portal: `documentos` = um id ou "novos" (todos ainda não processados); `competencia` =
 * os do mês. Lidos do Storage aqui no servidor, com o mesmo leitor da tela.
 */
async function notasDosDocumentos(empresaId: string, sp: Record<string, string | string[] | undefined>) {
  const docParam = typeof sp.documentos === "string" ? sp.documentos : null;
  const comp = typeof sp.competencia === "string" && /^\d{4}-\d{2}-01$/.test(sp.competencia) ? sp.competencia : null;
  if (!docParam && !comp) return null;
  const filtro = docParam === "novos" ? isNull(documentosRecebidos.processadoEm)
    : docParam && z.uuid().safeParse(docParam).success ? eq(documentosRecebidos.id, docParam)
    : comp ? eq(ciclosMensais.competencia, comp) : null;
  if (!filtro) return null;
  const docs = await db.select({ id: documentosRecebidos.id, nome: documentosRecebidos.nomeArquivo, path: documentosRecebidos.path })
    .from(documentosRecebidos)
    .innerJoin(ciclosMensais, eq(ciclosMensais.id, documentosRecebidos.cicloId))
    .where(and(eq(documentosRecebidos.empresaId, empresaId), XML_OU_ZIP, filtro))
    .orderBy(documentosRecebidos.createdAt)
    .limit(MAX_DOCS);
  const bucket = await bucketDocumentos();
  const arquivos: ArquivoNota[] = [];
  const falhas: Ignorado[] = [];
  for (const d of docs) {
    const { data, error } = await bucket.download(d.path);
    if (error || !data) falhas.push({ arquivo: d.nome, motivo: "Não foi possível abrir o arquivo enviado" });
    else arquivos.push({ nome: d.nome, bytes: new Uint8Array(await data.arrayBuffer()), documentoId: d.id });
  }
  const { lidas, ignorados } = await lerArquivosDeNotas(arquivos);
  return { lidas, ignorados: [...falhas, ...ignorados], documentos: docs.length };
}

async function Importar({ params, searchParams }: PageProps<"/e/[id]/titulos/importar">) {
  await connection();
  const { id } = await params;
  const empresa = await getEmpresa(id);
  const [contas, fechados, lembradas, iniciais] = await Promise.all([
    listarContasAnaliticas(id), listarMesesFechados(id), contrapartidasLembradas(db, id), notasDosDocumentos(id, await searchParams),
  ]);
  return (
    <>
      <PageHeader title="Importar notas fiscais" description={DESCRICAO}
        actions={<Link href={`/e/${id}/titulos`} className={buttonVariants({ variant: "ghost" })}><ArrowLeft />Títulos</Link>} />
      <ImportarNotas empresaId={id} cnpj={empresa.cnpj} contas={contas} fechados={fechados} lembradas={lembradas} iniciais={iniciais} />
    </>
  );
}

export default function ImportarPage(props: PageProps<"/e/[id]/titulos/importar">) {
  return (
    <Suspense fallback={<><PageHeader title="Importar notas fiscais" description={DESCRICAO} /><Carregando /></>}>
      <Importar {...props} />
    </Suspense>
  );
}
