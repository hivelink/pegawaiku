import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, opendir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { categoryOf, extOf, type NasIndexStats } from "./types";

/**
 * Indeks file NAS — dijalankan pekerja. Membaca folder lewat mount read-only, TIDAK mengubah apa pun di NAS,
 * dan tidak mengirim isi file: yang tersimpan hanya nama, lokasi, ukuran, tanggal, jenis, dan sidik jari isi.
 *
 * Sidik jari dua tahap supaya hemat waktu:
 * - qhash: sha256(ukuran + 64 KiB awal + 64 KiB akhir) untuk semua file. File ≤ 128 KiB dibaca utuh, jadi qhash = isi penuh.
 * - hash : sha256 isi penuh, hanya untuk file yang ukuran + qhash-nya sama dengan file lain (calon kembar).
 */

const EDGE = 64 * 1024;
// _Duplikat = tempat salinan kembar yang dipindah (aksi NAS tahap 2); tidak diindeks agar tidak terhitung kembar lagi
const SKIP_NAMES = new Set(["Thumbs.db", "desktop.ini", ".DS_Store", "node_modules", "lost+found", "_Duplikat"]);
/** folder sistem Synology (@eaDir, #recycle, #snapshot) dan berkas tersembunyi tidak diindeks */
export const skipEntry = (name: string) => name.startsWith("@") || name.startsWith("#") || name.startsWith(".") || SKIP_NAMES.has(name);

export type FileRec = { id?: number; share: string; path: string; size: number; mtime: string | null; qhash: string | null; hash: string | null; dirty: boolean };

export async function quickHash(file: string, size: number): Promise<{ qhash: string; full: boolean }> {
  const h = createHash("sha256").update(String(size)).update("|");
  const fh = await open(file, "r");
  try {
    if (size <= EDGE * 2) {
      const buf = Buffer.alloc(size);
      if (size) await fh.read(buf, 0, size, 0);
      return { qhash: h.update(buf).digest("hex"), full: true };
    }
    const a = Buffer.alloc(EDGE), b = Buffer.alloc(EDGE);
    await fh.read(a, 0, EDGE, 0);
    await fh.read(b, 0, EDGE, size - EDGE);
    return { qhash: h.update(a).update(b).digest("hex"), full: false };
  } finally { await fh.close(); }
}

export function fullHash(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file, { highWaterMark: 1024 * 1024 }).on("data", (c) => h.update(c)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}

/**
 * Telusuri satu shared folder. File yang ukuran & tanggalnya sama dengan indeks lama memakai sidik jari lama (tidak dibaca ulang).
 * Mengembalikan semua file yang ada sekarang.
 */
export async function scanShare(root: string, share: string, known: Map<string, FileRec>, errors: string[]): Promise<Map<string, FileRec>> {
  const out = new Map<string, FileRec>();
  const stack: string[] = [""];
  while (stack.length) {
    const rel = stack.pop()!;
    let dir;
    try { dir = await opendir(join(root, rel)); } catch (e) { if (errors.length < 50) errors.push(`${share}/${rel}: ${(e as Error).message}`); continue; }
    for await (const ent of dir) {
      if (skipEntry(ent.name) || ent.isSymbolicLink()) continue;
      const p = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) { stack.push(p); continue; }
      if (!ent.isFile()) continue;
      try {
        const st = await stat(join(root, p));
        const mtime = new Date(Math.floor(st.mtimeMs / 1000) * 1000).toISOString();
        const old = known.get(p);
        if (old && old.size === st.size && old.mtime && new Date(old.mtime).getTime() === new Date(mtime).getTime() && old.qhash) {
          out.set(p, { ...old, dirty: false });
          continue;
        }
        const q = await quickHash(join(root, p), st.size);
        out.set(p, { id: old?.id, share, path: p, size: st.size, mtime, qhash: q.qhash, hash: q.full ? q.qhash : null, dirty: true });
      } catch (e) { if (errors.length < 50) errors.push(`${share}/${p}: ${(e as Error).message}`); }
    }
  }
  return out;
}

/** Calon kembar: ukuran + qhash sama dengan file lain, dan belum punya hash penuh. */
export function needFullHash(all: FileRec[]): FileRec[] {
  const groups = new Map<string, FileRec[]>();
  for (const r of all) {
    if (!r.qhash || r.size === 0) continue;
    const k = `${r.size}:${r.qhash}`;
    const g = groups.get(k); if (g) g.push(r); else groups.set(k, [r]);
  }
  return [...groups.values()].filter((g) => g.length > 1).flat().filter((r) => !r.hash);
}

type Deps = { sb: SupabaseClient; orgId: string; root: string; shares: string[]; log?: (m: string) => void; signal?: AbortSignal };

