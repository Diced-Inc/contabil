import { Suspense } from "react";
import Link from "next/link";
import { Casca } from "../casca";
import { confirmarLink } from "../actions";
import { BotaoContinuar, Erro } from "../senha-forms";

type Params = Awaited<PageProps<"/login/confirmar">["searchParams"]>;
const CAMPOS = ["m", "t", "token_hash", "type", "proximo", "code", "next"] as const;
const um = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

/** Texto da página conforme o link: convite (m/t ou proximo=definir-senha), recuperação ou acesso. */
function textos(p: Params) {
  if (p.m || p.proximo === "definir-senha") {
    return { titulo: "Seu acesso ao portal", descricao: "Falta só criar a sua senha.", botao: "Continuar para criar sua senha" };
  }
  if (p.type === "recovery" || p.code) {
    return { titulo: "Redefinir senha", descricao: "Clique para escolher uma nova senha.", botao: "Continuar para criar uma nova senha" };
  }
  return { titulo: "Entrar", descricao: "Clique para entrar na sua conta.", botao: "Continuar" };
}

/**
 * Destino dos links por e-mail. O GET só mostra o botão: robôs de e-mail que seguem links não gastam o token
 * (de uso único). Quem troca o link por sessão é o POST (confirmarLink).
 */
async function Conteudo({ searchParams }: Pick<PageProps<"/login/confirmar">, "searchParams">) {
  const p = await searchParams;
  const valido = (um(p.m) && um(p.t)) || (um(p.token_hash) && um(p.type)) || um(p.code);
  const tx = textos(p);
  return (
    <Casca titulo={tx.titulo} descricao={valido ? tx.descricao : "Este link está incompleto."}>
      {valido ? (
        <form action={confirmarLink} className="grid gap-5">
          {CAMPOS.map((c) => um(p[c]) && <input key={c} type="hidden" name={c} value={um(p[c])} />)}
          <BotaoContinuar>{tx.botao}</BotaoContinuar>
        </form>
      ) : (
        <div className="grid gap-4">
          <Erro>Link inválido ou incompleto.</Erro>
          <Link href="/login/recuperar" className="text-sm font-medium underline underline-offset-4">
            Pedir um novo link
          </Link>
        </div>
      )}
    </Casca>
  );
}

export default function ConfirmarPage({ searchParams }: PageProps<"/login/confirmar">) {
  return (
    <Suspense fallback={<Casca titulo="Continuar" descricao="Carregando..."><span /></Casca>}>
      <Conteudo searchParams={searchParams} />
    </Suspense>
  );
}
