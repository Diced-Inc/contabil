import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { CheckCircle2, FileCode, FileText, FileUp, Inbox, Landmark, MailOpen, MessageSquareText, Upload } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Carregando, EmptyState, PageHeader, TablePanel } from "@/components/page-header";
import { Baixar } from "@/components/baixar";
import { db } from "@/db";
import { ciclosMensais, contasBancarias, documentosRecebidos, membros } from "@/db/schema";
import { extensao, fmtTamanho, STATUS_CICLO, tituloCompetencia } from "@/lib/ciclo";
import { getEmpresa } from "../empresa";
import { DocumentoAcoes } from "./documento-acoes";

// "Importar" roda as mesmas actions de Bancos, inclusive a extração de PDF por IA.
export const maxDuration = 300;

const TZ = "America/Sao_Paulo";
const DESCRICAO = "Extratos, notas fiscais e arquivos que o cliente enviou pelo portal. Importar lança o extrato, como em Bancos; Importar notas leva os XMLs para os títulos.";
const TITULO = "Documentos recebidos";

/** Como os arquivos chegam aqui, para o estado vazio. */
const PASSOS = [
  { icone: MailOpen, texto: "Todo mês o cliente recebe o pedido por e-mail." },
  { icone: FileUp, texto: "Ele envia os extratos (OFX, CSV ou PDF) e as notas fiscais (XML ou .zip) pelo portal." },
  { icone: Upload, texto: "Os arquivos chegam aqui e você clica em Importar." },
];
/** XML de nota ou .zip de XMLs: vai para Títulos > Importar notas. */
const ehNota = (nome: string) => ["xml", "zip"].includes(extensao(nome));
const quando = (d: Date) =>
  d.toLocaleString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

