import type { SupabaseClient } from "@supabase/supabase-js";
import { CATEGORY_LABEL, type NasCategory, type NasDocker, type NasHealth, type NasIndexStats, type NasStorage } from "./types";

/** Alat Asisten untuk NAS (hanya membaca tabel yang diisi pekerja). Dipakai di chat maupun mode otonom. */

type Ctx = { supabase: SupabaseClient; orgId: string; userId?: string | null };

export function fmtBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const u = ["B", "KB", "MB", "GB", "TB", "PB"]; let i = 0, v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}
const notReady = (msg: string) => (/nas_(status|files|duplicate|share)/.test(msg) ? "Gagal: tab NAS belum terpasang (migrasi 0017_nas.sql belum dijalankan)." : `Gagal: ${msg}`);
const age = (iso: string) => `${Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))} menit lalu`;

export async function nasOverview(input: Record<string, unknown>, ctx: Ctx): Promise<string> {
  const part = String(input.part ?? "semua");
  const want = (p: string) => part === "semua" || part === p;
  const { data: rows, error } = await ctx.supabase.from("nas_status").select("kind,data,error,checked_at").eq("org_id", ctx.orgId);
  if (error) return notReady(error.message);
  const by = new Map((rows ?? []).map((r) => [r.kind as string, r]));
  if (!by.size) return "Belum ada data NAS. Pekerja di NAS belum mengirim status (fitur NAS perlu dipasang di pekerja).";
  const out: string[] = [];

  if (want("kesehatan")) {
    const r = by.get("health"), h = r?.data as NasHealth | null;
    if (!h) out.push(`## Kesehatan\n${r?.error ?? "belum ada data"}`);
    else {
      out.push(`## Kesehatan (${age(r!.checked_at as string)})\n${h.model} · DSM ${h.version} · sistem ${h.system_ok === false ? "BERMASALAH" : "normal"} · suhu ${h.temp ?? "?"}°C · CPU ${h.cpu ?? "?"}% · memori bebas ${fmtBytes(h.mem_avail)} dari ${fmtBytes(h.mem_total)}${h.fan_ok === false ? " · KIPAS BERMASALAH" : ""}${h.power_ok === false ? " · DAYA BERMASALAH" : ""}${h.upgrade ? ` · ${h.upgrade}` : ""}`);
      if (h.disks.length) out.push(`Disk:\n${h.disks.map((d) => `- ${d.id} ${d.model}: ${d.status}${d.temp != null ? `, ${d.temp}°C` : ""}${d.ok ? "" : " ⚠"}`).join("\n")}`);
      if (h.raids.length) out.push(`Volume/RAID:\n${h.raids.map((v) => `- ${v.name}: ${v.status}${v.total ? `, terpakai ${fmtBytes((v.total ?? 0) - (v.free ?? 0))} dari ${fmtBytes(v.total)}` : ""}${v.ok ? "" : " ⚠"}`).join("\n")}`);
    }
  }
  if (want("docker")) {
    const r = by.get("docker"), dk = r?.data as NasDocker | null;
    if (!dk) out.push(`## Docker\n${r?.error ?? "belum ada data"}`);
    else out.push(`## Docker ${dk.version} (${age(r!.checked_at as string)})\n${dk.containers.map((c) => `- ${c.name}: ${c.state}${c.health ? ` (${c.health})` : ""} · ${c.status}${c.cpu != null ? ` · CPU ${c.cpu}%` : ""}${c.mem != null ? ` · mem ${fmtBytes(c.mem)}` : ""}${c.restarts ? ` · restart ${c.restarts}x` : ""}`).join("\n")}`);
  }
  if (want("penyimpanan")) {
    const st = by.get("storage")?.data as NasStorage | null, ix = by.get("index")?.data as NasIndexStats | null;
    if (st?.volumes.length) out.push(`## Penyimpanan\n${st.volumes.map((v) => `- Volume (${v.mounts.join(", ")}): terpakai ${fmtBytes(v.total - v.free)} dari ${fmtBytes(v.total)}, sisa ${fmtBytes(v.free)}`).join("\n")}`);
    const { data: sum } = await ctx.supabase.from("nas_share_summary").select("share,category,files,bytes").eq("org_id", ctx.orgId);
    if (sum?.length) {
      const per = new Map<string, { files: number; bytes: number; cats: string[] }>();
      for (const s of sum) {
        const p = per.get(s.share as string) ?? { files: 0, bytes: 0, cats: [] };
        p.files += Number(s.files); p.bytes += Number(s.bytes); p.cats.push(`${CATEGORY_LABEL[s.category as NasCategory] ?? s.category} ${s.files} (${fmtBytes(Number(s.bytes))})`);
        per.set(s.share as string, p);
      }
      out.push(`Isi per folder (indeks ${ix?.finished_at ? `selesai ${ix.finished_at.slice(0, 16).replace("T", " ")} UTC` : "belum selesai"}):\n${[...per].map(([k, v]) => `- ${k}: ${v.files} file, ${fmtBytes(v.bytes)} — ${v.cats.join(", ")}`).join("\n")}`);
    } else out.push("Indeks file belum ada (putaran pertama bisa memakan beberapa jam).");
  }
  if (want("kembar")) {
    const { data: dup, error: dErr } = await ctx.supabase.from("nas_duplicate_groups").select("copies,size,wasted,paths").eq("org_id", ctx.orgId).order("wasted", { ascending: false }).limit(15);
    if (dErr) out.push(notReady(dErr.message));
    else if (!dup?.length) out.push("## File kembar\nTidak ada (atau indeks belum selesai).");
    else {
      const total = dup.reduce((a, g) => a + Number(g.wasted), 0);
      out.push(`## File kembar (15 terbesar, bisa hemat ≥ ${fmtBytes(total)})\n${dup.map((g) => `- ${g.copies} salinan × ${fmtBytes(Number(g.size))}: ${(g.paths as string[]).slice(0, 4).join(" | ")}`).join("\n")}`);
    }
  }
  return out.join("\n\n");
}

