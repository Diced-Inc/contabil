"use server";

import { randomBytes } from "node:crypto";
import type { EmailOtpType } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { conferirLinkConvite, contaAuth, convitesPendentes, empresasDoEmail, enviarConvite, marcarSenhaDefinida } from "@/db/acesso";
import { registrarNotificacao } from "@/db/ciclos";
import { emailConfigurado, emailRecuperacaoSenha, enviarEmail } from "@/lib/email";
import { adminClient } from "@/supabase/admin";
import { createClient, destinoPosLogin, requireSessao, vincularConvites } from "@/supabase/server";
import { COOKIE_RECUPERACAO, MINUTOS_RECUPERACAO } from "./recuperacao";

export type Resultado = { erro?: string; ok?: boolean; novoLink?: boolean };

const msgErro = (e: { code?: string; message: string }) =>
  e.code === "same_password" ? "A nova senha deve ser diferente da atual." : e.message;

const comErro = (pathname: string, erro: string) => `${pathname}?${new URLSearchParams({ erro })}`;

function validarNovaSenha(formData: FormData) {
  const password = String(formData.get("nova") ?? "");
  if (password.length < 8) return { erro: "A nova senha precisa ter pelo menos 8 caracteres." };
  if (password !== String(formData.get("confirmar") ?? "")) return { erro: "As senhas não conferem." };
  return { password };
}

export async function entrar(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("senha") ?? "");
  const comNext = (erro: string) => {
    const next = formData.get("next");
    return `/login?${new URLSearchParams({ erro, ...(typeof next === "string" && next ? { next } : {}) })}`;
  };
  if (!email || !password) redirect(comNext("Informe e-mail e senha."));

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) redirect(comNext("E-mail ou senha inválidos."));

  await Promise.all([vincularConvites(data.user), marcarSenhaDefinida(data.user.id)]);
  redirect(await destinoPosLogin(data.user, formData.get("next")));
}

export async function sair() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

/** Abre o convite agora: gera o token do Supabase e já o usa no mesmo request, sem nunca expô-lo numa URL. */
async function sessaoDoConvite(m: string, t: string) {
  const c = await conferirLinkConvite(m, t); // de novo no POST: a senha pode ter sido criada depois do GET
  if ("erro" in c) redirect(comErro("/login", c.erro));
  const admin = adminClient();
  if (!admin) redirect(comErro("/login", "Convites indisponíveis no momento. Avise seu contador."));
  if (c.contaId) {
    // Conta sem senha própria: troca qualquer senha que exista por uma aleatória ANTES do link (trocar depois derruba a
    // sessão). Com o cadastro público do Supabase, alguém poderia ter criado esta conta com uma senha sua, e o link
    // mágico abaixo confirmaria a conta com ela.
    const { error } = await admin.auth.admin.updateUserById(c.contaId, { password: randomBytes(32).toString("base64url") });
    if (error) {
      console.error("[convite] updateUserById:", error.message);
      redirect(comErro("/login", "Não foi possível abrir o convite agora. Tente de novo em instantes."));
    }
  }
  const { data, error } = c.contaId
    ? await admin.auth.admin.generateLink({ type: "magiclink", email: c.email })
    : await admin.auth.admin.generateLink({ type: "invite", email: c.email, options: { data: { display_name: c.nome ?? undefined } } });
  if (error) {
    console.error("[convite] generateLink:", error.message);
    redirect(comErro("/login", "Não foi possível abrir o convite agora. Tente de novo em instantes."));
  }
  const supabase = await createClient();
  return supabase.auth.verifyOtp({ type: data.properties.verification_type as EmailOtpType, token_hash: data.properties.hashed_token });
}

/**
 * POST de /login/confirmar (o GET só mostra o botão, para robôs de e-mail não gastarem o link): troca o convite,
 * o token_hash ou o code (PKCE) por sessão. Convite e recuperação vão para /login/redefinir; outros links entram direto.
 */
