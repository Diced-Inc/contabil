import { and, eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { bucketDocumentos } from "@/db/ciclos";
import { relatoriosAnteriores } from "@/db/schema";
import { requireUser } from "@/supabase/server";

/** Abre (ou baixa, com ?baixar=1) um relatório do contador anterior: redireciona para uma URL assinada de 5 min. */
export async function GET(request: NextRequest, ctx: RouteContext<"/e/[id]/relatorios/anteriores/[aid]">) {
  await requireUser();
  const { id, aid } = await ctx.params;
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(aid).success) return new NextResponse("Não encontrado", { status: 404 });
  const [d] = await db.select({ path: relatoriosAnteriores.path, nome: relatoriosAnteriores.nome }).from(relatoriosAnteriores)
    .where(and(eq(relatoriosAnteriores.id, aid), eq(relatoriosAnteriores.empresaId, id)));
  if (!d) return new NextResponse("Não encontrado", { status: 404 });
  const baixar = request.nextUrl.searchParams.get("baixar") === "1";
  const { data, error } = await (await bucketDocumentos()).createSignedUrl(d.path, 300, baixar ? { download: d.nome } : undefined);
  if (error) return new NextResponse(`Não foi possível abrir o arquivo: ${error.message}`, { status: 502 });
  return NextResponse.redirect(data.signedUrl);
}
