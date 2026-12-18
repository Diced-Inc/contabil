import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Link de convite nosso (/login/convite?m=&t=), independente da validade dos links do Supabase (1 hora):
 * o token do Supabase só é gerado no clique. A assinatura cobre o id do convite e a data do envio,
 * então reenviar (nova data) invalida o link anterior.
 */
export const VALIDADE_CONVITE_DIAS = 7;
const VALIDADE_MS = VALIDADE_CONVITE_DIAS * 24 * 60 * 60 * 1000;

function segredo() {
  const s = process.env.CONVITE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!s) throw new Error("Defina CONVITE_SECRET ou SUPABASE_SERVICE_ROLE_KEY para assinar convites.");
  return s;
}

export function assinarConvite(membroId: string, convidadoEm: Date) {
  return createHmac("sha256", segredo()).update(`${membroId}.${convidadoEm.getTime()}`).digest("base64url");
}

export type ConferenciaConvite = "ok" | "invalido" | "expirado";

export function conferirConvite(membroId: string, convidadoEm: Date | null, assinatura: string, agora = Date.now()): ConferenciaConvite {
  if (!convidadoEm || !assinatura) return "invalido";
  const esperado = Buffer.from(assinarConvite(membroId, convidadoEm));
  const recebido = Buffer.from(assinatura);
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return "invalido";
  return agora - convidadoEm.getTime() > VALIDADE_MS ? "expirado" : "ok";
}
