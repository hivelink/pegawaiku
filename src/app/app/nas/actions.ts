"use server";

import { revalidatePath } from "next/cache";
import { getContext } from "@/lib/context";
import { logEvent, describeError, isNextSignal } from "@/lib/log";

/**
 * Aksi NAS dari web. Tombol + konfirmasi oleh owner/admin = persetujuan → aksi langsung berstatus queued.
 * Usulan dari Asisten (status proposed) disetujui/ditolak di sini. RLS menegakkan aturan yang sama di database.
 */

function guarded(name: string, fn: (fd: FormData) => Promise<void>) {
  return async (fd: FormData): Promise<void> => {
    try { await fn(fd); }
    catch (e) {
      if (isNextSignal(e)) throw e;
      const { message, detail } = describeError(e);
      await logEvent("error", `action:nas.${name}`, message, detail);
      throw new Error(/nas_actions/.test(message) && /does not exist|schema cache/.test(message) ? "Aksi NAS belum terpasang — jalankan migrasi 0018_nas_actions.sql di Pengaturan → Pembaruan." : `${name} gagal: ${message}`);
    }
  };
}

async function adminCtx() {
  const ctx = await getContext();
  if (!ctx.org) throw new Error("Organisasi tidak ditemukan");
  const { data: me } = await ctx.supabase.from("org_members").select("role").eq("org_id", ctx.org.id).eq("user_id", ctx.user.id).maybeSingle();
  if (!me || !["owner", "admin"].includes(me.role)) throw new Error("Hanya owner/admin organisasi yang bisa mengatur NAS");
  const { count } = await ctx.supabase.from("nas_actions").select("id", { count: "exact", head: true }).eq("org_id", ctx.org.id).in("status", ["queued", "running"]);
  return { ...ctx, org: ctx.org, busy: count ?? 0 };
}
const done = () => revalidatePath("/app/nas");
const HASH = /^[0-9a-f]{64}$/;

async function insert(kind: string, payload: Record<string, unknown>, label: string) {
  const { supabase, org, user, busy } = await adminCtx();
  if (busy >= 5) throw new Error("Masih ada 5 aksi yang menunggu pekerja. Tunggu sampai selesai.");
  const { error } = await supabase.from("nas_actions").insert({ org_id: org.id, kind, payload, label, source: "web", status: "queued", requested_by: user.id, decided_by: user.id, decided_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  done();
}

/** Satu atau banyak kelompok kembar: field "group" berulang, isinya "<hash>|<lokasi yang disimpan>". */
async function _quarantine(fd: FormData) {
  const groups = fd.getAll("group").map(String).slice(0, 100).map((v) => { const i = v.indexOf("|"); return { hash: v.slice(0, i), keep: v.slice(i + 1) }; }).filter((g) => HASH.test(g.hash) && g.keep);
  if (!groups.length) throw new Error("Tidak ada kelompok yang dipilih");
  await insert("quarantine_duplicates", { groups }, groups.length === 1 ? `Pindahkan salinan kembar "${groups[0].keep.split("/").pop()}" ke _Duplikat` : `Pindahkan ${groups.length} kelompok file kembar ke _Duplikat`);
}

async function _restart(fd: FormData) {
  const name = String(fd.get("name") ?? "");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(name)) throw new Error("Nama container tidak valid");
  await insert("container_restart", { name }, `Restart container ${name}`);
}

async function _restore(fd: FormData) {
  const id = String(fd.get("action_id") ?? "");
  const { supabase, org } = await adminCtx();
  const { data: a } = await supabase.from("nas_actions").select("label,status,log").eq("org_id", org.id).eq("id", id).maybeSingle();
  if (!a || a.status !== "done" || !Array.isArray(a.log) || !a.log.length) throw new Error("Aksi ini tidak memindahkan file apa pun");
  await insert("restore", { action_id: id }, `Kembalikan: ${String(a.label).slice(0, 100)}`);
}

async function _decide(fd: FormData) {
  const { supabase, org, user } = await adminCtx();
  const ok = fd.get("decision") === "approve";
  const { data, error } = await supabase.from("nas_actions").update({ status: ok ? "queued" : "rejected", decided_by: user.id, decided_at: new Date().toISOString() })
    .eq("org_id", org.id).eq("id", String(fd.get("id"))).eq("status", "proposed").select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new Error("Usulan sudah diputuskan atau tidak ditemukan");
  done();
}

export const queueQuarantine = guarded("queueQuarantine", _quarantine);
export const queueRestart = guarded("queueRestart", _restart);
export const queueRestore = guarded("queueRestore", _restore);
export const decideAction = guarded("decideAction", _decide);
