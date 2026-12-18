import { beforeAll, describe, expect, it } from "vitest";
import { assinarConvite, conferirConvite } from "./convite-link";

beforeAll(() => {
  process.env.CONVITE_SECRET = "segredo-de-teste";
});

describe("link de convite assinado", () => {
  const id = "convite-exemplo-1";
  const enviado = new Date("2026-12-17T16:50:18.845Z");

  it("vale logo depois e ainda 3h20 depois (o caso que expirava no Supabase)", () => {
    const t = assinarConvite(id, enviado);
    expect(conferirConvite(id, enviado, t, enviado.getTime() + 1000)).toBe("ok");
    expect(conferirConvite(id, enviado, t, enviado.getTime() + 200 * 60_000)).toBe("ok");
  });

  it("expira depois de 7 dias", () => {
    const t = assinarConvite(id, enviado);
    expect(conferirConvite(id, enviado, t, enviado.getTime() + 8 * 24 * 3600_000)).toBe("expirado");
  });

  it("reenvio (nova data) invalida o link anterior", () => {
    const antigo = assinarConvite(id, enviado);
    expect(conferirConvite(id, new Date(enviado.getTime() + 60_000), antigo)).toBe("invalido");
  });

  it("assinatura adulterada, de outro convite ou sem data é inválida", () => {
    const t = assinarConvite(id, enviado);
    expect(conferirConvite(id, enviado, t.slice(0, -1) + (t.endsWith("A") ? "B" : "A"))).toBe("invalido");
    expect(conferirConvite("outro-id", enviado, t)).toBe("invalido");
    expect(conferirConvite(id, null, t)).toBe("invalido");
    expect(conferirConvite(id, enviado, "")).toBe("invalido");
  });
});
