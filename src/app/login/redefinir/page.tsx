import { Suspense } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { createClient } from "@/supabase/server";
import { Casca } from "../casca";
import { COOKIE_RECUPERACAO, MINUTOS_RECUPERACAO } from "../recuperacao";
import { Erro, RedefinirForm } from "../senha-forms";

async function Conteudo({ searchParams }: Pick<PageProps<"/login/redefinir">, "searchParams">) {
  await connection();
  const { convite: c, next } = await searchParams;
  const convite = c === "1";
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const valido = !!data.user && (await cookies()).has(COOKIE_RECUPERACAO);
  return (
    <Casca
      titulo={convite ? "Defina sua senha" : "Nova senha"}
      descricao={
        convite
          ? "Bem-vindo! Crie uma senha com pelo menos 8 caracteres para acessar o portal."
          : "Escolha uma nova senha com pelo menos 8 caracteres."
      }
    >
      {valido ? (
        <RedefinirForm next={typeof next === "string" ? next : undefined} />
      ) : (
        <Erro novoLink>
          {`Para criar a senha, abra o link do e-mail (ele libera esta tela por ${MINUTOS_RECUPERACAO} minutos). Se o prazo passou, informe seu e-mail na próxima tela e enviamos um link novo.`}
        </Erro>
      )}
    </Casca>
  );
}

export default function RedefinirPage({ searchParams }: PageProps<"/login/redefinir">) {
  return (
    <Suspense
      fallback={
        <Casca titulo="Nova senha" descricao="Escolha uma nova senha com pelo menos 8 caracteres.">
          <p className="text-sm text-muted-foreground">Carregando...</p>
        </Casca>
      }
    >
      <Conteudo searchParams={searchParams} />
    </Suspense>
  );
}
