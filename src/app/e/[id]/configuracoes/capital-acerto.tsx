"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleCheck, Landmark, TriangleAlert } from "lucide-react";
import { lancarCapitalAction } from "@/actions/capital";
import { ContaSelect, type ContaOpcao } from "@/components/conta-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { montarPrevia, PreviaLancamentos } from "../conciliacao/previa-lancamentos";
import { partidasAbertura, type SaldoConta } from "@/lib/abertura";
import { capitalConfere, partidasCapital, saldosComAcerto, type CapitalInformado, type SaldoCapital } from "@/lib/capital";
import { fmtData, fmtValor, fromCents, primeiroDiaDoMes } from "@/lib/format";
import { useAcao } from "@/components/use-acao";

const reais = (c: number) => `R$ ${fmtValor(fromCents(Math.abs(c)))}`;

export function CapitalAcerto({ empresaId, informado, saldo, contasCapital, caminho, abertura, contas, opcoes, sugerida, fechados }: {
  empresaId: string;
  informado: CapitalInformado | null;
  saldo: SaldoCapital;
  contasCapital: { subscritoId: string | null; integralizarId: string | null };
  caminho: "abertura" | "manual" | null;
  abertura: { id: string; numero: number; data: string; saldos: SaldoConta[] } | null;
  contas: ContaOpcao[];
  opcoes: ContaOpcao[];
  sugerida: string | null;
  fechados: string[];
}) {
  const [aberto, setAberto] = useState(false);
  const escriturado = (
    <>
      Escriturado: subscrito <span className="font-medium text-foreground tabular-nums">{reais(saldo.subscrito)}</span>
      {saldo.integralizar !== 0 && <>, a integralizar <span className="font-medium text-foreground tabular-nums">{reais(saldo.integralizar)}</span></>}
    </>
  );
  if (!informado)
    return (
      <p className="text-sm text-muted-foreground">
        Informe o capital social em <Link href="#dados" className="text-primary hover:underline">Dados da empresa</Link> para conferir com o PL. {escriturado}.
      </p>
    );
  const confere = capitalConfere(informado, saldo);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-md ${confere ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
          {confere ? <CircleCheck className="size-5" /> : <TriangleAlert className="size-5" />}
        </span>
        <div className="min-w-0 flex-1 text-sm text-muted-foreground">
          <p>
            Informado: subscrito <span className="font-medium text-foreground tabular-nums">{reais(informado.subscrito)}</span>
            {informado.integralizado !== informado.subscrito && (
              <>, integralizado <span className="font-medium text-foreground tabular-nums">{reais(informado.integralizado)}</span></>
            )}{" "}
            em {fmtData(informado.data)}.
          </p>
          <p>{escriturado}.{confere ? " Confere." : ""}</p>
        </div>
        {!confere && (
          <Button variant="outline" onClick={() => setAberto(true)}>
            <Landmark />
            Lançar capital social
          </Button>
        )}
      </div>
      {aberto && caminho && (
        <LancarDialog empresaId={empresaId} informado={informado} saldo={saldo} contasCapital={contasCapital} caminho={caminho}
          abertura={abertura} contas={contas} opcoes={opcoes} sugerida={sugerida} fechados={fechados} onClose={() => setAberto(false)} />
      )}
    </div>
  );
}

