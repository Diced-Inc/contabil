"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { contaAuth, enviarConvite, type EstadoConvite } from "@/db/acesso";
import { contadores, membros } from "@/db/schema";
import { getEmpresa } from "@/app/e/[id]/empresa";
import { requireUser } from "@/supabase/server";

const conviteSchema = z.object({
  nome: z.string().trim().max(80, "Use até 80 caracteres.").transform((s) => s || null),
  email: z.preprocess((v) => String(v ?? "").trim().toLowerCase(), z.email("Informe um e-mail válido.")),
});

export async function convidarCliente(empresaId: string, _prev: EstadoConvite, form: FormData): Promise<EstadoConvite> {
  await requireUser();
  const empresa = await getEmpresa(empresaId);
  const r = conviteSchema.safeParse({ nome: form.get("nome") ?? "", email: form.get("email") });
  if (!r.success) return { erro: r.error.issues[0].message };
  const { nome, email } = r.data;

  const [contador] = await db.select({ id: contadores.userId }).from(contadores).where(eq(contadores.email, email));
  if (contador) return { erro: "Esse e-mail é de um contador, que já vê todas as empresas." };

  // Conta com senha (cliente de outra empresa): libera direto, sem convite. Sem senha, segue o convite.
  const conta = await contaAuth(email);
  const ativo = conta?.temSenha ? conta.id : null;
  const [m] = await db
    .insert(membros)
    .values({ empresaId, email, nome, userId: ativo, aceitoEm: ativo ? new Date() : null })
    .onConflictDoNothing()
    .returning({ id: membros.id, email: membros.email, nome: membros.nome, empresaId: membros.empresaId });
  if (!m) return { erro: "Esse e-mail já tem acesso a esta empresa." };
  revalidatePath(`/e/${empresaId}/clientes`);
  if (ativo) return { ok: true, aviso: "Esse e-mail já tem conta: o acesso a esta empresa foi liberado na hora." };

  return enviarConvite(m, empresa.razaoSocial);
}

/** Vale enquanto o cliente não criou a senha (mesmo que já tenha clicado num link antigo). */
export async function reenviarConvite(empresaId: string, membroId: string): Promise<EstadoConvite> {
  await requireUser();
  const empresa = await getEmpresa(empresaId);
  const [m] = await db
    .select({ id: membros.id, email: membros.email, nome: membros.nome, empresaId: membros.empresaId })
    .from(membros)
    .where(and(eq(membros.id, membroId), eq(membros.empresaId, empresaId)));
  if (!m) return { erro: "Cliente não encontrado." };
  if ((await contaAuth(m.email))?.temSenha) return { erro: "Esse cliente já criou a senha e entra normalmente." };
  const r = await enviarConvite(m, empresa.razaoSocial);
  revalidatePath(`/e/${empresaId}/clientes`);
  return r;
}

/** Tira o acesso à empresa (apaga o vínculo). A conta no Supabase Auth continua. */
export async function removerCliente(empresaId: string, membroId: string): Promise<EstadoConvite> {
  await requireUser();
  await db.delete(membros).where(and(eq(membros.id, membroId), eq(membros.empresaId, empresaId)));
  revalidatePath(`/e/${empresaId}/clientes`);
  return { ok: true };
}
