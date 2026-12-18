import { describe, expect, it } from "vitest";
import { destinoSeguro } from "./destino";

describe("destinoSeguro", () => {
  it("aceita caminho interno com busca", () => {
    expect(destinoSeguro("/e/abc/fechamento?ciclo=2026-11", "contador")).toBe("/e/abc/fechamento?ciclo=2026-11");
    expect(destinoSeguro("/portal/abc", "cliente")).toBe("/portal/abc");
  });
  it("recusa outro site, inclusive disfarçado", () => {
    for (const n of ["//evil.com", "/\\evil.com", "/\t/evil.com", "https://evil.com", "evil.com", "javascript:alert(1)", "/%2F%2Fevil.com/x"]) {
      const d = destinoSeguro(n, "contador");
      expect(d === null || (d.startsWith("/") && !d.startsWith("//"))).toBe(true);
    }
    expect(destinoSeguro("//evil.com", "contador")).toBeNull();
    expect(destinoSeguro("/.//evil.com", "contador")).toBeNull();
    expect(destinoSeguro("/x/..//evil.com", "contador")).toBeNull();
    expect(destinoSeguro("/%2e//evil.com", "contador")).toBeNull();
    expect(destinoSeguro("/\\evil.com", "contador")).toBeNull();
    expect(destinoSeguro("/\t/evil.com", "contador")).toBeNull();
  });
  it("recusa /login e /api", () => {
    expect(destinoSeguro("/login", "contador")).toBeNull();
    expect(destinoSeguro("/login/redefinir", "contador")).toBeNull();
    expect(destinoSeguro("/api/cron/avisos", "contador")).toBeNull();
  });
  it("cliente só abre o portal", () => {
    expect(destinoSeguro("/e/abc", "cliente")).toBeNull();
    expect(destinoSeguro("/portalx", "cliente")).toBeNull();
    expect(destinoSeguro("/", "cliente")).toBeNull();
  });
  it("vazio ou inválido", () => {
    expect(destinoSeguro(undefined, "contador")).toBeNull();
    expect(destinoSeguro("", "contador")).toBeNull();
  });
});
