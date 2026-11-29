"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, CopyCheck, FileWarning, Save, Sparkles, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { marcarProcessados } from "@/actions/ciclo";
import { chavesJaRegistradas, lerNotasDoPortal, registrarNotas, sugerirContasNotas, type NotaInput, type NotaSugerirInput, type ResultadoNota } from "@/actions/titulos";
import { ContaSelect, type ContaOpcao } from "@/components/conta-select";
import { FilterField, TablePanel, Toolbar } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtCompetencia, fmtData, fmtValor, primeiroDiaDoMes } from "@/lib/format";
import {
  contraparteDaNota, dataDaNota, direcaoDaNota, marcarDuplicadas, parcelasDaNota, rotuloNota, type Direcao, type NotaLida, type ParcelaNota,
} from "@/lib/notas";
import { lerArquivosDeNotas, type Ignorado, type NotaDoArquivo } from "@/lib/notas/arquivos";
import { CONFIANCA_BAIXA, resumoItens, type SugestaoConta } from "@/lib/notas/sugestao";
import { contasDeContrapartida } from "@/lib/operacoes";
import { NOMES_RETENCAO } from "@/lib/tributos";
import type { LancPrevia } from "@/lib/operacoes";
import { selectCls } from "../../bancos/mapeamento-csv";
import { PreviaLancamentos } from "../../conciliacao/previa-lancamentos";
import { previaNota } from "../previa-nota";

type Linha = {
  id: string; arquivo: string; documentoId?: string; nota: NotaLida; direcao: Direcao | null; competencia: string; contaId: string | null;
  /** De onde veio a conta: sugestão (histórico/regra/IA), "manual" (o contador escolheu), null = sem sugestão, undefined = ainda calculando. */
  sugestao?: SugestaoConta | "manual" | null;
  /** Conta escolhida para "Outras retenções" (índice da retenção). */
  contasRet: Record<number, string | null>;
  marcada: boolean; duplicada: boolean; aberta: boolean; resultado?: { ok: boolean; texto: string };
};
type Fase = { rotulo: string; feitas: number; total: number } | null;
type FiltroOrigem = "todas" | "historico" | "regra" | "ia" | "baixa" | "sem" | "manual";

const POR_SUGESTAO = 45; // notas por chamada (a action roda 3 lotes de 15 da IA em paralelo)
const POR_REGISTRO = 50;
const POR_CHAVES = 500;
const fatias = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const pct = (x: number) => x.toFixed(2).replace(".", ",");

const chaveContraparte = (l: Linha) => (l.direcao ? `${l.direcao}|${contraparteDaNota(l.nota, l.direcao).documento || contraparteDaNota(l.nota, l.direcao).nome}` : "");
const baixa = (s: Linha["sugestao"]) => typeof s === "object" && s?.origem === "ia" && (s.confianca ?? 0) < CONFIANCA_BAIXA;

function OrigemBadge({ s }: { s: Linha["sugestao"] }) {
  if (s === undefined) return <Badge variant="muted">Sugerindo...</Badge>;
  if (s === "manual") return null;
  if (s === null) return <Badge variant="warning" title="Nem histórico, nem regra, nem IA: escolha a conta.">Sem sugestão</Badge>;
  if (s.origem === "historico") return <Badge variant="info" title="Mesma conta da última nota desta contraparte">Histórico</Badge>;
  if (s.origem === "regra") return <Badge variant="violet" title="Regra da empresa que casa com o nome/documento da contraparte">Regra</Badge>;
  return <Badge variant={baixa(s) ? "warning" : "muted"} title={s.motivo}>IA {pct(s.confianca ?? 0)}</Badge>;
}

const parte = (p: { documento: string; nome: string }) => ({ documento: p.documento.slice(0, 20), nome: p.nome.slice(0, 200) });
/** O que a sugestão usa (NF-e de atacado tem centenas de itens: vão os 20 primeiros, como no servidor). */
const paraSugerir = (n: NotaLida): NotaSugerirInput => ({
  layout: n.layout, emitente: parte(n.emitente), destinatario: n.destinatario && parte(n.destinatario), bruto: n.bruto,
  retencoes: n.retencoes.map(({ tipo, valor }) => ({ tipo, valor })),
  itens: n.itens.slice(0, 20).map((i) => ({ ...i, descricao: i.descricao.slice(0, 600) })),
});

