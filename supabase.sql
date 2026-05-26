create table if not exists public.life_journal_vaults (
  id text primary key,
  salt text not null,
  verifier_salt text not null,
  verifier_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.life_journal_entries (
  id uuid primary key,
  vault_id text not null references public.life_journal_vaults(id) on delete cascade,
  owner_key text not null,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  iv text not null,
  data text not null,
  synced_at timestamptz not null default now()
);

create index if not exists life_journal_entries_lookup
  on public.life_journal_entries (vault_id, owner_key, updated_at_ms desc);

grant usage on schema public to anon;
grant select, insert on public.life_journal_vaults to anon;
grant select, insert, update, delete on public.life_journal_entries to anon;

alter table public.life_journal_vaults enable row level security;
alter table public.life_journal_entries enable row level security;

create or replace function public.life_journal_owner_key()
returns text
language sql
stable
as $$
  select nullif(current_setting('request.headers', true), '')::json ->> 'x-life-journal-owner';
$$;

drop policy if exists "life journal vault read" on public.life_journal_vaults;
drop policy if exists "life journal vault create" on public.life_journal_vaults;
drop policy if exists "life journal entries read" on public.life_journal_entries;
drop policy if exists "life journal entries create" on public.life_journal_entries;
drop policy if exists "life journal entries update" on public.life_journal_entries;
drop policy if exists "life journal entries delete" on public.life_journal_entries;

create policy "life journal vault read"
  on public.life_journal_vaults for select
  using (true);

create policy "life journal vault create"
  on public.life_journal_vaults for insert
  with check (true);

create policy "life journal entries read"
  on public.life_journal_entries for select
  using (owner_key = public.life_journal_owner_key());

create policy "life journal entries create"
  on public.life_journal_entries for insert
  with check (owner_key = public.life_journal_owner_key());

create policy "life journal entries update"
  on public.life_journal_entries for update
  using (owner_key = public.life_journal_owner_key())
  with check (owner_key = public.life_journal_owner_key());

create policy "life journal entries delete"
  on public.life_journal_entries for delete
  using (owner_key = public.life_journal_owner_key());
