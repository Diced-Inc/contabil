import { and, eq, isNull, lt, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { assinarConvite, conferirConvite, VALIDADE_CONVITE_DIAS } from "@/lib/convite-link";
import { emailConvite, enviarEmail } from "@/lib/email";
import { adminClient } from "@/supabase/admin";
import { registrarNotificacao } from "./ciclos";
import { db } from ".";
import { contadores, empresas, membros, senhasDefinidas } from "./schema";

/**
 * "Ativo" = já criou a própria senha (tabela senhas_definidas). Clicar no link não basta: quem fecha a aba antes de
 * criar a senha fica sem como entrar. auth.users.encrypted_password não serve: o Supabase grava uma senha aleatória
 * ao confirmar convite ou link mágico.
 */
const senhaDefinida = sql.raw(`exists (select 1 from senhas_definidas s where s.user_id = u.id)`);

/** Grava que a conta tem senha própria (ao criar a senha pelo link e a cada login com senha). */
export async function marcarSenhaDefinida(userId: string) {
  await db.insert(senhasDefinidas).values({ userId }).onConflictDoNothing();
}

/** Conta no Supabase Auth com este e-mail (null = ainda não existe; o convite só cria no clique). */
export async function contaAuth(email: string) {
  const [u] = await db.execute<{ id: string; temSenha: boolean }>(
    sql`select u.id, ${senhaDefinida} as "temSenha" from auth.users u where lower(u.email) = ${email.trim().toLowerCase()} limit 1`,
  );
  return u ?? null;
}

export async function temSenha(email: string) {
  return !!(await contaAuth(email))?.temSenha;
}

/**
 * Mesma regra de `temSenha`, para listas de membros (coluna `ativo`). Nome da tabela explícito: num select de uma
 * tabela só o Drizzle escreve "email" sem prefixo, e dentro da subconsulta isso viraria u.email.
 */
export const EMAIL_MEMBRO = sql.raw(`"membros"."email"`);
export const membroTemSenha = sql<boolean>`exists (select 1 from auth.users u where lower(u.email) = ${EMAIL_MEMBRO} and ${senhaDefinida})`;

export type EstadoConvite = { erro?: string; ok?: boolean; aviso?: string; link?: string };

const siteUrl = async () => process.env.NEXT_PUBLIC_SITE_URL || (await headers()).get("origin") || "";

/**
 * Manda o convite com o link NOSSO (/login/convite, vale 7 dias) e registra em notificacoes. O token do Supabase
 * (que vence em 1 hora) só é gerado quando a pessoa confirma na página /login/confirmar.
 */
export async function enviarConvite(m: { id: string; email: string; nome: string | null; empresaId: string }, empresa: string): Promise<EstadoConvite> {
  if (!adminClient()) return { aviso: "O cliente foi cadastrado, mas o convite não saiu. Configure SUPABASE_SERVICE_ROLE_KEY para enviar convites." };

  const site = await siteUrl();
  const convidadoEm = new Date();
  await db.update(membros).set({ convidadoEm }).where(eq(membros.id, m.id));
  const link = `${site}/login/convite?${new URLSearchParams({ m: m.id, t: assinarConvite(m.id, convidadoEm) })}`;

  const email = emailConvite({ nome: m.nome, empresa, link });
  const r = await enviarEmail({ para: m.email, ...email });
  await registrarNotificacao({ empresaId: m.empresaId, cicloId: null, tipo: "convite" }, m.email, email.assunto, r);
  if (r.status === "enviado") return { ok: true };
  console.error("[convite] e-mail não enviado:", r.status, r.erro);
  return {
    aviso:
      r.status === "nao_configurado"
        ? `Configure RESEND_API_KEY e EMAIL_FROM para enviar por e-mail. Enquanto isso, copie o link (vale ${VALIDADE_CONVITE_DIAS} dias) e mande ao cliente:`
        : `O e-mail falhou (${r.erro}). Copie o link (vale ${VALIDADE_CONVITE_DIAS} dias) e mande ao cliente:`,
    link,
  };
}

/**
 * Convites ainda sem conta ligada para este e-mail, com o nome da empresa (para reenviar pela tela "Esqueci minha senha").
 * Pula os enviados há menos de 5 min: a tela é pública e cada reenvio troca o link (o anterior para de valer).
 */
export function convitesPendentes(email: string) {
  return db
    .select({ id: membros.id, email: membros.email, nome: membros.nome, empresaId: membros.empresaId, empresa: empresas.razaoSocial })
    .from(membros)
    .innerJoin(empresas, eq(empresas.id, membros.empresaId))
    .where(and(eq(membros.email, email.trim().toLowerCase()), isNull(membros.userId), lt(membros.convidadoEm, sql`now() - interval '5 minutes'`)));
}

/** Empresas em que o e-mail é cliente (para registrar e-mails de conta, como a recuperação de senha). */
export async function empresasDoEmail(email: string) {
  const rs = await db.select({ empresaId: membros.empresaId }).from(membros).where(eq(membros.email, email.trim().toLowerCase()));
  return rs.map((r) => r.empresaId);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Confere o link do convite (/login/convite?m=&t=). Ok só para quem ainda não tem senha: quem já tem entra com ela,
 * e um convite encaminhado não vira login sem senha para quem já tem conta.
 */
export async function conferirLinkConvite(id: string, t: string): Promise<{ erro: string } | { email: string; nome: string | null; contaId: string | null }> {
  const [m] = UUID.test(id)
    ? await db.select({ email: membros.email, nome: membros.nome, convidadoEm: membros.convidadoEm }).from(membros).where(eq(membros.id, id))
    : [];
  if (!m) return { erro: "Convite não encontrado. Peça ao seu contador para reenviar." };
  const conta = await contaAuth(m.email);
  const [contador] = await db.select({ id: contadores.userId }).from(contadores).where(eq(contadores.email, m.email));
  if (contador) return { erro: "Este e-mail é de um contador. Entre com seu e-mail e senha." };
  if (conta?.temSenha) return { erro: "Seu acesso já está ativo. Entre com seu e-mail e senha (ou use \"Esqueci minha senha\")." };

  const c = conferirConvite(id, m.convidadoEm, t);
  if (c !== "ok") {
    return {
      erro: c === "expirado"
        ? "Este convite expirou. Peça um novo em \"Esqueci minha senha\" com o seu e-mail, ou ao seu contador."
        : "Este link de convite não vale mais (um mais novo foi enviado). Use o e-mail mais recente.",
    };
  }
  return { email: m.email, nome: m.nome, contaId: conta?.id ?? null };
}