function LancarDialog({ empresaId, informado, saldo, contasCapital, caminho, abertura, contas, opcoes, sugerida, fechados, onClose }: {
  empresaId: string; informado: CapitalInformado; saldo: SaldoCapital; contasCapital: { subscritoId: string | null; integralizarId: string | null };
  caminho: "abertura" | "manual"; abertura: { id: string; numero: number; data: string; saldos: SaldoConta[] } | null;
  contas: ContaOpcao[]; opcoes: ContaOpcao[]; sugerida: string | null; fechados: string[]; onClose: () => void;
}) {
  const router = useRouter();
  const [pendente, iniciar] = useAcao();
  const [contraId, setContraId] = useState<string | null>(sugerida);
  const [erro, setErro] = useState<string>();
  const [aviso, setAviso] = useState<string | null>(null);
  const ab = caminho === "abertura" ? abertura : null;

  // as mesmas funções puras do servidor (lancarCapital)
  const previa = montarPrevia(() => {
    if (!contraId) throw new Error("Escolha a contrapartida para ver a prévia.");
    const acerto = partidasCapital({ informado, saldo, ...contasCapital, contrapartidaId: contraId });
    if (!ab) {
      return [{ data: informado.data, competencia: primeiroDiaDoMes(informado.data), historico: `Capital social conforme contrato de ${fmtData(informado.data)}`, partidas: acerto }];
    }
    const { partidas } = partidasAbertura(saldosComAcerto(ab.saldos, acerto));
    return [{ data: ab.data, competencia: primeiroDiaDoMes(ab.data), historico: `Saldos iniciais em ${fmtData(ab.data)}`, partidas }];
  });

  // mesma regra do trigger: data em mês fechado recusa (a prévia já avisa)
  const fechado = fechados.includes(primeiroDiaDoMes(ab?.data ?? informado.data));

  const confirmar = (confirmado = false) =>
    contraId &&
    iniciar(async () => {
      setErro(undefined);
      const r = await lancarCapitalAction(empresaId, {
        contrapartidaId: contraId, confirmar: confirmado,
        esperado: { ...saldo, informado, caminho, aberturaId: abertura?.id ?? null },
      });
      if (r.erro) return setErro(r.erro);
      if (r.confirmar) return setAviso(r.confirmar);
      toast.success(r.caminho === "abertura" ? `Saldos iniciais refeitos no lançamento nº ${r.numero}.` : `Capital social lançado no lançamento nº ${r.numero}.`);
      onClose();
      router.refresh();
    });

  return (
    <Dialog open onOpenChange={(o) => !o && !pendente && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Lançar capital social</DialogTitle>
          <DialogDescription>
            {ab
              ? `O capital do contrato de ${fmtData(informado.data)} já existia nos saldos iniciais de ${fmtData(ab.data)}: entra neles. Os saldos iniciais atuais (lançamento nº ${ab.numero}) são estornados e gravados de novo com o capital.`
              : `Lançamento manual em ${fmtData(informado.data)} (data do contrato) com a diferença entre o capital informado e o escriturado.`}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label>Contrapartida do capital integralizado</Label>
          <ContaSelect contas={opcoes} value={contraId} onChange={setContraId} placeholder="Conta que recebeu o capital" />
          <p className="text-xs text-muted-foreground">
            {ab
              ? "Nos saldos iniciais, use Lucros/Prejuízos acumulados quando o balancete de origem já fechava sem o capital; use o banco só se o saldo dele ficou de fora."
              : "Dinheiro depositado na conta da empresa: o banco. Integralização em bens (veículo, equipamento): a conta do bem. Capital que já estava no patrimônio sem registro: Lucros/Prejuízos acumulados."}
          </p>
        </div>
        <PreviaLancamentos previa={previa} contas={contas} fechados={fechados} />
        {erro && <p className="text-sm text-danger">{erro}</p>}
        {aviso && (
          <Alert className="border-warning/25 bg-warning-soft text-warning *:data-[slot=alert-description]:text-warning/90">
            <TriangleAlert />
            <AlertDescription className="grid gap-2">
              <span>{aviso}</span>
              <span className="flex flex-wrap gap-2">
                <Link href={`/e/${empresaId}/lancamentos/saldos-iniciais`} className={buttonVariants({ size: "sm", variant: "outline" })}>Ir para Saldos iniciais</Link>
                <Button type="button" size="sm" variant="outline" disabled={pendente} onClick={() => confirmar(true)}>Lançar mesmo assim</Button>
              </span>
            </AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={pendente} onClick={onClose}>Cancelar</Button>
          <Button disabled={pendente || fechado || !!aviso || typeof previa === "string"} onClick={() => confirmar()}>
            <Landmark />
            {pendente ? "Lançando..." : ab ? "Refazer saldos iniciais" : "Confirmar lançamento"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