export async function confirmarLink(formData: FormData) {
  const campo = (k: string) => String(formData.get(k) ?? "");
  const [m, tokenHash, type, code] = [campo("m"), campo("token_hash"), campo("type") as EmailOtpType, campo("code")];
  const convite = !!m || campo("proximo") === "definir-senha";

  const supabase = await createClient();
  const { data, error } = m
    ? await sessaoDoConvite(m, campo("t"))
    : code
      ? await supabase.auth.exchangeCodeForSession(code) // PKCE de resetPasswordForEmail (sem service role/Resend)
      : tokenHash && type
        ? await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
        : { data: { user: null }, error: new Error("link incompleto") };
  if (error || !data.user) {
    if (error) console.error("[auth] confirmar link:", error.message);
    redirect(comErro("/login/recuperar", "Este link expirou ou já foi usado. Informe seu e-mail para receber um novo."));
  }
  await vincularConvites(data.user);

  const next = campo("next");
  if (!convite && tokenHash && type !== "recovery") redirect(await destinoPosLogin(data.user, next));

  // só quem passou por este link pode definir a senha sem a atual (sessão comum usa "Trocar senha")
  (await cookies()).set(COOKIE_RECUPERACAO, "1", {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: MINUTOS_RECUPERACAO * 60, path: "/login",
  });
  redirect(`/login/redefinir?${new URLSearchParams({ ...(convite ? { convite: "1" } : {}), ...(next ? { next } : {}) })}`);
}

export async function trocarSenha(_: Resultado, formData: FormData): Promise<Resultado> {
  const user = await requireSessao();
  const v = validarNovaSenha(formData);
  if (v.erro) return v;

  const supabase = await createClient();
  const atual = String(formData.get("atual") ?? "");
  const { error: errAtual } = await supabase.auth.signInWithPassword({ email: user.email!, password: atual });
  if (errAtual) return { erro: "Senha atual incorreta." };

  const { error } = await supabase.auth.updateUser({ password: v.password });
  if (error) return { erro: msgErro(error) };
  await marcarSenhaDefinida(user.id);
  return { ok: true };
}

/**
 * "Esqueci minha senha". Sem conta no Auth mas com convite pendente (a conta só nasce no clique do convite),
 * reenvia o convite de cada empresa. Com conta (com ou sem senha), manda o link de recuperação.
 * A resposta na tela é sempre a mesma, para não revelar quem tem conta.
 */
export async function enviarRecuperacao(_: Resultado, formData: FormData): Promise<Resultado> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!email) return { ok: true };
  try {
    const conta = await contaAuth(email);
    if (!conta) {
      for (const p of await convitesPendentes(email)) {
        const r = await enviarConvite(p, p.empresa);
        if (!r.ok) console.error("[auth] reenvio do convite pela recuperação:", p.empresaId, r.aviso ?? r.erro);
      }
      return { ok: true };
    }

    const origin = process.env.NEXT_PUBLIC_SITE_URL || (await headers()).get("origin");
    // Com service role + Resend, o link sai com a nossa marca; senão, o SMTP do Supabase.
    const admin = adminClient();
    if (admin && emailConfigurado()) {
      const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email });
      if (error) {
        console.error("[auth] generateLink recovery:", error.message);
        return { ok: true };
      }
      const next = String(formData.get("next") ?? "");
      const params = new URLSearchParams({ token_hash: data.properties.hashed_token, type: "recovery", ...(next.startsWith("/") ? { next } : {}) });
      const msg = emailRecuperacaoSenha({ link: `${origin}/login/confirmar?${params}` });
      const r = await enviarEmail({ para: email, ...msg });
      if (r.status !== "enviado") console.error("[auth] e-mail de recuperação:", r.status, r.erro);
      // Histórico na tela Clientes de cada empresa em que é cliente (contador não tem empresa: não registra).
      for (const empresaId of await empresasDoEmail(email)) {
        await registrarNotificacao({ empresaId, cicloId: null, tipo: "recuperacao_senha" }, email, msg.assunto, r);
      }
      return { ok: true };
    }
    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${origin}/login/confirmar` });
    if (error) console.error("[auth] resetPasswordForEmail:", error.message);
  } catch (e) {
    console.error("[auth] recuperação:", e);
  }
  return { ok: true };
}

export async function redefinirSenha(_: Resultado, formData: FormData): Promise<Resultado> {
  const user = await requireSessao();
  const jar = await cookies();
  if (!jar.has(COOKIE_RECUPERACAO)) {
    return {
      erro: `O prazo para criar a senha por este link acabou (${MINUTOS_RECUPERACAO} minutos depois do clique). Informe seu e-mail na próxima tela e enviamos um link novo na hora.`,
      novoLink: true,
    };
  }
  const v = validarNovaSenha(formData);
  if (v.erro) return v;

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: v.password });
  if (error) return { erro: msgErro(error) };
  await marcarSenhaDefinida(user.id);
  jar.delete({ name: COOKIE_RECUPERACAO, path: "/login" });
  redirect(await destinoPosLogin(user, formData.get("next")));
}
