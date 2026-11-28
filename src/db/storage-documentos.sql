-- Bucket privado "documentos" (aplicado à mão no Supabase em 13/11/2026).
-- Paths: {empresaId}/{AAAA-MM}/{uuid}-{nome} (extratos do cliente), {empresaId}/{AAAA-MM}/das-{uuid}.pdf (guia do DAS) e
-- {empresaId}/anteriores/anterior-{uuid}-{nome} (relatórios do contador anterior, 28/11/2026: até 20 MB, XLSX/XLS).
-- Upload por URL assinada criada no servidor (service role quando houver; senão o client da sessão, sob estas policies).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documentos', 'documentos', false, 20971520, array[
  'application/x-ofx', 'application/octet-stream', 'text/plain',
  'text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/pdf', 'image/png', 'image/jpeg'
])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "documentos: ler" on storage.objects;
drop policy if exists "documentos: enviar" on storage.objects;
drop policy if exists "documentos: apagar" on storage.objects;

-- CASE garante a ordem: o cast para uuid só roda para objetos do bucket com pasta em formato de uuid.
-- Guias (guia-*.pdf; das-*.pdf é o legado) só o contador lê direto: o cliente baixa pela URL assinada do servidor
-- (service role), que só sai para guia já enviada. Assim o rascunho não vaza pelo Storage. (Reaplicado em 16/11/2026.)
create policy "documentos: ler" on storage.objects for select to authenticated
  using (case when bucket_id = 'documentos' and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.pode_acessar_empresa((storage.foldername(name))[1]::uuid)
      and ((select public.eh_contador()) or storage.filename(name) !~ '^(guia|das|anterior)-')
    else false end);
create policy "documentos: enviar" on storage.objects for insert to authenticated
  with check (case when bucket_id = 'documentos' and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.pode_acessar_empresa((storage.foldername(name))[1]::uuid) else false end);
create policy "documentos: apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'documentos' and (select public.eh_contador()));
