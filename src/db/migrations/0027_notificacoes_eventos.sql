-- E-mails de evento (extrato recebido, guia paga, guias disponíveis, convite...) passam a gravar uma linha por envio;
-- a deduplicação (ciclo, tipo, destinatário, dia) fica só para os avisos do cron. Índice novo antes de tirar a constraint.
CREATE UNIQUE INDEX "notificacoes_cron_unico" ON "notificacoes" USING btree ("ciclo_id","tipo","para","data_ref") WHERE tipo in ('pedido_extrato', 'lembrete_extrato', 'lembrete_das');--> statement-breakpoint
ALTER TABLE "notificacoes" DROP CONSTRAINT "notificacoes_ciclo_id_tipo_para_data_ref_unique";