async function loadKnown(d: Deps, share: string): Promise<Map<string, FileRec>> {
  const map = new Map<string, FileRec>();
  // Halaman berbasis kunci (path > terakhir) lewat indeks unik (org_id, share, path); offset/range + order id
  // makin lambat seiring tabel membesar dan kena statement timeout di Supabase.
  let last: string | null = null;
  for (;;) {
    let q = d.sb.from("nas_files").select("id,path,size,mtime,qhash,hash").eq("org_id", d.orgId).eq("share", share);
    if (last !== null) q = q.gt("path", last);
    const { data, error } = await q.order("path").limit(1000);
    if (error) throw new Error(`nas_files: ${error.message}`);
    if (data?.length) last = data[data.length - 1].path as string;
    for (const r of data ?? []) map.set(r.path as string, { id: r.id as number, share, path: r.path as string, size: Number(r.size), mtime: r.mtime as string | null, qhash: r.qhash as string | null, hash: r.hash as string | null, dirty: false });
    if (!data || data.length < 1000) break;
  }
  return map;
}

/** Tulis baris yang berubah ke database (per 500) lalu tandai bersih. Dipanggil bertahap supaya kemajuan tidak hilang bila pekerja dimulai ulang. */
async function flush(d: Deps, recs: FileRec[]): Promise<void> {
  const dirty = recs.filter((r) => r.dirty);
  for (let i = 0; i < dirty.length; i += 500) {
    const part = dirty.slice(i, i + 500);
    const rows = part.map((r) => ({
      org_id: d.orgId, share: r.share, path: r.path, name: r.path.split("/").pop()!, ext: extOf(r.path), category: categoryOf(r.path),
      size: r.size, mtime: r.mtime, qhash: r.qhash, hash: r.hash, indexed_at: new Date().toISOString(),
    }));
    const { error } = await d.sb.from("nas_files").upsert(rows, { onConflict: "org_id,share,path" });
    if (error) throw new Error(`nas_files: ${error.message}`);
    for (const r of part) r.dirty = false;
  }
}

/**
 * Satu putaran indeks penuh untuk semua shared folder.
 * Hasil ditulis bertahap: tiap folder langsung setelah dipindai (isi folder tampil di tab NAS lebih dulu), lalu file calon
 * kembar tiap HASH_FLUSH file selesai di-hash. Putaran penuh bisa berjam-jam; restart tidak mengulang dari nol.
 */
const HASH_FLUSH = 200;
export async function indexAll(d: Deps): Promise<NasIndexStats> {
  const started = new Date().toISOString();
  const stats: NasIndexStats = { started_at: started, finished_at: "", shares: {}, added: 0, changed: 0, removed: 0, hashed: 0, errors: [] };
  const all: FileRec[] = [];
  const removed: number[] = [];
  for (const share of d.shares) {
    if (d.signal?.aborted) break;
    // folder tidak ter-mount / tidak terbaca → lewati, jangan anggap semua filenya terhapus
    try { if (!(await stat(join(d.root, share))).isDirectory()) throw new Error("bukan folder"); }
    catch (e) { stats.errors.push(`${share}: tidak terbaca (${(e as Error).message}) — dilewati`); continue; }
    const known = await loadKnown(d, share);
    const errs: string[] = [];
    const now = await scanShare(join(d.root, share), share, known, errs);
    for (const [p, old] of known) if (!now.has(p) && old.id != null) removed.push(old.id);
    let bytes = 0;
    for (const r of now.values()) { all.push(r); bytes += r.size; if (r.dirty) { if (r.id == null) stats.added++; else stats.changed++; } }
    stats.shares[share] = { files: now.size, bytes, errors: errs.length };
    stats.errors.push(...errs.slice(0, 10));
    // tulis folder ini sekarang (tanpa menunggu folder lain / hash penuh), dan hapus yang sudah tidak ada
    await flush(d, [...now.values()]);
    for (let i = 0; i < removed.length; i += 200) {
      const { error } = await d.sb.from("nas_files").delete().eq("org_id", d.orgId).in("id", removed.slice(i, i + 200));
      if (error) throw new Error(`nas_files: ${error.message}`);
    }
    stats.removed += removed.length;
    removed.length = 0;
    d.log?.(`indeks NAS: ${share} — ${now.size} file`);
  }

  const cand = needFullHash(all);
  if (cand.length) d.log?.(`indeks NAS: ${cand.length} file calon kembar akan di-hash penuh`);
  let sinceFlush = 0;
  for (const r of cand) {
    if (d.signal?.aborted) break;
    try { r.hash = await fullHash(join(d.root, r.share, r.path)); r.dirty = true; stats.hashed++; sinceFlush++; }
    catch (e) { if (stats.errors.length < 50) stats.errors.push(`${r.share}/${r.path}: ${(e as Error).message}`); }
    if (sinceFlush >= HASH_FLUSH) { await flush(d, cand); sinceFlush = 0; d.log?.(`indeks NAS: ${stats.hashed}/${cand.length} di-hash`); }
  }
  await flush(d, all);

  stats.finished_at = new Date().toISOString();
  return stats;
}
