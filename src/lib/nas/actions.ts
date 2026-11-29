import { copyFile, lstat, mkdir, rename, unlink } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fullHash, skipEntry } from "./indexer";
import { categoryOf, extOf } from "./types";

/**
 * Aksi NAS tahap 2 — dijalankan pekerja setelah owner/admin menyetujui (tabel nas_actions berstatus queued).
 * Prinsip keselamatan:
 * - Tidak ada yang DIHAPUS. File kembar dipindah ke <folder>/_Duplikat/… dan semua pemindahan dicatat agar bisa dikembalikan.
 * - Tidak pernah menimpa file: tujuan yang sudah ada → nama diberi akhiran, atau langkah itu dilewati.
 * - Lokasi diperiksa ketat: harus di dalam shared folder yang di-mount, tanpa "..", tanpa symlink, tanpa folder sistem.
 * - Sebelum memindah salinan kembar, isi kedua file dihitung ulang (sha256) dan harus sama persis.
 */

export const QUARANTINE_DIR = "_Duplikat";
export type Move = { from: string; to: string };
export type NasAction = { id: string; org_id: string; kind: string; payload: Record<string, unknown>; status: string; created_at: string };
export type ActionDeps = { sb: SupabaseClient; orgId: string; root: string; shares: string[]; dockerProxy?: string; log?: (m: string) => void };
type Outcome = { result: string; log: Move[] };

const MAX_MOVES = 500, MAX_GROUPS = 100;
/** container yang tidak boleh direstart dari web (pekerja sendiri: ia akan mati di tengah tugas) */
const NO_RESTART = new Set(["pegawaiku-asisten"]);

