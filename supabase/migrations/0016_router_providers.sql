-- 0016: penyedia router baru (Vercel AI Gateway, Classai Router) — contoh model di katalog.
-- Model lain dipilih langsung dari daftar penyedia di Pengaturan → Model AI (tidak perlu ada di katalog).
insert into public.ai_models (id,provider,name,kind,pricing,price_usd,free_tier,key_provider,notes,sort) values
 ('vercel/anthropic/claude-sonnet-5.5','Vercel AI Gateway','Claude Sonnet 5.5 (via Vercel)','text','$2 / $10 per 1M token',10,false,'vercel','Harga dibaca 28 Nov 2026 dari halaman Vercel. Untuk tugas berat. Uji dulu dengan tombol Uji model.',30),
 ('vercel/google/gemini-3.8-flash','Vercel AI Gateway','Gemini 3.8 Flash (via Vercel)','text','$0.75 / $3.75 per 1M token',3.75,false,'vercel','Harga dibaca 28 Nov 2026 dari halaman Vercel. Uji dulu dengan tombol Uji model.',31)
on conflict (id) do update set provider=excluded.provider, name=excluded.name, kind=excluded.kind, pricing=excluded.pricing, price_usd=excluded.price_usd, free_tier=excluded.free_tier, key_provider=excluded.key_provider, notes=excluded.notes, sort=excluded.sort;

insert into public.schema_migrations (name) values ('0016_router_providers.sql') on conflict do nothing;
