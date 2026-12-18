"use client";

import { useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { toast } from "sonner";

export const FALHA_ACAO = "Não deu para concluir agora (conexão ou servidor). O que você preencheu continua aqui: tente de novo.";

/**
 * useTransition que não derruba a tela: se a action lançar (rede caiu, servidor fora), vira toast e o que a pessoa
 * preencheu ou escolheu (arquivos, textos) continua. Sem isso o erro sobe para o error.tsx e a tela some.
 */
export function useAcao() {
  const [pendente, iniciar] = useTransition();
  const rodar = (fn: () => unknown) =>
    iniciar(async () => {
      try {
        await fn();
      } catch (e) {
        unstable_rethrow(e); // redirect()/notFound() seguem para o Next
        console.error(e);
        toast.error(FALHA_ACAO);
      }
    });
  return [pendente, rodar] as const;
}
