import { readdir, statfs } from "node:fs/promises";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { processNasActions } from "./actions";
import { dockerFetcher, readDocker } from "./docker";
import { indexAll, skipEntry } from "./indexer";
import { readHealth, snmpCfgFromEnv } from "./snmp";
import type { NasStorage, NasVolume } from "./types";

/**
 * Putaran NAS untuk pekerja:
 * - tiap menit  : kesehatan (SNMP), Docker (lewat proxy hanya-baca), dan kapasitas volume → tabel nas_status
 * - tiap N jam  : indeks file folder yang di-mount read-only di NAS_ROOT (default /nas) → tabel nas_files
 * Setiap bagian berdiri sendiri: SNMP belum diatur tidak menghentikan Docker atau indeks.
 */

export type NasLoopDeps = { sb: SupabaseClient; orgId: string; log?: (m: string) => void; env?: NodeJS.ProcessEnv };

/**
 * Simpan status. Bila pembacaan GAGAL (data === undefined) hanya kolom `error` yang diisi: data terakhir yang berhasil dan
 * waktunya tetap utuh, jadi satu SNMP/Docker yang sesekali time-out tidak mengosongkan tab NAS.
 */
async function save(d: NasLoopDeps, kind: string, data: unknown, error: string | null) {
  const row: Record<string, unknown> = { org_id: d.orgId, kind, error };
  if (data !== undefined) { row.data = data; row.checked_at = new Date().toISOString(); }
  const { error: e } = await d.sb.from("nas_status").upsert(row, { onConflict: "org_id,kind" });
  if (e) throw new Error(`nas_status: ${e.message}`);
}

/** Shared folder yang di-mount: subfolder langsung di NAS_ROOT (mis. /nas/Photos). */
export async function mountedShares(root: string): Promise<string[]> {
  try { return (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory() && !skipEntry(e.name)).map((e) => e.name).sort(); }
  catch { return []; }
}

export async function readStorage(root: string, shares: string[]): Promise<NasStorage> {
  const vols = new Map<string, NasVolume>();
  for (const s of shares) {
    try {
      const st = await statfs(join(root, s));
      const total = Number(st.blocks) * Number(st.bsize), free = Number(st.bavail) * Number(st.bsize);
      const key = `${st.type}:${st.blocks}:${st.bsize}`; // folder di volume yang sama berbagi angka yang sama
      const v = vols.get(key); if (v) { v.mounts.push(s); v.free = free; } else vols.set(key, { mounts: [s], total, free });
    } catch { /* folder tidak terbaca: dilaporkan oleh indeks */ }
  }
  return { volumes: [...vols.values()] };
}

export async function statusOnce(d: NasLoopDeps, root: string): Promise<void> {
  const env = d.env ?? process.env;
  const snmpCfg = snmpCfgFromEnv(env);
  const jobs: Promise<void>[] = [];
  jobs.push(snmpCfg
    ? readHealth(snmpCfg).then((h) => save(d, "health", h, null), (e) => save(d, "health", undefined, `SNMP: ${(e as Error).message}`))
    : save(d, "health", null, "SNMP belum diatur (isi NAS_SNMP_HOST dan NAS_SNMP_USER/… di worker/.env)."));
  const proxy = env.DOCKER_PROXY_URL;
  jobs.push(proxy
    ? readDocker(dockerFetcher(proxy)).then((x) => save(d, "docker", x, null), (e) => save(d, "docker", undefined, (e as Error).message))
    : save(d, "docker", null, "docker-proxy belum diatur (DOCKER_PROXY_URL kosong)."));
  jobs.push(mountedShares(root).then((s) => readStorage(root, s)).then((x) => save(d, "storage", x, null), (e) => save(d, "storage", null, (e as Error).message)));
  await Promise.all(jobs);
}

export async function runNasLoop(d: NasLoopDeps, opts: { signal: AbortSignal; statusMs?: number; indexHours?: number; root?: string }): Promise<void> {
  const root = opts.root ?? "/nas";
  const statusMs = Math.max(30_000, opts.statusMs ?? 60_000);
  const indexMs = Math.max(1, opts.indexHours ?? 6) * 3_600_000;
  const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); opts.signal.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true }); });
  let warned = false;

  // indeks berjalan terpisah: putaran pertama bisa berjam-jam dan tidak boleh menahan pemantauan status
  void (async () => {
    await sleep(120_000);
    while (!opts.signal.aborted) {
      const shares = await mountedShares(root);
      if (shares.length) {
        try {
          d.log?.(`indeks NAS mulai: ${shares.join(", ")}`);
          // tanda "sedang berjalan" (finished_at kosong): tab NAS menjelaskan bahwa file kembar menunggu pengecekan isi
          await save(d, "index", { started_at: new Date().toISOString(), finished_at: "", shares: {}, added: 0, changed: 0, removed: 0, hashed: 0, errors: [] }, null).catch(() => {});
          const s = await indexAll({ sb: d.sb, orgId: d.orgId, root, shares, log: d.log, signal: opts.signal });
          await save(d, "index", s, s.errors.length ? `${s.errors.length} file/folder tidak terbaca` : null);
          d.log?.(`indeks NAS selesai: +${s.added} ~${s.changed} -${s.removed}, ${s.hashed} di-hash penuh`);
        } catch (e) {
          d.log?.(`indeks NAS gagal: ${(e as Error).message}`);
          await save(d, "index", null, (e as Error).message).catch(() => {});
        }
      }
      await sleep(indexMs);
    }
  })();

  // aksi yang sudah disetujui (pindah kembar, kelompokkan, kembalikan, restart container): diperiksa tiap 10 detik
  void (async () => {
    let actWarned = false;
    while (!opts.signal.aborted) {
      try {
        const ran = await processNasActions({ sb: d.sb, orgId: d.orgId, root, shares: await mountedShares(root), dockerProxy: (d.env ?? process.env).DOCKER_PROXY_URL, log: d.log });
        if (ran) await statusOnce(d, root).catch(() => {}); // Docker/penyimpanan langsung disegarkan setelah aksi
        actWarned = false;
      } catch (e) {
        const msg = (e as Error).message;
        if (!actWarned) d.log?.(`aksi NAS: ${msg}${/nas_actions/.test(msg) ? " — sudahkah migrasi 0018_nas_actions.sql dijalankan?" : ""}`);
        actWarned = true;
      }
      await sleep(10_000);
    }
  })();

  while (!opts.signal.aborted) {
    try { await statusOnce(d, root); warned = false; }
    catch (e) {
      const msg = (e as Error).message;
      if (!warned) d.log?.(`pemantau NAS: ${msg}${/nas_(status|files)/.test(msg) ? " — sudahkah migrasi 0017_nas.sql dijalankan?" : ""}`);
      warned = true;
    }
    await sleep(statusMs);
  }
}
