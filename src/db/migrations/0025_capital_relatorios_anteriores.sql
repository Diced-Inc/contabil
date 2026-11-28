CREATE TABLE "relatorios_anteriores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"exercicio" integer NOT NULL,
	"tipo" text NOT NULL,
	"path" text NOT NULL,
	"nome" text NOT NULL,
	"mime" text NOT NULL,
	"tamanho" integer NOT NULL,
	"contador_anterior" text,
	"crc" text,
	"observacao" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "relatorios_anteriores_path_unique" UNIQUE("path")
);
--> statement-breakpoint
ALTER TABLE "empresas" ADD COLUMN "capital_subscrito" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "empresas" ADD COLUMN "capital_integralizado" numeric(15, 2);--> statement-breakpoint
ALTER TABLE "empresas" ADD COLUMN "capital_data" date;--> statement-breakpoint
ALTER TABLE "relatorios_anteriores" ADD CONSTRAINT "relatorios_anteriores_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "relatorios_anteriores_empresa_idx" ON "relatorios_anteriores" USING btree ("empresa_id","exercicio");--> statement-breakpoint
-- RLS sem políticas, como as demais tabelas (o app conecta como postgres).
ALTER TABLE "relatorios_anteriores" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON "relatorios_anteriores" FROM anon, authenticated;
