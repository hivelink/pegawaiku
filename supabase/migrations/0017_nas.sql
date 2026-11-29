-- 0017: NAS — indeks file (nama, lokasi, ukuran, sidik jari isi; TANPA isi file) dan status NAS (kesehatan, Docker, penyimpanan).
-- Semua baris ditulis pekerja di NAS dengan service role; anggota organisasi hanya membaca.

create extension if not exists pg_trgm with schema extensions;

create table if not exists public.nas_files (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  share text not null,                 -- shared folder, mis. Photos
  path text not null,                  -- lokasi relatif di dalam shared folder, mis. 2024/Liburan/IMG_0001.jpg
  name text not null,
  ext text not null default '',
  category text not null default 'lainnya',
  size bigint not null default 0,
  mtime timestamptz,
  qhash text,                          -- sidik jari cepat (ukuran + awal + akhir file)
  hash text,                           -- sha256 isi penuh; hanya diisi untuk file yang mungkin kembar
  indexed_at timestamptz not null default now(),
  unique (org_id, share, path)
);
create index if not exists nas_files_hash_idx on public.nas_files(org_id, hash) where hash is not null;
create index if not exists nas_files_cat_idx on public.nas_files(org_id, category);
create index if not exists nas_files_size_idx on public.nas_files(org_id, size desc);
create index if not exists nas_files_name_trgm on public.nas_files using gin (name extensions.gin_trgm_ops);

-- status terakhir per jenis (health = SNMP, docker, storage, index)
create table if not exists public.nas_status (
  org_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('health','docker','storage','index')),
  data jsonb,
  error text,
  checked_at timestamptz not null default now(),
  primary key (org_id, kind)
);

alter table public.nas_files enable row level security;
alter table public.nas_status enable row level security;
drop policy if exists "nf baca" on public.nas_files;
create policy "nf baca" on public.nas_files for select using (public.is_org_member(org_id));
drop policy if exists "nst baca" on public.nas_status;
create policy "nst baca" on public.nas_status for select using (public.is_org_member(org_id));

-- file kembar: isi sama persis (sha256 sama)
create or replace view public.nas_duplicate_groups with (security_invoker = true) as
  select org_id, hash, count(*)::int as copies, max(size) as size, (count(*) - 1) * max(size) as wasted,
         (array_agg(share || '/' || path order by mtime nulls last, path))[1:20] as paths
    from public.nas_files
   where hash is not null and size > 0
   group by org_id, hash
  having count(*) > 1;

-- ringkasan per shared folder dan jenis file
create or replace view public.nas_share_summary with (security_invoker = true) as
  select org_id, share, category, count(*)::int as files, coalesce(sum(size), 0)::bigint as bytes
    from public.nas_files
   group by org_id, share, category;

insert into public.tools (key,name,description,category,icon,requires_key,is_available,sort) values
 ('nas_overview','Ringkasan NAS','Agent membaca kesehatan NAS, container Docker, pemakaian penyimpanan, file kembar, dan komposisi file per folder (dari tab NAS).','nas','server',null,true,196),
 ('nas_search','Cari File NAS','Agent mencari file di NAS berdasarkan nama, jenis, folder, dan ukuran (dari indeks; isi file tidak dibaca).','nas','search',null,true,197)
on conflict (key) do update set name=excluded.name, description=excluded.description, category=excluded.category, icon=excluded.icon, requires_key=excluded.requires_key, is_available=excluded.is_available, sort=excluded.sort;

update public.agents set requires_tools = array_append(requires_tools, 'nas_overview')
 where slug in ('arka-asisten-otonom','satria-network-engineer') and not ('nas_overview' = any(requires_tools));
update public.agents set requires_tools = array_append(requires_tools, 'nas_search')
 where slug in ('arka-asisten-otonom') and not ('nas_search' = any(requires_tools));

notify pgrst, 'reload schema';
insert into public.schema_migrations (name) values ('0017_nas.sql') on conflict do nothing;
