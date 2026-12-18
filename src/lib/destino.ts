/**
 * Para onde voltar depois do login (?next= posto pelo proxy): só caminho interno, fora de /login, e que o papel abre
 * (cliente só o portal). Normaliza pela URL para barrar "//host", "/\host" e tabs/quebras que o navegador remove.
 */
export function destinoSeguro(next: unknown, papel: "contador" | "cliente"): string | null {
  if (typeof next !== "string" || !next.startsWith("/")) return null;
  let u: URL;
  try {
    u = new URL(next, "http://interno");
  } catch {
    return null;
  }
  // "/.//host" normaliza para pathname "//host", que o navegador lê como outro site
  if (u.origin !== "http://interno" || u.pathname.startsWith("//")) return null;
  const caminho = u.pathname + u.search;
  if (/^\/login(\/|$)/.test(u.pathname) || u.pathname.startsWith("/api/")) return null;
  if (papel === "cliente" && !/^\/portal(\/|$)/.test(u.pathname)) return null;
  return caminho;
}
