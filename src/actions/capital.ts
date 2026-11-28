"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { lancarCapital } from "@/lib/capital-registro";
import { requireUser } from "@/supabase/server";
import type { EstadoForm } from "./empresas";

const schema = z.object({
  contrapartidaId: z.uuid("Escolha a contrapartida."),
  esperado: z.object({
    subscrito: z.number().int(), integralizar: z.number().int(),
    informado: z.object({ subscrito: z.number().int(), integralizado: z.number().int(), data: z.iso.date() }),
    caminho: z.enum(["abertura", "manual"]),
    aberturaId: z.uuid().nullable(),
  }),
  confirmar: z.boolean().optional(),
});

/** "Lançar capital social": o acerto que a prévia mostrou (saldos iniciais ou lançamento manual na data do contrato). */
export async function lancarCapitalAction(empresaId: string, input: z.input<typeof schema>): Promise<EstadoForm & { numero?: number; caminho?: string; confirmar?: string }> {
  const user = await requireUser();
  const r = schema.safeParse(input);
  if (!r.success || !z.uuid().safeParse(empresaId).success) return { erro: r.error?.issues[0].message ?? "Empresa inválida." };
  try {
    const res = await db.transaction((tx) => lancarCapital(tx, { empresaId, ...r.data, usuarioId: user.id }));
    if ("confirmar" in res) return { confirmar: res.confirmar };
    revalidatePath(`/e/${empresaId}`, "layout");
    return { ok: true, numero: res.lancamento.numero, caminho: res.caminho };
  } catch (e) {
    const err = e as { message?: string; cause?: { message?: string } };
    return { erro: (err.cause?.message ?? err.message ?? "").replace(/^error:\s*/i, "") || "Erro ao lançar o capital social." };
  }
}
