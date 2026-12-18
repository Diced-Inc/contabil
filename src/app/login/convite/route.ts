import { NextResponse, type NextRequest } from "next/server";
import { conferirLinkConvite } from "@/db/acesso";

/**
 * Clique no convite (link nosso, 7 dias). Só confere o link e leva à página /login/confirmar, que pede um clique em
 * "Continuar": o token do Supabase (1 hora, uso único) só é gerado e usado nesse POST. Robô de e-mail que segue
 * links (Safe Links, Defender, Gmail) só vê a página, sem gastar nada.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const m = searchParams.get("m") ?? "";
  const t = searchParams.get("t") ?? "";
  const url = request.nextUrl.clone();
  const c = await conferirLinkConvite(m, t);
  if ("erro" in c) {
    url.pathname = "/login";
    url.search = new URLSearchParams({ erro: c.erro }).toString();
  } else {
    url.pathname = "/login/confirmar";
    url.search = new URLSearchParams({ m, t }).toString();
  }
  return NextResponse.redirect(url);
}
