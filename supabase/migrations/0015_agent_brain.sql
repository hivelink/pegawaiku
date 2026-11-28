-- 0015: "Otak" agent — tingkat berpikir per organisasi + ingatan project bersama antar-agent

alter table public.organizations add column if not exists brain_level text not null default 'standard';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'organizations_brain_level_chk') then
    alter table public.organizations add constraint organizations_brain_level_chk check (brain_level in ('off','standard','deep'));
  end if;
end $$;

create table if not exists public.project_memory (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  kind text not null default 'fakta' check (kind in ('fakta','keputusan','preferensi','pelajaran')),
  title text not null,
  content text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists project_memory_project_idx on public.project_memory (project_id, updated_at desc);

alter table public.project_memory enable row level security;
drop policy if exists "memory anggota" on public.project_memory;
create policy "memory anggota" on public.project_memory for all
  using (public.is_org_member(public.project_org(project_id)))
  with check (public.is_org_member(public.project_org(project_id)));

notify pgrst, 'reload schema';
insert into public.schema_migrations (name) values ('0015_agent_brain.sql') on conflict do nothing;
