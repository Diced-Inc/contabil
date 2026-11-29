import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Carregando, PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { listarMesesFechados } from "../../conciliacao/queries";
import { getEmpresa } from "../../empresa";
import { listarContasAnaliticas } from "../../lancamentos/queries";
import { ImportarNotas } from "./importar-notas";

// a sugestão de conta (IA em lotes) e a leitura dos XMLs do portal rodam como actions desta página
export const maxDuration = 300;

const DESCRICAO = "XML de NF-e (modelo 55) e de NFS-e (padrão nacional ou municipal ABRASF), vários de uma vez ou em .zip. A conta de cada nota vem sugerida; revise antes de registrar.";

async function Importar({ params, searchParams }: PageProps<"/e/[id]/titulos/importar">) {
  await connection();
  const { id } = await params;
  const sp = await searchParams;
  const empresa = await getEmpresa(id);
  const [contas, fechados] = await Promise.all([listarContasAnaliticas(id), listarMesesFechados(id)]);
  // Documentos recebidos → Importar notas: os XMLs do portal são lidos por action na tela (uma vez)
  const documentos = typeof sp.documentos === "string" ? sp.documentos : null;
  const competencia = typeof sp.competencia === "string" ? sp.competencia : null;
  return (
    <>
      <PageHeader title="Importar notas fiscais" description={DESCRICAO}
        actions={<Link href={`/e/${id}/titulos`} className={buttonVariants({ variant: "ghost" })}><ArrowLeft />Títulos</Link>} />
      <ImportarNotas key={`${documentos}|${competencia}`} empresaId={id} cnpj={empresa.cnpj} contas={contas} fechados={fechados}
        portal={documentos || competencia ? { documentos, competencia } : null} />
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