export function ImportarNotas({ empresaId, cnpj, contas, fechados, portal }: {
  empresaId: string; cnpj: string; contas: ContaOpcao[]; fechados: string[];
  /** Documentos recebidos → Importar notas: quais XMLs do portal ler (no servidor, uma vez, ao abrir). */
  portal?: { documentos: string | null; competencia: string | null } | null;
}) {
  const [doPortal, setDoPortal] = useState<{ documentos: number; lidas: number } | null>(null);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [ignorados, setIgnorados] = useState<Ignorado[]>([]);
  const [fase, setFase] = useState<Fase>(null);
  const [errosIA, setErrosIA] = useState<string[]>([]);
  const [resumo, setResumo] = useState<{ ok: number; dup: number; erros: { nota: string; arquivo: string; erro: string }[] } | null>(null);
  const [fDir, setFDir] = useState<"todas" | Direcao>("todas");
  const [fOrigem, setFOrigem] = useState<FiltroOrigem>("todas");
  const ocupado = fase !== null;
  const set = (id: string, p: Partial<Linha>) => setLinhas((ls) => ls.map((l) => (l.id === id ? { ...l, ...p } : l)));

  async function sugerir(ls: Linha[]) {
    const alvo = ls.filter((l) => l.direcao && !l.duplicada);
    setErrosIA([]);
    if (!alvo.length) return;
    const erros = new Set<string>();
    let feitas = 0;
    setFase({ rotulo: "Sugerindo contas", feitas, total: alvo.length });
    for (const lote of fatias(alvo, POR_SUGESTAO)) {
      let r: { sugestoes: (SugestaoConta | null)[]; erros: string[] };
      try {
        r = await sugerirContasNotas(empresaId, lote.map((l) => paraSugerir(l.nota)));
      } catch (e) {
        r = { sugestoes: lote.map(() => null), erros: [(e as Error).message] };
      }
      r.erros.forEach((e) => erros.add(e));
      const porId = new Map(lote.map((l, i) => [l.id, r.sugestoes[i]]));
      // o contador pode ter escolhido a conta enquanto a sugestão rodava: a escolha dele fica
      setLinhas((atuais) => atuais.map((l) => {
        if (!porId.has(l.id) || l.sugestao === "manual") return l;
        const s = porId.get(l.id) ?? null;
        // sem sugestão fica sem conta: o contador escolhe (nada vai em massa para uma conta qualquer)
        return s ? { ...l, contaId: s.contaId, sugestao: s } : { ...l, contaId: null, sugestao: null };
      }));
      feitas += lote.length;
      setFase({ rotulo: "Sugerindo contas", feitas, total: alvo.length });
    }
    setErrosIA([...erros]);
    setFase(null);
  }

  async function carregar(lidas: NotaDoArquivo[], fora: Ignorado[]) {
    setFase({ rotulo: "Conferindo notas já registradas", feitas: 0, total: lidas.length });
    const chaves = [...new Set(lidas.map((l) => l.nota.chave))];
    const existentes = new Set<string>();
    for (const parte of fatias(chaves, POR_CHAVES)) for (const c of await chavesJaRegistradas(empresaId, parte)) existentes.add(c);
    const dups = marcarDuplicadas(lidas.map((l) => l.nota.chave), existentes);
    const novas: Linha[] = lidas.map(({ arquivo, nota, documentoId }, i) => {
      const direcao = direcaoDaNota(nota, cnpj);
      const duplicada = dups[i];
      return {
        id: `${i}-${arquivo}`, arquivo, documentoId, nota, direcao, competencia: nota.competencia.slice(0, 7),
        contaId: null, sugestao: direcao && !duplicada ? undefined : "manual",
        contasRet: {}, marcada: !!direcao && !duplicada, duplicada, aberta: false,
      };
    });
    setLinhas(novas);
    setIgnorados(fora);
    setResumo(null);
    await sugerir(novas);
  }

  async function escolher(files: FileList | null) {
    if (!files?.length) return;
    setFase({ rotulo: "Lendo os arquivos", feitas: 0, total: files.length });
    try {
      const arquivos = await Promise.all(Array.from(files).map(async (f) => ({ nome: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
      const { lidas, ignorados: fora } = await lerArquivosDeNotas(arquivos);
      await carregar(lidas, fora);
    } finally {
      setFase(null);
    }
  }

  // A cada vez que a tela aparece (também ao voltar para ela: o Next guarda a rota escondida com o estado), lê de novo
  // os XMLs do portal: "novos" muda quando o cliente envia mais. Leitura ou registro ainda rodando (saiu e voltou no meio,
  // StrictMode): não recomeça, a execução em andamento termina de preencher a tela.
  const emAndamento = useRef(false);
  useEffect(() => {
    if (!portal || emAndamento.current) return;
    emAndamento.current = true;
    setLinhas([]); setIgnorados([]); setResumo(null); setDoPortal(null); setErrosIA([]);
    setFase({ rotulo: "Lendo os arquivos enviados pelo cliente", feitas: 0, total: 1 });
    void (async () => {
      try {
        const r = await lerNotasDoPortal(empresaId, portal);
        if ("erro" in r) { toast.error(r.erro); return; }
        setDoPortal({ documentos: r.documentos, lidas: r.lidas.length });
        await carregar(r.lidas, r.ignorados);
      } catch (e) {
        toast.error(`Não foi possível ler os arquivos do portal: ${(e as Error).message}`);
      } finally {
        emAndamento.current = false;
        setFase(null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- uma leitura por vez que a tela aparece, com os XMLs do portal
  }, []);

  /** Bloqueio da linha (não registra), ou null. */
  const bloqueio = (l: Linha) => {
    if (l.resultado?.ok) return "Registrada";
    if (!l.direcao) return "A empresa não é emitente nem destinatária";
    if (l.duplicada) return "Já registrada (mesma chave)";
    const mes = primeiroDiaDoMes(dataDaNota(l.nota.emissao, `${l.competencia}-01`));
    if (fechados.includes(mes)) return `Mês ${mes.slice(5, 7)}/${mes.slice(0, 4)} fechado: reabra em Fechamento ou mude a competência`;
    return null;
  };

  // prévia e parcelas por linha, só quando as linhas mudam (não a cada render)
  const calc = useMemo(() => new Map(linhas.map((l) => {
    let parcelas: ParcelaNota[] = [], aviso: string | undefined, previa: LancPrevia[] | string, novas: ContaOpcao[] = [];
    try {
      ({ parcelas, aviso } = parcelasDaNota(l.nota));
      if (!l.direcao) throw new Error("A empresa não é emitente nem destinatária desta nota.");
      ({ previa, novas } = previaNota({
        tipo: l.direcao, contas, contaResultadoId: l.contaId, emissao: l.nota.emissao, competencia: `${l.competencia}-01`,
        contraparte: contraparteDaNota(l.nota, l.direcao).nome, rotulo: rotuloNota(l.nota.origem, l.nota.numero, l.nota.serie),
        retencoes: l.nota.retencoes.map((r, i) => ({ ...r, contaId: l.contasRet[i] ?? null })), parcelas,
      }));
    } catch (e) {
      previa = (e as Error).message;
    }
    return [l.id, { parcelas, aviso, previa, novas }] as const;
  })), [linhas, contas]);
  const porContraparte = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of linhas) if (l.direcao && !l.duplicada && !l.resultado?.ok) m.set(chaveContraparte(l), (m.get(chaveContraparte(l)) ?? 0) + 1);
    return m;
  }, [linhas]);

  const prontas = linhas.filter((l) => l.marcada && !bloqueio(l));
  const comErro = prontas.filter((l) => typeof calc.get(l.id)?.previa === "string");
  const envio = prontas.filter((l) => typeof calc.get(l.id)?.previa !== "string");

  const visiveis = linhas.filter((l) => {
    if (fDir !== "todas" && l.direcao !== fDir) return false;
    const s = l.sugestao;
    switch (fOrigem) {
      case "todas": return true;
      case "manual": return s === "manual" && !!l.direcao && !l.duplicada;
      case "sem": return s === null;
      case "baixa": return baixa(s);
      default: return typeof s === "object" && s?.origem === fOrigem;
    }
  });
  const contagem = (o: FiltroOrigem) => linhas.filter((l) => {
    const s = l.sugestao;
    return o === "sem" ? s === null : o === "baixa" ? baixa(s) : typeof s === "object" && s?.origem === o;
  }).length;

  async function registrar() {
    const lista = envio;
    const notas: NotaInput[] = lista.map((l) => {
      const rotulo = rotuloNota(l.nota.origem, l.nota.numero, l.nota.serie);
      const itens = resumoItens(l.nota.itens);
      return {
        origem: l.nota.origem, numero: l.nota.numero, serie: l.nota.serie, emissao: l.nota.emissao,
        competencia: l.competencia, emitente: l.nota.emitente, destinatario: l.nota.destinatario, bruto: l.nota.bruto,
        retencoes: l.nota.retencoes.map((r, i) => ({ ...r, contaId: l.contasRet[i] ?? null })), contaResultadoId: l.contaId ?? "",
        parcelas: calc.get(l.id)!.parcelas, descricao: (itens ? `${rotulo}: ${itens}` : rotulo).slice(0, 200),
      };
    });
    const rs: ResultadoNota[] = [];
    emAndamento.current = true; // voltar à tela no meio do registro não relê o portal por cima
    setFase({ rotulo: "Registrando", feitas: 0, total: notas.length });
    for (const parte of fatias(notas, POR_REGISTRO)) {
      try {
        rs.push(...await registrarNotas(empresaId, parte));
      } catch (e) {
        rs.push(...parte.map(() => ({ erro: (e as Error).message || "Falha de rede ao registrar." })));
      }
      setFase({ rotulo: "Registrando", feitas: rs.length, total: notas.length });
    }
    const porId = new Map(lista.map((l, i) => [l.id, rs[i]]));
    const juntar = (l: Linha): Linha => {
      const r = porId.get(l.id);
      if (!r) return l;
      if ("ok" in r) return { ...l, marcada: false, resultado: { ok: true, texto: r.titulos > 1 ? `Registrada (${r.titulos} títulos)` : "Registrada" } };
      if ("duplicada" in r) return { ...l, marcada: false, duplicada: true };
      return { ...l, resultado: { ok: false, texto: r.erro } };
    };
    // arquivo do portal com todas as notas resolvidas (registrada, duplicada ou de outra empresa) sai de "Novo" ainda com
    // o progresso na tela: o resumo só aparece depois (sair da página ao ver o resumo não deixa o arquivo como novo).
    // Os controles ficam travados durante o registro: linhas + resultados é o estado atual.
    const final = linhas.map(juntar);
    const docs = [...new Set(final.flatMap((l) => (l.documentoId ? [l.documentoId] : [])))]
      .filter((d) => final.filter((l) => l.documentoId === d).every((l) => l.resultado?.ok || l.duplicada || !l.direcao)
        && !ignorados.some((i) => i.documentoId === d && !i.esperado)); // XML que não deu para ler: o arquivo continua "Novo"
    let avisoPortal: string | null = null;
    if (docs.length) {
      try {
        const m = await marcarProcessados(empresaId, docs);
        avisoPortal = "erro" in m ? m.erro : (m.falhas[0] ?? null);
      } catch (e) {
        avisoPortal = (e as Error).message;
      }
    }
    emAndamento.current = false;
    setFase(null);
    setLinhas((ls) => ls.map(juntar));
    const erros = lista.flatMap((l, i) => {
      const r = rs[i];
      return "erro" in r ? [{ nota: rotuloNota(l.nota.origem, l.nota.numero, l.nota.serie), arquivo: l.arquivo, erro: r.erro }] : [];
    });
    const ok = rs.filter((r) => "ok" in r).length, dup = rs.filter((r) => "duplicada" in r).length;
    setResumo({ ok, dup, erros });
    const comAdiant = rs.filter((r) => "ok" in r && r.adiantamento).length;
    toast[erros.length ? "error" : "success"](`${ok} nota(s) registrada(s)${dup ? `, ${dup} duplicada(s) pulada(s)` : ""}${erros.length ? `, ${erros.length} com erro` : ""}.`, {
      description: comAdiant ? `${comAdiant} com adiantamento em aberto da contraparte: compense em Títulos.` : undefined,
    });
    if (avisoPortal) toast.warning(`Notas registradas, mas o arquivo do portal não foi marcado como processado: ${avisoPortal}`);
  }

  const idsVisiveis = new Set(visiveis.map((l) => l.id));
  const aplicarConta = (d: Direcao, id: string) =>
    setLinhas((ls) => ls.map((l) => (l.direcao === d && !l.resultado?.ok && idsVisiveis.has(l.id) ? { ...l, contaId: id, sugestao: "manual" } : l)));
  const aplicarContraparte = (de: Linha) =>
    setLinhas((ls) => ls.map((l) => (chaveContraparte(l) === chaveContraparte(de) && !l.duplicada && !l.resultado?.ok ? { ...l, contaId: de.contaId, sugestao: "manual" } : l)));
  const dirs = new Set(linhas.map((l) => l.direcao));
  const marcaveis = visiveis.filter((l) => !bloqueio(l));
  const idsMarcaveis = new Set(marcaveis.map((l) => l.id));
  const todasMarcadas = marcaveis.length > 0 && marcaveis.every((l) => l.marcada);

  return (
    <div className="grid gap-4">
      {!portal && (
        <div className="grid gap-2 rounded-xl border bg-card p-4 shadow-card">
          <Label htmlFor="xmls">Arquivos XML ou .zip</Label>
          <Input id="xmls" type="file" multiple accept=".xml,.zip,text/xml,application/xml,application/zip" disabled={ocupado}
            onChange={(e) => escolher(e.target.files)} />
          <p className="text-sm text-muted-foreground">
            A direção sai do CNPJ: a empresa emitente/prestadora gera conta a receber; destinatária/tomadora, conta a pagar. A conta de cada
            nota vem do histórico da contraparte, das regras da empresa ou da IA (pelos itens da nota). Nada é gravado antes de Registrar.
          </p>
        </div>
      )}
      {doPortal && (
        <p className="text-sm text-muted-foreground">
          {doPortal.documentos} arquivo(s) enviado(s) pelo cliente no portal, {doPortal.lidas} nota(s) lida(s). A conta de cada nota vem do
          histórico da contraparte, das regras da empresa ou da IA. Nada é gravado antes de Registrar.
        </p>
      )}

      {fase && (
        <div className="grid gap-1.5 rounded-xl border bg-card p-3 text-sm shadow-card" role="status">
          <span className="flex items-center gap-1.5 font-medium"><Sparkles className="size-4 text-primary" />{fase.rotulo}... {fase.feitas} de {fase.total}</span>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: `${fase.total ? Math.round((fase.feitas / fase.total) * 100) : 0}%` }} />
          </div>
        </div>
      )}

      {errosIA.length > 0 && (
        <div className="rounded-lg border border-warning/25 bg-warning-soft p-3 text-sm text-warning">
          <p className="flex items-center gap-1.5 font-medium"><TriangleAlert className="size-4" />Parte das notas ficou sem sugestão da IA</p>
          <ul className="mt-1 grid gap-0.5 text-warning/90">{errosIA.map((e) => <li key={e}>{e}</li>)}</ul>
          <Button size="sm" variant="outline" className="mt-2" disabled={ocupado} onClick={() => sugerir(linhas.filter((l) => l.sugestao === null))}>
            <Sparkles />Tentar de novo as sem sugestão
          </Button>
        </div>
      )}

      {ignorados.length > 0 && (
        <div className="grid gap-1 rounded-lg border border-warning/25 bg-warning-soft p-3 text-sm text-warning">
          <p className="flex items-center gap-1.5 font-medium"><FileWarning className="size-4" />{ignorados.length} arquivo(s) ignorado(s)</p>
          <ul className="grid gap-0.5 text-warning/90">
            {ignorados.map((i) => <li key={i.arquivo}><span className="font-medium">{i.arquivo}</span>: {i.motivo}</li>)}
          </ul>
        </div>
      )}

      {resumo && (
        <div className={cn("grid gap-1 rounded-lg border p-3 text-sm", resumo.erros.length ? "border-danger/25 bg-danger-soft text-danger" : "border-success/20 bg-success-soft text-success")} role="status">
          <p className="font-medium">
            {resumo.ok} nota(s) registrada(s){resumo.dup ? `, ${resumo.dup} duplicada(s) pulada(s)` : ""}{resumo.erros.length ? `, ${resumo.erros.length} com erro:` : "."}
          </p>
          {resumo.erros.length > 0 && (
            <ul className="grid gap-0.5">
              {resumo.erros.map((e) => <li key={e.arquivo}><span className="font-medium">{e.nota}</span> ({e.arquivo}): {e.erro}</li>)}
            </ul>
          )}
        </div>
      )}

      {linhas.length > 0 && (
        <>
          <Toolbar className="mb-0">
            <FilterField label="Direção">
              <select value={fDir} onChange={(e) => setFDir(e.target.value as typeof fDir)} className={cn(selectCls, "w-40")}>
                <option value="todas">Todas ({linhas.length})</option>
                <option value="receber">A receber ({linhas.filter((l) => l.direcao === "receber").length})</option>
                <option value="pagar">A pagar ({linhas.filter((l) => l.direcao === "pagar").length})</option>
              </select>
            </FilterField>
            <FilterField label="Sugestão">
              <select value={fOrigem} onChange={(e) => setFOrigem(e.target.value as FiltroOrigem)} className={cn(selectCls, "w-56")}>
                <option value="todas">Todas</option>
                <option value="baixa">Confiança baixa ({contagem("baixa")})</option>
                <option value="sem">Sem sugestão ({contagem("sem")})</option>
                <option value="historico">Histórico ({contagem("historico")})</option>
                <option value="regra">Regra ({contagem("regra")})</option>
                <option value="ia">IA ({contagem("ia")})</option>
                <option value="manual">Escolhidas por você</option>
              </select>
            </FilterField>
            {(["receber", "pagar"] as const).filter((d) => dirs.has(d) && (fDir === "todas" || fDir === d)).map((d) => (
              <FilterField key={d} label={`Conta para as ${d === "receber" ? "a receber" : "a pagar"} visíveis`}>
                <ContaSelect contas={contasDeContrapartida(contas, d)} value={null} onChange={(id) => aplicarConta(d, id)} placeholder="Aplicar a todas..." className="w-72" disabled={ocupado} />
              </FilterField>
            ))}
          </Toolbar>
          <TablePanel className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    <Checkbox checked={todasMarcadas} disabled={ocupado || !marcaveis.length} aria-label="Marcar todas as visíveis"
                      onCheckedChange={(c) => setLinhas((ls) => ls.map((l) => (idsMarcaveis.has(l.id) ? { ...l, marcada: !!c } : l)))} />
                  </TableHead>
                  <TableHead>Nota</TableHead>
                  <TableHead>Contraparte</TableHead>
                  <TableHead>Competência</TableHead>
                  <TableHead className="text-right">Valores</TableHead>
                  <TableHead className="min-w-64">Conta</TableHead>
                  <TableHead>Situação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visiveis.length === 0 && (
                  <TableRow><TableCell colSpan={7} className="py-6 text-center text-muted-foreground">Nenhuma nota neste filtro.</TableCell></TableRow>
                )}
                {visiveis.map((l) => {
                  const b = bloqueio(l);
                  const { previa: prev, novas, parcelas, aviso } = calc.get(l.id)!;
                  const avisos = [...l.nota.avisos, ...(aviso ? [aviso] : [])];
                  const outra = l.direcao ? contraparteDaNota(l.nota, l.direcao) : l.nota.emitente;
                  const mesmas = porContraparte.get(chaveContraparte(l)) ?? 0;
                  const s = l.sugestao;
                  return (
                    <Fragment key={l.id}>
                      <TableRow className={cn(b && "text-muted-foreground")}>
                        <TableCell>
                          <Checkbox checked={l.marcada && !b} disabled={ocupado || !!b} onCheckedChange={(c) => set(l.id, { marcada: !!c })} aria-label={`Registrar ${l.arquivo}`} />
                        </TableCell>
                        <TableCell className="max-w-56">
                          <button type="button" className="flex items-center gap-1 text-left font-medium" onClick={() => set(l.id, { aberta: !l.aberta })}>
                            {l.aberta ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
                            {rotuloNota(l.nota.origem, l.nota.numero, l.nota.serie)}
                          </button>
                          <span className="block truncate text-xs text-muted-foreground" title={l.arquivo}>{l.nota.layout} · {fmtData(l.nota.emissao)} · {l.arquivo}</span>
                          {l.nota.itens.length > 0 && (
                            <span className="block truncate text-xs text-muted-foreground" title={l.nota.itens.map((i) => i.descricao).join("\n")}>{resumoItens(l.nota.itens, 80)}</span>
                          )}
                        </TableCell>
                        <TableCell className="max-w-52">
                          <span className="block truncate" title={outra.nome}>{outra.nome || "(sem nome)"}</span>
                          <span className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                            {l.direcao ? <Badge variant={l.direcao === "receber" ? "success" : "info"}>{l.direcao === "receber" ? "A receber" : "A pagar"}</Badge> : <Badge variant="danger">Outra empresa</Badge>}
                            {outra.documento}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Input type="month" value={l.competencia} onChange={(e) => e.target.value && set(l.id, { competencia: e.target.value })} className="h-8 w-44" aria-label="Competência" disabled={ocupado || !!l.resultado?.ok} />
                        </TableCell>
                        <TableCell className="text-right text-xs whitespace-nowrap tabular-nums">
                          <span className="block text-sm font-medium">{fmtValor(l.nota.liquido)}</span>
                          {l.nota.retencoes.length > 0 && (
                            <span className={cn("block", l.nota.retencoes.some((r) => r.tipo === "outras") ? "text-warning" : "text-muted-foreground")}
                              title={l.nota.retencoes.map((r) => `${NOMES_RETENCAO[r.tipo]} ${fmtValor(r.valor)}`).join("\n")}>
                              bruto {fmtValor(l.nota.bruto)} − {l.nota.retencoes.length} ret.
                            </span>
                          )}
                          <span className="block text-muted-foreground">
                            {parcelas.length > 1 ? `${parcelas.length} parcelas, 1ª ${parcelas[0].vencimento ? fmtData(parcelas[0].vencimento) : "s/ venc."}` : parcelas[0]?.vencimento ? `vence ${fmtData(parcelas[0].vencimento)}` : ""}
                          </span>
                        </TableCell>
                        <TableCell className="w-80 max-w-80">
                          {l.direcao && !l.duplicada && (
                            <div className="grid gap-1">
                              <div className="flex items-center gap-1">
                                <ContaSelect contas={contasDeContrapartida(contas, l.direcao)} value={l.contaId} onChange={(id) => set(l.id, { contaId: id, sugestao: "manual" })}
                                  placeholder={l.direcao === "receber" ? "Receita" : "Custo/despesa"} disabled={ocupado || !!l.resultado?.ok}
                                  className={cn("min-w-0 flex-1", baixa(s) && "border-warning ring-2 ring-warning/30")} />
                                {mesmas > 1 && l.contaId && !l.resultado?.ok && (
                                  <Button size="icon-sm" variant="ghost" onClick={() => aplicarContraparte(l)} disabled={ocupado}
                                    title={`Aplicar esta conta às ${mesmas} notas de ${outra.nome || outra.documento}`} aria-label={`Aplicar esta conta às ${mesmas} notas desta contraparte`}>
                                    <CopyCheck />
                                  </Button>
                                )}
                              </div>
                              {!l.resultado?.ok && (
                                <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                                  <OrigemBadge s={s} />
                                  {typeof s === "object" && s?.motivo && <span className={cn("truncate", baixa(s) && "text-warning")} title={s.motivo}>{s.motivo}</span>}
                                </span>
                              )}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="max-w-48 min-w-36 text-xs whitespace-normal">
                          {l.resultado ? (
                            <span className={l.resultado.ok ? "text-success" : "text-danger"}>{l.resultado.texto}</span>
                          ) : b ? (
                            <span className={l.duplicada ? "text-warning" : "text-danger"}>{b}</span>
                          ) : typeof prev === "string" ? (
                            <span className="text-danger">{prev}</span>
                          ) : (
                            <span className="text-success">Pronta</span>
                          )}
                          {avisos.length > 0 && (
                            <span className="mt-0.5 flex items-center gap-1 text-warning" title={avisos.join("\n")}>
                              <TriangleAlert className="size-3.5" /> {avisos.length} aviso(s)
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                      {l.aberta && (
                        <TableRow>
                          <TableCell />
                          <TableCell colSpan={6} className="whitespace-normal">
                            <div className="grid max-w-3xl gap-3 py-2">
                              {avisos.map((a) => <p key={a} className="flex gap-1.5 text-sm text-warning"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{a}</p>)}
                              {l.nota.itens.length > 0 && (
                                <ul className="grid gap-0.5 text-sm">
                                  {l.nota.itens.map((i, k) => (
                                    <li key={k}>
                                      {i.descricao}
                                      <span className="text-xs text-muted-foreground">
                                        {i.cfop && ` · CFOP ${i.cfop}`}{i.ncm && ` · NCM ${i.ncm}`}{i.servico && ` · serviço ${i.servico}`}{i.valor && ` · R$ ${fmtValor(i.valor)}`}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                              {l.nota.retencoes.length > 0 && (
                                <p className="text-sm">
                                  Bruto R$ {fmtValor(l.nota.bruto)} · {l.nota.retencoes.map((r) => `${NOMES_RETENCAO[r.tipo]} ${fmtValor(r.valor)}`).join(" · ")} · líquido R$ {fmtValor(l.nota.liquido)}
                                </p>
                              )}
                              {l.direcao && l.nota.retencoes.map((r, i) => r.tipo === "outras" && (
                                <div key={i} className="grid gap-1.5">
                                  <Label>Conta de {NOMES_RETENCAO[r.tipo]} ({fmtValor(r.valor)})</Label>
                                  <ContaSelect contas={contas} value={l.contasRet[i] ?? null} onChange={(id) => set(l.id, { contasRet: { ...l.contasRet, [i]: id } })} disabled={ocupado} />
                                </div>
                              ))}
                              <p className="text-xs text-muted-foreground">
                                Competência {fmtCompetencia(`${l.competencia}-01`)} · reconhecimento em {fmtData(dataDaNota(l.nota.emissao, `${l.competencia}-01`))}
                              </p>
                              <PreviaLancamentos previa={prev} contas={[...contas, ...novas]} fechados={fechados} />
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </TablePanel>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {(fDir !== "todas" || fOrigem !== "todas") && envio.length > 0 && (
              <span className="text-sm text-muted-foreground">Registra todas as marcadas, inclusive as fora do filtro.</span>
            )}
            {comErro.length > 0 && <span className="text-sm text-danger">{comErro.length} marcada(s) com pendência (veja a situação)</span>}
            <Button onClick={registrar} disabled={ocupado || envio.length === 0}>
              <Save />
              {fase?.rotulo === "Registrando" ? "Registrando..." : `Registrar ${envio.length} nota(s)`}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
