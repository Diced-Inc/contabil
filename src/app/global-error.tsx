"use client";

import "./globals.css";
import { ErroTela } from "@/components/erro-tela";

/** Erro no próprio layout raiz: substitui o documento inteiro, por isso tem html/body. */
export default function GlobalError(props: { error: unknown; retry: () => void }) {
  return (
    <html lang="pt-BR">
      <body className="flex min-h-svh flex-col bg-muted/60 font-sans antialiased">
        <title>DB Contador</title>
        <ErroTela {...props} />
      </body>
    </html>
  );
}
