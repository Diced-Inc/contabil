import { Suspense } from "react";
import { connection } from "next/server";
import { Carregando, PageHeader } from "@/components/page-header";
import { hoje } from "@/lib/format";
import { getEmpresa } from "../../empresa";
import { AnterioresTela } from "./anteriores-tela";
import { listarAnteriores } from "./queries";

async function Conteudo({ params }: PageProps<"/e/[id]/relatorios/anteriores">) {
  await connection();
  const { id } = await params;
  await getEmpresa(id);
  const docs = await listarAnteriores(id);
  // o último envio sugere o contador anterior do próximo (normalmente é o mesmo)
  const ultimo = [...docs].sort((a, b) => +b.createdAt - +a.createdAt)[0];
  return (
    <AnterioresTela
      empresaId={id}
      docs={docs.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() }))}
      padrao={{ exercicio: Number(hoje().slice(0, 4)) - 1, contadorAnterior: ultimo?.contadorAnterior ?? "", crc: ultimo?.crc ?? "" }}
    />
  );
}

export default function AnterioresPage(props: PageProps<"/e/[id]/relatorios/anteriores">) {
  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Relatórios anteriores"
        description="Exercícios escriturados por outro contador: guarde aqui os relatórios que ele enviou. Nos relatórios do sistema, um ano sem lançamentos mostra estes arquivos; Balanço ou Balancete do último ano viram os saldos iniciais."
      />
      <Suspense fallback={<Carregando />}>
        <Conteudo {...props} />
      </Suspense>
    </div>
  );
}
