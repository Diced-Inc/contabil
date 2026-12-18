"use client";

import { useActionState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { ArrowRight, CircleAlert, KeyRound, MailCheck, Send } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { enviarRecuperacao, redefinirSenha, type Resultado } from "./actions";

export function Erro({ children, novoLink }: { children?: string; novoLink?: boolean }) {
  if (!children) return null;
  return (
    <Alert variant="destructive">
      <CircleAlert />
      <AlertDescription>
        {children}
        {novoLink && (
          <Link href="/login/recuperar" className="mt-1 block font-medium underline underline-offset-4">
            Peça um novo link aqui
          </Link>
        )}
      </AlertDescription>
    </Alert>
  );
}

/** Botão da página /login/confirmar: desliga no envio para não gastar o link duas vezes. */
export function BotaoContinuar({ children }: { children: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" className="w-full" disabled={pending}>
      {children}
      <ArrowRight />
    </Button>
  );
}

/** Campos "Nova senha" + "Confirmar", usados aqui e no card de Configurações. */
export function CamposNovaSenha() {
  return (
    <>
      <div className="grid gap-2">
        <Label htmlFor="nova">Nova senha</Label>
        <Input id="nova" name="nova" type="password" autoComplete="new-password" minLength={8} required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="confirmar">Confirmar</Label>
        <Input id="confirmar" name="confirmar" type="password" autoComplete="new-password" minLength={8} required />
      </div>
    </>
  );
}

export function RecuperarForm({ erroInicial, next }: { erroInicial?: string; next?: string }) {
  const [estado, enviar, pendente] = useActionState<Resultado, FormData>(enviarRecuperacao, {});
  if (estado.ok) {
    return (
      <Alert>
        <MailCheck />
        <AlertDescription>Se o e-mail existir, enviamos um link.</AlertDescription>
      </Alert>
    );
  }
  return (
    <form action={enviar} className="grid gap-5">
      <Erro>{erroInicial}</Erro>
      {next && <input type="hidden" name="next" value={next} />}
      <div className="grid gap-2">
        <Label htmlFor="email">E-mail</Label>
        <Input id="email" name="email" type="email" autoComplete="email" placeholder="voce@empresa.com.br" required />
      </div>
      <Button type="submit" size="lg" className="w-full" disabled={pendente}>
        <Send />
        Enviar link
      </Button>
    </form>
  );
}

export function RedefinirForm({ next }: { next?: string }) {
  const [estado, enviar, pendente] = useActionState<Resultado, FormData>(redefinirSenha, {});
  return (
    <form action={enviar} className="grid gap-5">
      {next && <input type="hidden" name="next" value={next} />}
      <Erro novoLink={estado.novoLink}>{estado.erro}</Erro>
      <CamposNovaSenha />
      <Button type="submit" size="lg" className="w-full" disabled={pendente}>
        <KeyRound />
        Salvar nova senha
      </Button>
    </form>
  );
}
