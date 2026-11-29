-- 0018: NAS tahap 2 — antrean aksi (pindahkan file kembar ke _Duplikat, pindahkan/kelompokkan file, kembalikan, restart container).
-- Alur: Asisten/anggota MENGUSULKAN (status proposed) → owner/admin MENYETUJUI (queued) → pekerja NAS menjalankan (running → done/failed).
-- Owner/admin yang menekan tombol di tab NAS langsung membuat aksi berstatus queued (tombol + konfirmasi = persetujuan).

create table if not exists public.nas_actions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('quarantine_duplicates','move','restore','container_restart')),
  payload jsonb not null default '{}'::jsonb,
  label text not null,
  reason text,
  source text not null default 'web' check (source in ('web','assistant')),
  status text not null default 'proposed' check (status in ('proposed','queued','running','done','failed','rejected')),
  result text,
  log jsonb,                                  -- daftar pemindahan yang benar-benar terjadi: [{from,to}] — dasar tombol Kembalikan
  requested_by uuid references auth.users(id) on delete set null,
  decided_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  finished_at timestamptz
);
create index if not exists nas_actions_queue_idx on public.nas_actions(status, created_at);
create index if not exists nas_actions_org_idx on public.nas_actions(org_id, created_at desc);

alter table public.nas_actions enable row level security;
drop policy if exists "na baca" on public.nas_actions;
create policy "na baca" on public.nas_actions for select using (public.is_org_member(org_id));
-- anggota (termasuk Asisten di chat) hanya boleh MENGUSULKAN; hanya owner/admin yang boleh langsung mengantrekan
drop policy if exists "na usul" on public.nas_actions;
create policy "na usul" on public.nas_actions for insert with check (
  result is null and log is null and finished_at is null and (
    (status = 'proposed' and public.is_org_member(org_id)) or
    (status = 'queued' and public.is_org_admin(org_id))
  ));
-- keputusan: hanya owner/admin, hanya dari proposed ke queued/rejected
drop policy if exists "na putus" on public.nas_actions;
create policy "na putus" on public.nas_actions for update
  using (status = 'proposed' and public.is_org_admin(org_id))
  with check (status in ('queued','rejected') and public.is_org_admin(org_id));

insert into public.tools (key,name,description,category,icon,requires_key,is_available,sort) values
 ('nas_propose','Usulkan Rapikan NAS','Agent mengusulkan pemindahan file (mengelompokkan) atau memindahkan file kembar ke folder _Duplikat. Tidak dijalankan sebelum owner/admin menyetujui di tab NAS.','nas','folder',null,true,198)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category, icon=excluded.icon, requires_key=excluded.requires_key, is_available=excluded.is_available, sort=excluded.sort;
update public.agents set requires_tools = array_append(requires_tools, 'nas_propose')
 where slug in ('arka-asisten-otonom') and not ('nas_propose' = any(requires_tools));

notify pgrst, 'reload schema';
insert into public.schema_migrations (name) values ('0018_nas_actions.sql') on conflict do nothing;