/** "Photos/2024/a.jpg" → { share, rel, abs }. Melempar error untuk lokasi yang tidak aman. */
export function resolveNasPath(root: string, shares: string[], p: string): { share: string; rel: string; abs: string } {
  const clean = String(p ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = clean.split("/");
  const share = parts.shift() ?? "";
  if (!shares.includes(share)) throw new Error(`Folder "${share}" tidak dikenal (tersedia: ${shares.join(", ")}).`);
  if (!parts.length || parts.some((x) => !x || x === "." || x === ".." || x.includes("\0"))) throw new Error(`Lokasi tidak valid: ${p}`);
  if (parts.some((x, i) => skipEntry(x) && !(i === 0 && x === QUARANTINE_DIR))) throw new Error(`Lokasi berisi folder sistem/tersembunyi: ${p}`);
  const base = resolve(root, share), abs = resolve(base, ...parts);
  if (!abs.startsWith(base + sep)) throw new Error(`Lokasi keluar dari folder ${share}: ${p}`);
  return { share, rel: parts.join("/"), abs };
}

async function exists(p: string) { try { await lstat(p); return true; } catch { return false; } }
async function regularFile(p: string) { const s = await lstat(p); if (s.isSymbolicLink() || !s.isFile()) throw new Error("bukan file biasa"); return s; }

/** Nama tujuan yang belum dipakai: "a.jpg" → "a (2).jpg" → "a (3).jpg" … */
async function freeName(abs: string): Promise<string> {
  if (!(await exists(abs))) return abs;
  const dot = abs.lastIndexOf("."), slash = abs.lastIndexOf("/");
  const [stem, ext] = dot > slash + 1 ? [abs.slice(0, dot), abs.slice(dot)] : [abs, ""];
  for (let i = 2; i < 1000; i++) { const c = `${stem} (${i})${ext}`; if (!(await exists(c))) return c; }
  throw new Error("terlalu banyak nama serupa di tujuan");
}

/** Pindahkan satu file tanpa menimpa. Lintas mount (EXDEV) → salin, cek ukuran, lalu hapus sumber. */
export async function moveFile(src: string, dst: string): Promise<void> {
  const st = await regularFile(src);
  if (await exists(dst)) throw new Error("tujuan sudah ada");
  await mkdir(dirname(dst), { recursive: true });
  try { await rename(src, dst); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    await copyFile(src, dst, 1 /* COPYFILE_EXCL */);
    if ((await lstat(dst)).size !== st.size) { await unlink(dst).catch(() => {}); throw new Error("salinan tidak utuh"); }
    await unlink(src);
  }
}

const rel = (root: string, abs: string) => abs.slice(resolve(root).length + 1).split(sep).join("/");

async function quarantine(d: ActionDeps, payload: Record<string, unknown>): Promise<Outcome> {
  const groups = (Array.isArray(payload.groups) ? payload.groups : []).slice(0, MAX_GROUPS) as { hash?: string; keep?: string }[];
  if (!groups.length) throw new Error("Tidak ada kelompok file kembar.");
  const log: Move[] = [], skipped: string[] = [];
  let saved = 0;
  for (const g of groups) {
    const hash = String(g.hash ?? "");
    if (!/^[0-9a-f]{64}$/.test(hash)) { skipped.push("sidik jari tidak valid"); continue; }
    const { data: rows, error } = await d.sb.from("nas_files").select("id,share,path,size").eq("org_id", d.orgId).eq("hash", hash);
    if (error) throw new Error(`nas_files: ${error.message}`);
    const keep = (rows ?? []).find((r) => `${r.share}/${r.path}` === g.keep) ?? (rows ?? [])[0];
    if (!keep || (rows ?? []).length < 2) { skipped.push(`${g.keep ?? hash.slice(0, 8)}: tidak kembar lagi`); continue; }
    let keepHash: string;
    try { const k = resolveNasPath(d.root, d.shares, `${keep.share}/${keep.path}`); await regularFile(k.abs); keepHash = await fullHash(k.abs); }
    catch (e) { skipped.push(`${keep.share}/${keep.path}: file yang disimpan tidak terbaca (${(e as Error).message}) — kelompok dilewati`); continue; }
    if (keepHash !== hash) { skipped.push(`${keep.share}/${keep.path}: isinya sudah berubah — kelompok dilewati`); continue; }
    for (const r of rows ?? []) {
      if (r.id === keep.id) continue;
      const label = `${r.share}/${r.path}`;
      try {
        const src = resolveNasPath(d.root, d.shares, label);
        if (src.rel.startsWith(`${QUARANTINE_DIR}/`)) { skipped.push(`${label}: sudah di ${QUARANTINE_DIR}`); continue; }
        await regularFile(src.abs);
        if ((await fullHash(src.abs)) !== keepHash) { skipped.push(`${label}: isinya berbeda`); continue; }
        const dst = await freeName(resolve(d.root, src.share, QUARANTINE_DIR, ...src.rel.split("/")));
        await moveFile(src.abs, dst);
        log.push({ from: label, to: rel(d.root, dst) });
        saved += Number(r.size) || 0;
        await d.sb.from("nas_files").delete().eq("id", r.id); // folder _Duplikat tidak diindeks
      } catch (e) { skipped.push(`${label}: ${(e as Error).message}`); }
    }
  }
  const mb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
  return { log, result: `${log.length} salinan dipindah ke ${QUARANTINE_DIR} (±${mb(saved)}).${skipped.length ? ` ${skipped.length} dilewati: ${skipped.slice(0, 5).join("; ")}${skipped.length > 5 ? "; …" : ""}` : ""}` };
}

async function moveMany(d: ActionDeps, moves: Move[]): Promise<Outcome> {
  if (!moves.length) throw new Error("Daftar pemindahan kosong.");
  if (moves.length > MAX_MOVES) throw new Error(`Maksimal ${MAX_MOVES} file per aksi.`);
  const log: Move[] = [], skipped: string[] = [];
  for (const m of moves) {
    try {
      const a = resolveNasPath(d.root, d.shares, m.from), b = resolveNasPath(d.root, d.shares, m.to);
      if (a.abs === b.abs) continue;
      await moveFile(a.abs, b.abs);
      const to = `${b.share}/${b.rel}`;
      log.push({ from: `${a.share}/${a.rel}`, to });
      const name = b.rel.split("/").pop()!;
      await d.sb.from("nas_files").update({ share: b.share, path: b.rel, name, ext: extOf(name), category: categoryOf(name) }).eq("org_id", d.orgId).eq("share", a.share).eq("path", a.rel);
    } catch (e) { skipped.push(`${m.from}: ${(e as Error).message}`); }
  }
  return { log, result: `${log.length} dari ${moves.length} file dipindah.${skipped.length ? ` ${skipped.length} dilewati: ${skipped.slice(0, 5).join("; ")}${skipped.length > 5 ? "; …" : ""}` : ""}` };
}

async function restore(d: ActionDeps, payload: Record<string, unknown>): Promise<Outcome> {
  const id = String(payload.action_id ?? "");
  const { data: a } = await d.sb.from("nas_actions").select("id,kind,status,log").eq("org_id", d.orgId).eq("id", id).maybeSingle();
  if (!a || a.status !== "done" || !Array.isArray(a.log) || !a.log.length) throw new Error("Aksi yang akan dikembalikan tidak ditemukan atau tidak memindahkan apa pun.");
  const { data: prev } = await d.sb.from("nas_actions").select("id").eq("org_id", d.orgId).eq("kind", "restore").eq("status", "done").contains("payload", { action_id: id });
  if (prev?.length) throw new Error("Aksi ini sudah pernah dikembalikan.");
  const back = (a.log as Move[]).map((m) => ({ from: m.to, to: m.from })).reverse();
  const out = await moveMany(d, back);
  return { log: out.log, result: `Dikembalikan: ${out.result}` };
}

async function restartContainer(d: ActionDeps, payload: Record<string, unknown>): Promise<Outcome> {
  const name = String(payload.name ?? "");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name)) throw new Error("Nama container tidak valid.");
  if (NO_RESTART.has(name)) throw new Error(`${name} adalah pekerja ini sendiri — restart lewat Container Manager.`);
  if (!d.dockerProxy) throw new Error("docker-proxy belum diatur.");
  let r: Response;
  try { r = await fetch(`${d.dockerProxy.replace(/\/$/, "")}/containers/${encodeURIComponent(name)}/restart?t=10`, { method: "POST", signal: AbortSignal.timeout(60_000) }); }
  catch (e) { throw new Error(`docker-proxy tidak bisa dijangkau (${(e as Error).message})`); }
  if (r.status === 403) throw new Error("docker-proxy menolak restart (aktifkan ALLOW_RESTARTS=1 pada layanan docker-proxy).");
  if (r.status === 404) throw new Error(`Container ${name} tidak ditemukan.`);
  if (!r.ok) throw new Error(`Docker HTTP ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return { log: [], result: `Container ${name} dimulai ulang.` };
}

export async function executeAction(d: ActionDeps, a: Pick<NasAction, "kind" | "payload">): Promise<Outcome> {
  switch (a.kind) {
    case "quarantine_duplicates": return quarantine(d, a.payload);
    case "move": return moveMany(d, (Array.isArray(a.payload.moves) ? a.payload.moves : []).map((m: Move) => ({ from: String(m?.from ?? ""), to: String(m?.to ?? "") })));
    case "restore": return restore(d, a.payload);
    case "container_restart": return restartContainer(d, a.payload);
  }
  throw new Error(`Jenis aksi "${a.kind}" tidak dikenal.`);
}

/** Ambil dan jalankan aksi yang sudah disetujui. Mengembalikan jumlah yang dijalankan. */
export async function processNasActions(d: ActionDeps): Promise<number> {
  const { data: rows, error } = await d.sb.from("nas_actions").select("id,org_id,kind,payload,status,created_at").eq("org_id", d.orgId).eq("status", "queued").order("created_at").limit(3);
  if (error) throw new Error(`nas_actions: ${error.message}`);
  let ran = 0;
  for (const a of (rows ?? []) as NasAction[]) {
    const { data: got } = await d.sb.from("nas_actions").update({ status: "running" }).eq("id", a.id).eq("status", "queued").select("id");
    if (!got?.length) continue;
    let status: "done" | "failed" = "done", result = "", log: Move[] | null = null;
    try {
      const age = Date.now() - new Date(a.created_at).getTime();
      if (a.kind === "container_restart" ? age > 15 * 60_000 : age > 7 * 24 * 3_600_000) throw new Error("Aksi kedaluwarsa — tidak dijalankan. Ajukan ulang bila masih perlu.");
      const out = await executeAction(d, a);
      result = out.result; log = out.log.length ? out.log : null;
    } catch (e) { status = "failed"; result = (e as Error).message; }
    await d.sb.from("nas_actions").update({ status, result: result.slice(0, 1000), log, finished_at: new Date().toISOString() }).eq("id", a.id);
    d.log?.(`aksi NAS ${a.kind}: ${status} — ${result.slice(0, 120)}`);
    ran++;
  }
  return ran;
}
