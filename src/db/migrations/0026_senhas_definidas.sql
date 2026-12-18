CREATE TABLE "senhas_definidas" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"definida_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Escrito à mão: FK para auth.users, RLS sem políticas (o app conecta como postgres), igual às demais tabelas.
ALTER TABLE "senhas_definidas" ADD CONSTRAINT "senhas_definidas_user_id_auth_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade;--> statement-breakpoint
ALTER TABLE "senhas_definidas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON "senhas_definidas" FROM anon, authenticated;--> statement-breakpoint
-- Contas que já existiam e entraram: não há como saber se criaram a senha (o Supabase grava uma aleatória ao
-- confirmar o convite), então valem como definidas, como antes desta mudança. Daqui em diante só conta quem cria.
INSERT INTO "senhas_definidas" ("user_id")
SELECT "id" FROM "auth"."users" WHERE "email_confirmed_at" IS NOT NULL AND coalesce("encrypted_password", '') <> ''
ON CONFLICT DO NOTHING;
