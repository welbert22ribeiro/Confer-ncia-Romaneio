-- Conferência de Romaneio — esquema inicial
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null default 'conferente' check (role in ('admin','conferente','consulta')),
  created_at timestamptz not null default now()
);

create table if not exists public.manifests (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  source_file_name text not null,
  source_file_sha256 text,
  imported_by uuid not null references auth.users(id),
  imported_at timestamptz not null default now(),
  item_count integer not null default 0 check (item_count >= 0),
  status text not null default 'aberto' check (status in ('aberto','encerrado','cancelado'))
);

create table if not exists public.manifest_items (
  id uuid primary key default gen_random_uuid(),
  manifest_id uuid not null references public.manifests(id) on delete restrict,
  invoice_number text not null,
  wagon text not null,
  lot text not null,
  weight numeric(12,3) not null check (weight >= 0),
  material_description text not null,
  material_code text not null,
  city text not null,
  source_row integer not null,
  created_at timestamptz not null default now(),
  unique (manifest_id, lot),
  unique (manifest_id, source_row)
);

create index if not exists manifest_items_wagon_idx on public.manifest_items(manifest_id, wagon);
create index if not exists manifest_items_lot_idx on public.manifest_items(manifest_id, lot);

create table if not exists public.conferences (
  id uuid primary key default gen_random_uuid(),
  manifest_item_id uuid not null unique references public.manifest_items(id) on delete restrict,
  status text not null check (status in ('VEIO','NAO_VEIO')),
  storage_address text,
  occurrence text,
  attachment_paths text[] not null default '{}',
  checked_by uuid not null references auth.users(id),
  checked_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint address_required_when_arrived check (
    (status = 'VEIO' and nullif(trim(storage_address), '') is not null)
    or (status = 'NAO_VEIO' and (storage_address is null or trim(storage_address) = ''))
  )
);

create index if not exists conferences_checked_at_idx on public.conferences(checked_at desc);

create table if not exists public.conference_audit (
  id bigint generated always as identity primary key,
  conference_id uuid not null references public.conferences(id) on delete restrict,
  action text not null check (action in ('INSERT','UPDATE')),
  old_data jsonb,
  new_data jsonb not null,
  changed_by uuid not null references auth.users(id),
  changed_at timestamptz not null default now()
);

create or replace function public.touch_conference()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.version := old.version + 1;
  return new;
end;
$$;

create or replace function public.audit_conference_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.conference_audit(conference_id, action, old_data, new_data, changed_by)
  values (
    new.id,
    tg_op,
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    to_jsonb(new),
    auth.uid()
  );
  return new;
end;
$$;

drop trigger if exists conferences_touch_trigger on public.conferences;
create trigger conferences_touch_trigger
before update on public.conferences
for each row execute function public.touch_conference();

drop trigger if exists conferences_audit_trigger on public.conferences;
create trigger conferences_audit_trigger
after insert or update on public.conferences
for each row execute function public.audit_conference_change();

alter table public.profiles enable row level security;
alter table public.manifests enable row level security;
alter table public.manifest_items enable row level security;
alter table public.conferences enable row level security;
alter table public.conference_audit enable row level security;

-- Primeira camada: somente usuários autenticados podem consultar os dados operacionais.
-- Escrita de romaneios/itens deve ser restrita a administradores na camada de autorização
-- antes da publicação. Políticas abaixo permitem leitura aos usuários autenticados.
create policy "profiles_read_authenticated" on public.profiles
for select to authenticated using (true);

create policy "manifests_read_authenticated" on public.manifests
for select to authenticated using (true);

create policy "manifest_items_read_authenticated" on public.manifest_items
for select to authenticated using (true);

create policy "conferences_read_authenticated" on public.conferences
for select to authenticated using (true);

create policy "conference_audit_read_authenticated" on public.conference_audit
for select to authenticated using (true);

-- Não habilitar políticas de escrita genéricas. As políticas de INSERT/UPDATE
-- devem ser adicionadas após definir e testar o fluxo de papéis (admin/conferente/consulta).


create policy "manifests_insert_own" on public.manifests
for insert to authenticated with check (imported_by = auth.uid());

create policy "manifest_items_insert_for_owned_manifest" on public.manifest_items
for insert to authenticated with check (
  exists (select 1 from public.manifests m where m.id = manifest_id and m.imported_by = auth.uid())
);

create policy "conferences_insert_self" on public.conferences
for insert to authenticated with check (checked_by = auth.uid());

create policy "conferences_update_self" on public.conferences
for update to authenticated using (checked_by = auth.uid()) with check (checked_by = auth.uid());