export async function nasSearch(input: Record<string, unknown>, ctx: Ctx): Promise<string> {
  const limit = Math.min(100, Math.max(1, Math.round(Number(input.limit) || 30)));
  let q = ctx.supabase.from("nas_files").select("share,path,size,mtime,category").eq("org_id", ctx.orgId);
  const text = String(input.query ?? "").trim().replace(/[%_\\]/g, (c) => `\\${c}`).slice(0, 100);
  if (text) q = q.ilike("name", `%${text}%`);
  if (input.category) q = q.eq("category", String(input.category));
  if (input.share) q = q.eq("share", String(input.share));
  if (Number(input.min_size_mb) > 0) q = q.gte("size", Math.round(Number(input.min_size_mb) * 1024 * 1024));
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(input.modified_after ?? ""))) q = q.gte("mtime", String(input.modified_after));
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(input.modified_before ?? ""))) q = q.lt("mtime", String(input.modified_before));
  const sort = String(input.sort ?? "terbaru");
  q = sort === "terbesar" ? q.order("size", { ascending: false }) : sort === "nama" ? q.order("name") : q.order("mtime", { ascending: false, nullsFirst: false });
  const { data, error } = await q.limit(limit);
  if (error) return notReady(error.message);
  if (!data?.length) return "Tidak ada file yang cocok (atau indeks belum selesai).";
  return `${data.length} file:\n${data.map((f) => `- ${f.share}/${f.path} · ${fmtBytes(Number(f.size))} · ${String(f.mtime ?? "").slice(0, 10)}`).join("\n")}`;
}

/**
 * Usulkan aksi merapikan NAS. TIDAK menjalankan apa pun: membuat aksi berstatus "proposed" yang harus disetujui
 * owner/admin di tab NAS, lalu dijalankan pekerja. Tidak ada file yang dihapus; semua pemindahan bisa dikembalikan.
 */
