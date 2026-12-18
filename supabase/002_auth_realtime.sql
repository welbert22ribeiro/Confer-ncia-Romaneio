-- Migração incremental: autenticação, perfis, permissões e atualização em tempo real.
-- Execute depois de supabase/schema.sql no SQL Editor do Supabase.

-- Cria automaticamente o perfil de cada usuário autenticado.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      split_part(coalesce(new.email, 'usuario'), '@', 1)
    ),
    'conferente'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Função auxiliar para consultar o papel sem recursão nas políticas de profiles.
create or replace function public.current_app_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid()
$$;

-- Remove as políticas iniciais mais permissivas e instala regras por papel.
drop policy if exists "profiles_read_authenticated" on public.profiles;
drop policy if exists "manifests_read_authenticated" on public.manifests;
drop policy if exists "manifest_items_read_authenticated" on public.manifest_items;
drop policy if exists "conferences_read_authenticated" on public.conferences;
drop policy if exists "conference_audit_read_authenticated" on public.conference_audit;
drop policy if exists "manifests_insert_own" on public.manifests;
drop policy if exists "manifest_items_insert_for_owned_manifest" on public.manifest_items;
drop policy if exists "conferences_insert_self" on public.conferences;
drop policy if exists "conferences_update_self" on public.conferences;
drop policy if exists "profiles_read_self_or_admin" on public.profiles;
drop policy if exists "conference_audit_read_admin" on public.conference_audit;
drop policy if exists "manifests_insert_admin" on public.manifests;
drop policy if exists "manifest_items_insert_admin" on public.manifest_items;
drop policy if exists "conferences_insert_conferente" on public.conferences;
drop policy if exists "conferences_update_owner_or_admin" on public.conferences;

create policy "profiles_read_self_or_admin" on public.profiles
for select to authenticated
using (id = auth.uid() or public.current_app_role() = 'admin');

create policy "manifests_read_authenticated" on public.manifests
for select to authenticated using (public.current_app_role() in ('admin','conferente','consulta'));

create policy "manifest_items_read_authenticated" on public.manifest_items
for select to authenticated using (public.current_app_role() in ('admin','conferente','consulta'));

create policy "conferences_read_authenticated" on public.conferences
for select to authenticated using (public.current_app_role() in ('admin','conferente','consulta'));

create policy "conference_audit_read_admin" on public.conference_audit
for select to authenticated
using (public.current_app_role() = 'admin');

create policy "manifests_insert_admin" on public.manifests
for insert to authenticated
with check (public.current_app_role() = 'admin' and imported_by = auth.uid());

create policy "manifest_items_insert_admin" on public.manifest_items
for insert to authenticated
with check (
  public.current_app_role() = 'admin'
  and exists (
    select 1 from public.manifests m
    where m.id = manifest_id and m.imported_by = auth.uid()
  )
);

create policy "conferences_insert_conferente" on public.conferences
for insert to authenticated
with check (
  public.current_app_role() in ('admin', 'conferente')
  and checked_by = auth.uid()
);

create policy "conferences_update_owner_or_admin" on public.conferences
for update to authenticated
using (checked_by = auth.uid() or public.current_app_role() = 'admin')
with check (
  checked_by = auth.uid()
  or public.current_app_role() = 'admin'
);

-- Publica as tabelas operacionais no Realtime, se ainda não estiverem publicadas.
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'conferences'
  ) then
    alter publication supabase_realtime add table public.conferences;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'manifest_items'
  ) then
    alter publication supabase_realtime add table public.manifest_items;
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'manifests'
  ) then
    alter publication supabase_realtime add table public.manifests;
  end if;
end;
$$;


-- Importação transacional: romaneio e seus lotes são gravados juntos ou não são gravados.
create or replace function public.import_manifest(
  p_title text,
  p_source_file_name text,
  p_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_manifest_id uuid;
  v_count integer;
begin
  if auth.uid() is null then
    raise exception 'É necessário estar autenticado.';
  end if;
  if public.current_app_role() is distinct from 'admin' then
    raise exception 'Somente administradores podem importar romaneios.';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'O romaneio não contém lotes válidos.';
  end if;

  v_count := jsonb_array_length(p_items);

  insert into public.manifests(title, source_file_name, imported_by, item_count)
  values (p_title, p_source_file_name, auth.uid(), v_count)
  returning id into v_manifest_id;

  insert into public.manifest_items(
    manifest_id, invoice_number, wagon, lot, weight,
    material_description, material_code, city, source_row
  )
  select
    v_manifest_id, x.invoice_number, x.wagon, x.lot, x.weight,
    x.material_description, x.material_code, x.city, x.source_row
  from jsonb_to_recordset(p_items) as x(
    invoice_number text,
    wagon text,
    lot text,
    weight numeric,
    material_description text,
    material_code text,
    city text,
    source_row integer
  );

  return v_manifest_id;
end;
$$;

revoke execute on function public.import_manifest(text, text, jsonb) from public, anon;
grant execute on function public.import_manifest(text, text, jsonb) to authenticated;


-- Usa o relógio do banco para registrar a data/hora de cada conferência e correção.
create or replace function public.touch_conference()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  new.checked_at := now();
  new.version := old.version + 1;
  return new;
end;
$$;

-- Impede alterações diretas na estrutura dos romaneios e protege campos de auditoria.
revoke insert, update, delete on public.manifests, public.manifest_items from authenticated, anon;
revoke insert, update, delete on public.profiles, public.conference_audit from authenticated, anon;
revoke insert, update on public.conferences from authenticated;
grant insert (manifest_item_id,status,storage_address,occurrence,checked_by) on public.conferences to authenticated;
grant update (status,storage_address,occurrence,checked_by) on public.conferences to authenticated;
