CREATE TABLE "cron_execucoes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rota" text NOT NULL,
	"inicio" timestamp with time zone DEFAULT now() NOT NULL,
	"fim" timestamp with time zone,
	"ok" boolean,
	"resumo" jsonb
);
--> statement-breakpoint
CREATE INDEX "cron_execucoes_rota_idx" ON "cron_execucoes" USING btree ("rota","inicio");--> statement-breakpoint
-- Escrito à mão: RLS sem políticas (o app conecta como postgres), igual às demais tabelas.
ALTER TABLE "cron_execucoes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON "cron_execucoes" FROM anon, authenticated;
