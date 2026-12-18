"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, CloudUpload, FilePlus2, FileText, MessageCircle, Send, X } from "lucide-react";
import { cn } from "cn";
import { toast } from "sonner";
import { avisarExtratoPorFora, marcarGuiaPaga, prepararEnvio, registrarEnvio } from "@/actions/ciclo";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fmtTamanho, MAX_DOCUMENTO, mimeDocumento } from "@/lib/ciclo";
import { createClient } from "@/supabase/client";
import { useAcao } from "@/components/use-acao";

const ACCEPT = ".ofx,.csv,.pdf,.png,.jpg,.jpeg,.xml,.zip";
const selectCls =
  "h-9 w-full cursor-pointer rounded-md border border-input bg-card px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function problema(f: File) {
  if (!mimeDocumento(f.name)) return "Formato não aceito";
  if (f.size > MAX_DOCUMENTO) return "Maior que 10 MB";
  return null;
}

const SEM_AVISO = " Não conseguimos avisar o contador por e-mail agora; ele verá no sistema.";

type PropsEnvio = { empresaId: string; contas: { id: string; nome: string }[] };

/** Área de envio: arrastar ou escolher arquivos, banco (quando há mais de um) e observação. */
export function EnvioExtratos({ empresaId, contas, onEnviado }: PropsEnvio & { onEnviado?: () => void }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [contaId, setContaId] = useState(contas.length === 1 ? contas[0].id : "");
  const [observacao, setObservacao] = useState("");
  const [arrastando, setArrastando] = useState(false);
  const [etapa, setEtapa] = useState<string | null>(null);
  const [pendente, iniciar] = useAcao();
  const validos = arquivos.filter((f) => !problema(f));
  const escolheConta = contas.length > 1;

  const adicionar = (lista: FileList | null) =>
    setArquivos((atuais) => [...atuais, ...Array.from(lista ?? []).filter((f) => !atuais.some((a) => a.name === f.name && a.size === f.size))]);

  const enviar = () =>
    iniciar(async () => {
      try {
        setEtapa("Preparando...");
        const p = await prepararEnvio(empresaId, validos.map((f) => ({ nome: f.name, tamanho: f.size })));
        if ("erro" in p) return void toast.error(p.erro);
        const bucket = createClient().storage.from("documentos");
        for (const [i, env] of p.envios.entries()) {
          setEtapa(`Enviando ${i + 1} de ${p.envios.length}...`);
          const f = validos[i];
          const { error } = await bucket.uploadToSignedUrl(env.path, env.token, new File([f], f.name, { type: env.mime }));
          if (error) return void toast.error(`${f.name}: ${error.message}`);
        }
        setEtapa("Finalizando...");
        const r = await registrarEnvio(empresaId, {
          competencia: p.competencia,
          arquivos: p.envios.map((e, i) => ({ path: e.path, nome: validos[i].name })),
          contaBancariaId: contaId && contaId !== "outro" ? contaId : null,
          observacao,
        });
        if ("erro" in r) return void toast.error(r.erro);
        const aviso = r.avisado ? " O contador já foi avisado." : SEM_AVISO;
        toast.success(r.qtd === 1 ? `Arquivo recebido.${aviso}` : `${r.qtd} arquivos recebidos.${aviso}`);
        setArquivos([]);
        setObservacao("");
        onEnviado?.();
        router.refresh();
      } finally {
        setEtapa(null);
      }
    });

  return (
    <div className="grid gap-4">
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setArrastando(true);
        }}
        onDragLeave={() => setArrastando(false)}
        onDrop={(e) => {
          e.preventDefault();
          setArrastando(false);
          adicionar(e.dataTransfer.files);
        }}
        disabled={pendente}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed bg-muted/30 px-6 py-8 text-center transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
          arrastando && "border-primary bg-accent/60",
        )}
      >
        <span className="flex size-11 items-center justify-center rounded-lg bg-accent text-primary">
          <CloudUpload className="size-5" />
        </span>
        <span className="text-sm font-semibold text-foreground">Arraste os arquivos aqui ou clique para escolher</span>
        <span className="text-xs text-muted-foreground">Extratos em OFX, CSV ou PDF, notas fiscais em XML (ou um .zip com os XMLs) e fotos (PNG/JPG). Até 10 MB cada.</span>
      </button>
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => (adicionar(e.target.files), (e.target.value = ""))} />

      {arquivos.length > 0 && (
        <ul className="grid gap-2">
          {arquivos.map((f, i) => {
            const erro = problema(f);
            return (
              <li key={`${f.name}-${i}`} className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
                <FileText className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{f.name}</span>
                  <span className={cn("text-xs", erro ? "text-danger" : "text-muted-foreground")}>{erro ?? fmtTamanho(f.size)}</span>
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remover ${f.name}`}
                  disabled={pendente}
                  onClick={() => setArquivos((xs) => xs.filter((_, j) => j !== i))}
                >
                  <X />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {escolheConta && (
        <div className="grid gap-2">
          <Label htmlFor="envio-conta">De qual banco são os arquivos?</Label>
          <select id="envio-conta" value={contaId} onChange={(e) => setContaId(e.target.value)} className={selectCls} disabled={pendente}>
            <option value="" disabled>Selecione</option>
            {contas.map((c) => (
              <option key={c.id} value={c.id}>{c.nome}</option>
            ))}
            <option value="outro">Outro / vários bancos</option>
          </select>
        </div>
      )}
      <div className="grid gap-2">
        <Label htmlFor="envio-obs">Observação para o contador (opcional)</Label>
        <Textarea
          id="envio-obs"
          value={observacao}
          onChange={(e) => setObservacao(e.target.value)}
          maxLength={1000}
          placeholder="Ex.: faltou o extrato do cartão, mando amanhã."
          disabled={pendente}
        />
      </div>
      <Button onClick={enviar} disabled={pendente || validos.length === 0 || (escolheConta && !contaId)} className="justify-self-start">
        <Send />
        {etapa ?? (validos.length > 1 ? `Enviar ${validos.length} arquivos` : "Enviar")}
      </Button>
    </div>
  );
}

/** "Já paguei" de uma guia: confirma e avisa o contador. */
export function JaPaguei({ empresaId, guiaId, nome, size = "default" }: { empresaId: string; guiaId: string; nome: string; size?: "default" | "sm" }) {
  const [aberta, setAberta] = useState(false);
  const [pendente, iniciar] = useAcao();
  const confirmar = () =>
    iniciar(async () => {
      const r = await marcarGuiaPaga(empresaId, guiaId);
      if ("erro" in r) return void toast.error(r.erro);
      toast.success(`${r.todasPagas ? "Pagamento registrado. Todas as guias do mês estão pagas." : "Pagamento registrado."}${r.avisado ? " Obrigado!" : SEM_AVISO}`);
      setAberta(false);
    });
  return (
    <Dialog open={aberta} onOpenChange={(a) => !pendente && setAberta(a)}>
      <DialogTrigger render={<Button size={size} />}>
        <CheckCircle2 />
        Já paguei
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Confirmar o pagamento do {nome}?</DialogTitle>
          <DialogDescription>O contador vai ver que esta guia foi paga. Confirme só depois de pagar.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Ainda não</DialogClose>
          <Button onClick={confirmar} disabled={pendente}>
            <CheckCircle2 />
            {pendente ? "Registrando..." : "Sim, já paguei"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "Já enviei por outro canal": o cliente mandou por WhatsApp/e-mail; avisa o contador e para os lembretes do extrato. */
export function JaEnviei({ empresaId }: { empresaId: string }) {
  const [aberta, setAberta] = useState(false);
  const [nota, setNota] = useState("");
  const [pendente, iniciar] = useAcao();
  const confirmar = () =>
    iniciar(async () => {
      const r = await avisarExtratoPorFora(empresaId, nota);
      if ("erro" in r) return void toast.error(r.erro);
      toast.success(r.avisado ? "Pronto. O contador já foi avisado." : `Recebido.${SEM_AVISO}`);
      setAberta(false);
    });
  return (
    <Dialog open={aberta} onOpenChange={(a) => !pendente && (setAberta(a), a && setNota(""))}>
      <DialogTrigger render={<Button variant="outline" size="sm" className="justify-self-start" />}>
        <MessageCircle />
        Já enviei por outro canal
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enviou os extratos por outro canal?</DialogTitle>
          <DialogDescription>
            Se você já mandou os extratos pelo WhatsApp ou por e-mail, avise aqui. O contador recebe o aviso e você para de receber lembretes.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="por-fora-nota">Recado para o contador (opcional)</Label>
          <Textarea
            id="por-fora-nota"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="Ex.: Mandei pelo WhatsApp dia 05."
            disabled={pendente}
          />
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />} disabled={pendente}>
            Cancelar
          </DialogClose>
          <Button onClick={confirmar} disabled={pendente}>
            <Send />
            {pendente ? "Avisando..." : "Avisar o contador"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Depois que os arquivos chegaram: o envio fica recolhido atrás de "Enviar mais arquivos" (avisa o contador de novo). */
export function EnviarMais(props: PropsEnvio) {
  const [aberto, setAberto] = useState(false);
  if (!aberto) {
    return (
      <Button variant="outline" onClick={() => setAberto(true)} className="justify-self-start">
        <FilePlus2 />
        Enviar mais arquivos
      </Button>
    );
  }
  return (
    <div className="grid gap-3 border-t pt-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-foreground">Enviar mais arquivos</p>
        <Button variant="ghost" size="sm" onClick={() => setAberto(false)}>
          Cancelar
        </Button>
      </div>
      <EnvioExtratos {...props} onEnviado={() => setAberto(false)} />
    </div>
  );
}