async function Documentos({ params }: PageProps<"/e/[id]/documentos">) {
  await connection();
  const { id } = await params;
  await getEmpresa(id);
  const [docs, contas, [{ clientes }]] = await Promise.all([
    db
      .select({
        id: documentosRecebidos.id,
        nome: documentosRecebidos.nomeArquivo,
        tamanho: documentosRecebidos.tamanho,
        observacao: documentosRecebidos.observacao,
        createdAt: documentosRecebidos.createdAt,
        processadoEm: documentosRecebidos.processadoEm,
        importacaoId: documentosRecebidos.importacaoId,
        contaId: documentosRecebidos.contaBancariaId,
        conta: contasBancarias.nome,
        competencia: ciclosMensais.competencia,
        statusCiclo: ciclosMensais.status,
        enviadoPor: sql<string | null>`(select coalesce(u.raw_user_meta_data->>'display_name', u.email) from auth.users u where u.id = ${documentosRecebidos.enviadoPor})`,
      })
      .from(documentosRecebidos)
      .innerJoin(ciclosMensais, eq(ciclosMensais.id, documentosRecebidos.cicloId))
      .leftJoin(contasBancarias, eq(contasBancarias.id, documentosRecebidos.contaBancariaId))
      .where(eq(documentosRecebidos.empresaId, id))
      .orderBy(desc(ciclosMensais.competencia), desc(documentosRecebidos.createdAt)),
    db
      .select({ id: contasBancarias.id, nome: contasBancarias.nome, numero: contasBancarias.numero })
      .from(contasBancarias)
      .where(and(eq(contasBancarias.empresaId, id), eq(contasBancarias.ativa, true))),
    db.select({ clientes: count() }).from(membros).where(eq(membros.empresaId, id)),
  ]);

  const grupos = Map.groupBy(docs, (d) => d.competencia);
  const xmlsNovos = docs.filter((d) => ehNota(d.nome) && !d.processadoEm).length;
  const importar = `/e/${id}/titulos/importar`;

  return (
    <>
      <PageHeader title={TITULO} description={DESCRICAO} actions={
        <>
          {xmlsNovos > 0 && (
            <Link href={`${importar}?documentos=novos`} className={buttonVariants()}>
              <FileCode />
              Importar {xmlsNovos} {xmlsNovos === 1 ? "arquivo de notas novo" : "arquivos de notas novos"}
            </Link>
          )}
          <Link href={importar} className={buttonVariants({ variant: xmlsNovos ? "outline" : "default" })} title="Você mesmo envia os XMLs (vários ou um .zip): a conta de cada nota vem sugerida.">
            <FileUp />
            Importar notas fiscais (XML)
          </Link>
        </>
      } />
      {docs.length > 0 && contas.length === 0 && (
        <Alert className="mb-4">
          <Landmark />
          <AlertDescription>
            Para importar um extrato, cadastre antes a conta bancária da empresa.{" "}
            <Link href={`/e/${id}/bancos`} className="font-medium text-primary underline-offset-4 hover:underline">
              Ir para Bancos
            </Link>
          </AlertDescription>
        </Alert>
      )}
      {docs.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title="Nenhum arquivo recebido ainda"
          hint={
            <>
              Esta é a caixa de entrada do portal do cliente.
              <ol className="mt-5 grid gap-3 text-left sm:-mx-6">
                {PASSOS.map(({ icone: Icone, texto }, i) => (
                  <li key={texto} className="flex items-start gap-3">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent text-primary">
                      <Icone className="size-3.5" />
                    </span>
                    <span className="pt-1 text-foreground/80">
                      <span className="sr-only">{i + 1}. </span>
                      {texto}
                    </span>
                  </li>
                ))}
              </ol>
            </>
          }
          action={
            clientes === 0 && (
              <Link href={`/e/${id}/clientes`} className={buttonVariants()}>
                Convidar o cliente para o portal
              </Link>
            )
          }
        />
      ) : (
        <div className="grid gap-6">
          {[...grupos].map(([competencia, lista]) => {
            const novos = lista.filter((d) => !d.processadoEm).length;
            const xmls = lista.filter((d) => ehNota(d.nome)).length;
            const st = STATUS_CICLO[lista[0].statusCiclo];
            return (
              <section key={competencia}>
                <div className="mb-2.5 flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold">{tituloCompetencia(competencia)}</h2>
                  <Badge variant={st.badge}>{st.rotulo}</Badge>
                  <span className="text-sm text-muted-foreground">
                    {lista.length} {lista.length === 1 ? "arquivo" : "arquivos"}
                    {novos > 0 && <> · {novos} {novos === 1 ? "novo" : "novos"}</>}
                  </span>
                  {xmls > 1 && (
                    <Link href={`${importar}?competencia=${competencia}`} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
                      Importar os {xmls} arquivos de notas deste mês
                    </Link>
                  )}
                </div>
                <TablePanel>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="pl-5">Arquivo</TableHead>
                        <TableHead>Banco</TableHead>
                        <TableHead>Enviado por</TableHead>
                        <TableHead>Enviado em</TableHead>
                        <TableHead>Situação</TableHead>
                        <TableHead className="w-0" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {lista.map((d) => (
                        <TableRow key={d.id}>
                          <TableCell className="max-w-80 pl-5 whitespace-normal">
                            <div className="flex items-start gap-3">
                              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                                <FileText className="size-4" />
                              </span>
                              <div className="min-w-0">
                                <div className="truncate font-medium text-foreground" title={d.nome}>{d.nome}</div>
                                <div className="text-xs text-muted-foreground uppercase">
                                  {extensao(d.nome)} · {fmtTamanho(d.tamanho)}
                                </div>
                                {d.observacao && (
                                  <p className="mt-1.5 flex gap-1.5 text-xs text-foreground/80">
                                    <MessageSquareText className="mt-px size-3.5 shrink-0 text-muted-foreground" />
                                    {d.observacao}
                                  </p>
                                )}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="text-muted-foreground">{d.conta ?? "Não informada"}</TableCell>
                          <TableCell className="text-muted-foreground">{d.enviadoPor ?? "-"}</TableCell>
                          <TableCell className="text-muted-foreground tabular-nums">{quando(d.createdAt)}</TableCell>
                          <TableCell>
                            {d.processadoEm ? (
                              <Badge variant="success" title={`Processado em ${quando(d.processadoEm)}`}>
                                <CheckCircle2 />
                                {d.importacaoId ? "Importado" : "Processado"}
                              </Badge>
                            ) : (
                              <Badge variant="info">Novo</Badge>
                            )}
                          </TableCell>
                          <TableCell className="pr-3">
                            <div className="flex justify-end gap-1.5">
                              {ehNota(d.nome) && (
                                <Link href={`${importar}?documentos=${d.id}`} title="Lê as notas deste arquivo e abre a revisão, com a conta de cada nota sugerida."
                                  className={buttonVariants({ size: "sm", variant: d.processadoEm ? "outline" : "default" })}>
                                  <FileCode />
                                  {d.processadoEm ? "Importar notas de novo" : "Importar notas"}
                                </Link>
                              )}
                              <DocumentoAcoes
                                empresaId={id}
                                documento={{ id: d.id, nome: d.nome, contaId: d.contaId, processado: !!d.processadoEm }}
                                contas={contas}
                              />
                              <Baixar empresaId={id} documentoId={d.id} size="icon-sm" variant="ghost" />
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TablePanel>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

export default function DocumentosPage(props: PageProps<"/e/[id]/documentos">) {
  return (
    <Suspense fallback={<><PageHeader title={TITULO} description={DESCRICAO} /><Carregando /></>}>
      <Documentos {...props} />
    </Suspense>
  );
}
