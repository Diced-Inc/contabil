import { eq, sql } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/db";
import { membros } from "@/db/schema";
import { conferirConvite } from "@/lib/convite-link";
import { adminClient } from "@/supabase/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Clique no convite (link nosso, 7 dias). Só aqui geramos o token do Supabase (que vence em 1 hora)
 * e seguimos na hora para /login/confirmar, que cria a sessão e leva para definir a senha.
 * Robô de e-mail que abre o link antes consome só o token gerado para ele; o nosso link continua valendo.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const id = searchParams.get("m") ?? "";
  const t = searchParams.get("t") ?? "";
  const ir = (pathname: string, params: Record<string, string> = {}) => {
    const url = request.nextUrl.clone();
    url.pathname = pathname;
    url.search = new URLSearchParams(params).toString();
    return NextResponse.redirect(url);
  };

  const [m] = UUID.test(id)
    ? await db.select({ email: membros.email, nome: membros.nome, userId: membros.userId, convidadoEm: membros.convidadoEm })
      .from(membros).where(eq(membros.id, id))
    : [];
  if (!m) return ir("/login", { erro: "Convite não encontrado. Peça ao seu contador para reenviar." });
  if (m.userId) return ir("/login", { erro: "Seu acesso já está ativo. Entre com seu e-mail e senha." });

  const c = conferirConvite(id, m.convidadoEm, t);
  if (c !== "ok") {
    return ir("/login", {
      erro: c === "expirado"
        ? "Este convite expirou. Peça ao seu contador para reenviar."
        : "Este link de convite não vale mais (um mais novo foi enviado). Use o e-mail mais recente.",
    });
  }

  const admin = adminClient();
  if (!admin) return ir("/login", { erro: "Convites indisponíveis no momento. Avise seu contador." });
  const [existe] = await db.execute<{ id: string }>(sql`select id from auth.users where lower(email) = ${m.email.toLowerCase()} limit 1`);
  const { data, error } = existe
    ? await admin.auth.admin.generateLink({ type: "magiclink", email: m.email })
    : await admin.auth.admin.generateLink({ type: "invite", email: m.email, options: { data: { display_name: m.nome ?? undefined } } });
  if (error) {
    console.error("[convite] generateLink:", error.message);
    return ir("/login", { erro: "Não foi possível abrir o convite agora. Tente de novo em instantes." });
  }
  return ir("/login/confirmar", {
    token_hash: data.properties.hashed_token,
    type: data.properties.verification_type,
    proximo: "definir-senha",
  });
}
