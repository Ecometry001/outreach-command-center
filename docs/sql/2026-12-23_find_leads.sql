-- Find leads: one row per search. Creates new objects only; changes no existing data. Safe to run again.
create table if not exists public.lead_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  list_id uuid references public.contact_lists(id) on delete set null,
  niche text not null, keywords text[] not null default '{}', country text not null default '',
  target int not null check (target between 1 and 200),
  status text not null default 'running' check (status in ('running','done','stopped')),
  note text not null default '',
  found int not null default 0, checked int not null default 0, blocked int not null default 0,
  state jsonb not null default '{}', locked_until timestamptz not null default now(),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists lead_searches_user_idx on public.lead_searches(user_id, created_at desc);
create unique index if not exists lead_searches_one_running_idx on public.lead_searches(user_id) where status = 'running';
create table if not exists public.lead_source (id text primary key, blocks jsonb not null, updated_at timestamptz not null default now());
alter table public.lead_searches enable row level security;
alter table public.lead_source enable row level security;
revoke all on public.lead_searches, public.lead_source from public, anon, authenticated;
grant all on public.lead_searches, public.lead_source to service_role;
create index if not exists contacts_user_email_idx on public.contacts(user_id, email);
