"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, ExternalLink, FileUp, ListRestart, Trash2, Upload } from "lucide-react";
import { descartarAnterior, prepararAnterior, registrarAnterior, removerAnterior } from "@/actions/anteriores";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import type { RelatorioAnterior } from "@/db/schema";
import { fmtTamanho } from "@/lib/ciclo";
import { diaEmSP, fmtData } from "@/lib/format";
import { MAX_ANTERIOR, mimeAnterior, TIPOS_ANTERIOR, viraSaldos, type TipoAnterior } from "@/lib/relatorios-anteriores";
import { createClient } from "@/supabase/client";
import { quemEscriturou } from "./lista";
import { useAcao } from "@/components/use-acao";

type Doc = Omit<RelatorioAnterior, "createdAt"> & { createdAt: string };
const selectCls =
  "h-9 w-full cursor-pointer rounded-md border border-input bg-card px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function AnterioresTela({ empresaId, docs, padrao }: {
  empresaId: string; docs: Doc[]; padrao: { exercicio: number; contadorAnterior: string; crc: string };
}) {
  const router = useRouter();
  const [pendente, iniciar] = useAcao();
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [exercicio, setExercicio] = useState(String(padrao.exercicio));
  const [tipo, setTipo] = useState<TipoAnterior>("balanco");
  const [contadorAnterior, setContador] = useState(padrao.contadorAnterior);
  const [crc, setCrc] = useState(padrao.crc);
  const [observacao, setObservacao] = useState("");
  const [erro, setErro] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const base = `/e/${empresaId}/relatorios/anteriores`;

  const escolher = (f: File | undefined) => {
    setErro(undefined);
    if (!f) return setArquivo(null);
    if (!mimeAnterior(f.name)) return setErro(`${f.name}: use PDF, XLSX, XLS, CSV, PNG ou JPG.`);
    if (f.size > MAX_ANTERIOR) return setErro(`${f.name}: o limite é 20 MB.`);
    setArquivo(f);
    if (/balancete/i.test(f.name)) setTipo("balancete");
    else if (/dre|resultado/i.test(f.name)) setTipo("dre");
    else if (/di[aá]rio/i.test(f.name)) setTipo("diario");
    else if (/raz[aã]o/i.test(f.name)) setTipo("razao");
    const ano = /(?:^|\D)(20\d\d)(?:\D|$)/.exec(f.name)?.[1];
    if (ano) setExercicio(ano);
  };

  const enviar = () =>
    arquivo &&
    iniciar(async () => {
      setErro(undefined);
      const p = await prepararAnterior(empresaId, { nome: arquivo.name, tamanho: arquivo.size });
      if ("erro" in p) return setErro(p.erro);
      const up = await createClient().storage.from("documentos")
        .uploadToSignedUrl(p.path, p.token, new File([arquivo], arquivo.name, { type: p.mime }));
      if (up.error) return setErro(`Não foi possível enviar o arquivo: ${up.error.message}`);
      const r = await registrarAnterior(empresaId, { path: p.path, nome: arquivo.name, exercicio: Number(exercicio), tipo, contadorAnterior, crc, observacao });
      if ("erro" in r) {
        await descartarAnterior(empresaId, p.path);
        return setErro(r.erro);
      }
      toast.success(`${TIPOS_ANTERIOR[tipo]} ${exercicio} enviado.`);
      setArquivo(null);
      setObservacao("");
      if (input.current) input.current.value = "";
      router.refresh();
    });

  const remover = (d: Doc) =>
    confirm(`Remover ${d.nome} (${TIPOS_ANTERIOR[d.tipo]} ${d.exercicio})? O arquivo é apagado.`) &&
    iniciar(async () => {
      const r = await removerAnterior(empresaId, d.id);
      if ("erro" in r) return void toast.error(r.erro);
      toast.success("Relatório removido.");
      router.refresh();
    });

  const anos = [...new Set(docs.map((d) => d.exercicio))];
  return (
    <div className="grid gap-5">
      <section className="grid gap-4 rounded-xl border bg-card p-5 shadow-card">
        <h2 className="text-sm font-semibold">Enviar relatório</h2>
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="anterior-arquivo">Arquivo (PDF, XLSX, XLS, CSV ou imagem, até 20 MB)</Label>
            <Input id="anterior-arquivo" ref={input} type="file" accept=".pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg"
              onChange={(e) => escolher(e.target.files?.[0])} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="anterior-exercicio">Exercício</Label>
            <Input id="anterior-exercicio" type="number" min={1950} max={2100} value={exercicio} onChange={(e) => setExercicio(e.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="anterior-tipo">Tipo</Label>
            <select id="anterior-tipo" value={tipo} onChange={(e) => setTipo(e.target.value as TipoAnterior)} className={selectCls}>
              {Object.entries(TIPOS_ANTERIOR).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="anterior-contador">Contador anterior</Label>
            <Input id="anterior-contador" value={contadorAnterior} onChange={(e) => setContador(e.target.value)} placeholder="Nome ou escritório" />
          </div>
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="anterior-crc">CRC</Label>
            <Input id="anterior-crc" value={crc} onChange={(e) => setCrc(e.target.value)} placeholder="CE-000000/O" />
          </div>
          <div className="grid gap-2 sm:col-span-4">
            <Label htmlFor="anterior-obs">Observação</Label>
            <Textarea id="anterior-obs" rows={2} value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="Opcional" />
          </div>
        </div>
        {erro && <p className="text-sm text-danger">{erro}</p>}
        <div className="flex justify-end">
          <Button disabled={pendente || !arquivo || !/^\d{4}$/.test(exercicio)} onClick={enviar}>
            <Upload />
            {pendente ? "Enviando..." : "Enviar"}
          </Button>
        </div>
      </section>

      {docs.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          <FileUp className="mx-auto mb-2 size-5" />
          Nenhum relatório de outro contador ainda.
        </p>
      ) : (
        anos.map((ano) => (
          <section key={ano} className="overflow-hidden rounded-xl border bg-card shadow-card">
            <h2 className="border-b px-5 py-3 text-sm font-semibold">Exercício {ano}</h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-40">Tipo</TableHead>
                  <TableHead>Arquivo</TableHead>
                  <TableHead className="w-56">Contador anterior</TableHead>
                  <TableHead className="w-24">Enviado</TableHead>
                  <TableHead className="w-[19rem]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {docs.filter((d) => d.exercicio === ano).map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="py-2 font-medium">{TIPOS_ANTERIOR[d.tipo]}</TableCell>
                    <TableCell className="max-w-72 py-2 whitespace-normal">
                      <a href={`${base}/${d.id}`} target="_blank" rel="noopener" className="hover:underline">{d.nome}</a>
                      <span className="ml-2 text-xs text-muted-foreground">{fmtTamanho(d.tamanho)}</span>
                      {d.observacao && <p className="text-xs text-muted-foreground">{d.observacao}</p>}
                    </TableCell>
                    <TableCell className="py-2 whitespace-normal text-muted-foreground">
                      {quemEscriturou(d) ?? "—"}
                    </TableCell>
                    <TableCell className="py-2 text-muted-foreground">{fmtData(diaEmSP(d.createdAt))}</TableCell>
                    <TableCell className="py-1.5">
                      <div className="flex justify-end gap-1">
                        {viraSaldos(d.tipo) && (
                          <Link href={`/e/${empresaId}/lancamentos/saldos-iniciais?anterior=${d.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}
                            title="Lê os saldos deste relatório para a revisão dos saldos iniciais (nada é lançado sem confirmar)">
                            <ListRestart />
                            Usar como saldos iniciais
                          </Link>
                        )}
                        <a href={`${base}/${d.id}`} target="_blank" rel="noopener" aria-label={`Abrir ${d.nome}`} className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
                          <ExternalLink />
                        </a>
                        <a href={`${base}/${d.id}?baixar=1`} aria-label={`Baixar ${d.nome}`} className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
                          <Download />
                        </a>
                        <Button variant="ghost" size="icon-sm" aria-label={`Remover ${d.nome}`} disabled={pendente} onClick={() => remover(d)}>
                          <Trash2 />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        ))
      )}
    </div>
  );
}
