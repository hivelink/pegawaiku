import type { SupabaseClient } from "@supabase/supabase-js";
import { NETKU_KINDS, type NetkuKind } from "./types";

/**
 * Penarik data NetKu untuk pekerja di NAS (tahap A: HANYA MEMBACA).
 * Tiap menit: GET /api/v1/{ringkasan,perangkat,ruijie} → tabel netku_status (satu baris per jenis).
 * NetKu tidak dibuka ke internet; hanya pekerja (di jaringan rumah) yang memanggilnya.
 */

export type NetkuCfg = { url: string; token: string };
export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
export type NetkuLoopDeps = { sb: SupabaseClient; orgId: string; cfg: NetkuCfg; fetcher?: Fetcher; log?: (m: string) => void };

export function netkuCfgFromEnv(env: Record<string, string | undefined>): NetkuCfg | null {
  const url = (env.NETKU_URL ?? "").trim().replace(/\/+$/, "");
  const token = (env.NETKU_TOKEN ?? "").trim();
  if (!url || !token) return null;
  return { url, token };
}

export class NetkuError extends Error {
  constructor(message: string, readonly status?: number, readonly code?: string) { super(message); }
}

/** Panggil satu endpoint /api/v1 dan kembalikan `data`. Melempar NetkuError dengan pesan yang bisa dibaca manusia. */
export async function netkuGet<T = unknown>(cfg: NetkuCfg, path: string, fetcher: Fetcher = fetch, timeoutMs = 45_000): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(`${cfg.url}/api/v1/${path}`, { headers: { Authorization: `Bearer ${cfg.token}`, Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new NetkuError(`NetKu tidak terjangkau di ${cfg.url}: ${(e as Error).message}`);
  }
  let body: { ok?: boolean; data?: T; error?: { code?: string; message?: string } } | null = null;
  try { body = await res.json(); } catch { /* bukan JSON: NetKu lama atau alamat salah */ }
  if (res.ok && body?.ok) return body.data as T;
  if (res.status === 404 && !body?.error) throw new NetkuError(`NetKu di ${cfg.url} belum punya API v1 — perbarui NetKu ke versi 1.10.0 atau lebih baru.`, 404);
  if (res.status === 401) throw new NetkuError("Token NetKu ditolak — buat token baru di NetKu → Pengaturan → API, lalu isi NETKU_TOKEN di worker/.env.", 401, body?.error?.code);
  throw new NetkuError(body?.error?.message ? `NetKu: ${body.error.message}` : `NetKu menjawab HTTP ${res.status}`, res.status, body?.error?.code);
}

async function save(d: NetkuLoopDeps, kind: NetkuKind, data: unknown, error: string | null) {
  // gagal sementara: data terakhir tetap disimpan (error diisi) supaya tab Jaringan tidak kosong
  const row: Record<string, unknown> = { org_id: d.orgId, kind, error, checked_at: new Date().toISOString() };
  if (data !== undefined) row.data = data;
  const { error: e } = await d.sb.from("netku_status").upsert(row, { onConflict: "org_id,kind" });
  if (e) throw new Error(`netku_status: ${e.message}`);
}

export async function netkuOnce(d: NetkuLoopDeps): Promise<{ ok: number; failed: number }> {
  let ok = 0, failed = 0;
  // berurutan, bukan paralel: ketiganya bertanya ke router yang sama
  for (const kind of NETKU_KINDS) {
    try { await save(d, kind, await netkuGet(d.cfg, kind, d.fetcher), null); ok++; }
    catch (e) {
      if (/netku_status/.test((e as Error).message)) throw e;
      failed++;
      await save(d, kind, undefined, (e as Error).message);
    }
  }
  return { ok, failed };
}

export async function runNetkuLoop(d: NetkuLoopDeps, opts: { signal: AbortSignal; everyMs?: number }): Promise<void> {
  const everyMs = Math.max(30_000, opts.everyMs ?? 60_000);
  const sleep = (ms: number) => new Promise<void>((r) => { const t = setTimeout(r, ms); opts.signal.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true }); });
  let last = "";
  while (!opts.signal.aborted) {
    let msg: string;
    try {
      const r = await netkuOnce(d);
      msg = r.failed ? `NetKu: ${r.failed} dari ${NETKU_KINDS.length} data gagal ditarik` : "NetKu: terhubung";
    } catch (e) {
      const m = (e as Error).message;
      msg = `NetKu: ${m}${/netku_status/.test(m) ? " — sudahkah migrasi 0019_netku.sql dijalankan?" : ""}`;
    }
    if (msg !== last) d.log?.(msg); // catat hanya saat keadaan berubah
    last = msg;
    await sleep(everyMs);
  }
}
