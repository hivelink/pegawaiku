-- 0019: NetKu — data dari aplikasi NetKu di NAS (ringkasan router, inventaris perangkat, Ruijie), ditarik pekerja tiap menit.
-- Tahap A: hanya membaca. Ditulis pekerja dengan service role; anggota organisasi hanya membaca.

create table if not exists public.netku_status (
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('ringkasan','perangkat','ruijie')),
  data jsonb,
  error text,
  checked_at timestamptz not null default now(),
  primary key (org_id, kind)
);

alter table public.netku_status enable row level security;
drop policy if exists "nks baca" on public.netku_status;
create policy "nks baca" on public.netku_status for select using (public.is_org_member(org_id));

insert into public.tools (key,name,description,category,icon,requires_key,is_available,sort) values
 ('netku_overview','Ringkasan NetKu','Agent membaca data NetKu: beban router, trafik WAN, semua perangkat di jaringan (nama, IP, VLAN, vendor, perangkat baru, diblokir), AP/switch Ruijie, dan klien WiFi bersinyal lemah.','jaringan','globe',null,true,196)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category, icon=excluded.icon, requires_key=excluded.requires_key, is_available=excluded.is_available, sort=excluded.sort;

update public.agents set requires_tools = array_append(requires_tools, 'netku_overview')
 where slug in ('arka-asisten-otonom','satria-network-engineer') and not ('netku_overview' = any(requires_tools));

notify pgrst, 'reload schema';
insert into public.schema_migrations (name) values ('0019_netku.sql') on conflict do nothing;
