"use client";

import { useEffect } from "react";
import { RotateCw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Tela de erro das fronteiras error.tsx: mensagem amigável e "Tentar de novo" (refaz a busca no servidor). */
export function ErroTela({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border bg-card p-8 text-center shadow-card">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-lg bg-warning-soft text-warning">
          <TriangleAlert className="size-5" />
        </div>
        <h1 className="font-display text-xl font-semibold">Algo deu errado nesta tela</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Pode ter sido uma falha passageira de conexão. Nada do que você já tinha salvo foi perdido. Tente de novo; se continuar, avise o seu contador.
        </p>
        <Button size="lg" className="mt-6" onClick={() => retry()}>
          <RotateCw />
          Tentar de novo
        </Button>
        {digest && <p className="mt-4 text-xs text-muted-foreground">Código do erro: {digest}</p>}
      </div>
    </main>
  );
}