export async function nasPropose(input: Record<string, unknown>, ctx: Ctx): Promise<string> {
  const kind = String(input.kind ?? "");
  const title = String(input.title ?? "").trim().slice(0, 120);
  const reason = input.reason ? String(input.reason).slice(0, 600) : null;
  if (title.length < 4) return "Gagal: beri judul usulan yang jelas.";
  const { count } = await ctx.supabase.from("nas_actions").select("id", { count: "exact", head: true }).eq("org_id", ctx.orgId).eq("status", "proposed");
  if ((count ?? 0) >= 10) return "Gagal: sudah ada 10 usulan NAS yang belum diputuskan user. Jangan menambah usulan.";

  let payload: Record<string, unknown>, summary: string;
  if (kind === "kembar") {
    const want = Array.isArray(input.hashes) ? (input.hashes as unknown[]).map(String).filter((h) => /^[0-9a-f]{64}$/.test(h)) : [];
    let q = ctx.supabase.from("nas_duplicate_groups").select("hash,copies,size,wasted,paths").eq("org_id", ctx.orgId);
    q = want.length ? q.in("hash", want.slice(0, 100)) : q.order("wasted", { ascending: false }).limit(Math.min(100, Math.max(1, Math.round(Number(input.max_groups) || 20))));
    const { data, error } = await q;
    if (error) return notReady(error.message);
    if (!data?.length) return "Tidak ada file kembar untuk diusulkan (atau indeks belum selesai).";
    // yang disimpan: salinan tertua (urutan pertama di view); sisanya dipindah ke _Duplikat di folder masing-masing
    payload = { groups: data.map((g) => ({ hash: g.hash, keep: (g.paths as string[])[0] })) };
    const total = data.reduce((a, g) => a + Number(g.wasted), 0);
    summary = `${data.length} kelompok kembar, ±${fmtBytes(total)} dipindah ke _Duplikat (salinan tertua tetap di tempat)`;
  } else if (kind === "kelompokkan") {
    const moves = (Array.isArray(input.moves) ? input.moves : []).map((m) => ({ from: String((m as Record<string, unknown>)?.from ?? "").replace(/^\/+/, ""), to: String((m as Record<string, unknown>)?.to ?? "").replace(/^\/+/, "") }));
    if (!moves.length) return "Gagal: daftar moves kosong. Tulis tiap file sebagai {from: 'Folder/lokasi/lama.jpg', to: 'Folder/lokasi/baru.jpg'}.";
    if (moves.length > 500) return "Gagal: maksimal 500 file per usulan. Pecah menjadi beberapa usulan.";
    const bad = moves.filter((m) => !m.from.includes("/") || !m.to.includes("/") || /(^|\/)\.\.(\/|$)/.test(m.from + "/" + m.to));
    if (bad.length) return `Gagal: lokasi tidak valid, mis. ${bad[0].from} → ${bad[0].to}. Format: NamaFolder/sub/berkas.ext`;
    // pastikan sumber memang ada di indeks (mencegah usulan berdasarkan tebakan)
    const missing: string[] = [];
    for (let i = 0; i < moves.length; i += 100) {
      const chunk = moves.slice(i, i + 100);
      const ors = chunk.map((m) => { const [s, ...r] = m.from.split("/"); return `and(share.eq.${JSON.stringify(s)},path.eq.${JSON.stringify(r.join("/"))})`; }).join(",");
      const { data } = await ctx.supabase.from("nas_files").select("share,path").eq("org_id", ctx.orgId).or(ors);
      const have = new Set((data ?? []).map((r) => `${r.share}/${r.path}`));
      for (const m of chunk) if (!have.has(m.from)) missing.push(m.from);
    }
    if (missing.length) return `Gagal: ${missing.length} file sumber tidak ada di indeks, mis. ${missing.slice(0, 3).join(", ")}. Pakai nas_search untuk lokasi yang tepat.`;
    payload = { moves };
    summary = `${moves.length} file dipindah, mis. ${moves[0].from} → ${moves[0].to}`;
  } else return "Gagal: kind harus 'kembar' atau 'kelompokkan'.";

  const { error } = await ctx.supabase.from("nas_actions").insert({
    org_id: ctx.orgId, kind: kind === "kembar" ? "quarantine_duplicates" : "move", payload, label: title, reason, source: "assistant", status: "proposed", requested_by: ctx.userId ?? null,
  });
  if (error) return /nas_actions/.test(error.message) ? "Gagal: aksi NAS belum terpasang (migrasi 0018_nas_actions.sql)." : `Gagal: ${error.message}`;
  return `Usulan "${title}" dibuat: ${summary}. BELUM dijalankan — owner/admin perlu menyetujuinya di tab NAS → Aksi. Tidak ada file yang dihapus dan semuanya bisa dikembalikan.`;
}
