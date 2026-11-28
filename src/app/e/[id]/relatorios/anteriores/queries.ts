import { and, asc, between, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { relatoriosAnteriores } from "@/db/schema";
import { foraDaAbertura } from "@/lib/abertura-registro";
import { primeiroDiaDoMes } from "@/lib/format";

export function listarAnteriores(empresaId: string) {
  return db.select().from(relatoriosAnteriores).where(eq(relatoriosAnteriores.empresaId, empresaId))
    .orderBy(desc(relatoriosAnteriores.exercicio), asc(relatoriosAnteriores.tipo), asc(relatoriosAnteriores.createdAt));
}

/**
 * Relatórios do contador anterior para o período, só quando o sistema não tem lançamento nele (por competência, sem
 * contar a abertura e o estorno dela: a abertura de 31/12 do ano anterior não faz do ano anterior um ano escriturado aqui).
 */
export async function anterioresSemMovimento(empresaId: string, de: string, ate: string) {
  const anos = [Number(de.slice(0, 4)), Number(ate.slice(0, 4))] as const;
  const docs = await db.select().from(relatoriosAnteriores)
    .where(and(eq(relatoriosAnteriores.empresaId, empresaId), between(relatoriosAnteriores.exercicio, anos[0], anos[1])))
    .orderBy(desc(relatoriosAnteriores.exercicio), asc(relatoriosAnteriores.tipo), asc(relatoriosAnteriores.createdAt));
  if (!docs.length) return [];
  const [mov] = await db.execute<{ existe: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM lancamentos l WHERE l.empresa_id = ${empresaId}
      AND l.competencia BETWEEN ${primeiroDiaDoMes(de)} AND ${ate} AND ${foraDaAbertura("l")}) AS existe`);
  return mov?.existe ? [] : docs;
}
