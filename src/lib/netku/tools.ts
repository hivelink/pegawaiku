import type { SupabaseClient } from "@supabase/supabase-js";
import type { NetkuDevice, NetkuRuijie, NetkuSummary } from "./types";

/** Alat Asisten `netku_overview`: membaca tabel netku_status yang diisi pekerja. Hanya membaca. */

type Ctx = { supabase: SupabaseClient; orgId: string };

const notReady = (msg: string) => (/netku_status/.test(msg) ? "Gagal: data NetKu belum terpasang (migrasi 0019_netku.sql belum dijalankan)." : `Gagal: ${msg}`);
const age = (iso: string) => `${Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))} menit lalu`;
const mbps = (b: number | null) => (b == null ? "?" : `${(b / 1e6).toFixed(1)} Mbps`);
const hours = (ts: number | null) => (ts ? `${Math.max(0, Math.round((Date.now() / 1000 - ts) / 3600))} jam lalu` : "?");

function deviceLine(d: NetkuDevice): string {
  const w = d.wifi ? ` · WiFi ${d.wifi.ap} ${d.wifi.band} ${d.wifi.rssi} dBm` : "";
  const flags = [d.online ? "online" : "offline", d.new ? `BARU (pertama terlihat ${hours(d.first_seen)})` : "", d.blocked ? "DIBLOKIR" : "", d.static ? "IP tetap" : ""].filter(Boolean).join(", ");
  return `- ${d.name}${d.nickname && d.nickname !== d.name ? ` (${d.nickname})` : ""} · ${d.ip || "-"} · ${d.vlan || "-"} · ${d.mac} · ${d.vendor || "vendor ?"}${w} · ${flags}`;
}

export async function netkuOverview(input: Record<string, unknown>, ctx: Ctx): Promise<string> {
  const part = String(input.part ?? "ringkasan");
  const q = String(input.query ?? "").trim().toLowerCase();
  const { data: rows, error } = await ctx.supabase.from("netku_status").select("kind,data,error,checked_at").eq("org_id", ctx.orgId);
  if (error) return notReady(error.message);
  const by = new Map((rows ?? []).map((r) => [r.kind as string, r]));
  if (!by.size) return "Belum ada data NetKu. Pekerja di NAS belum terhubung ke NetKu (isi NETKU_URL dan NETKU_TOKEN di worker/.env).";
  const head = (kind: string, title: string) => {
    const r = by.get(kind);
    return `## ${title} (${r ? age(r.checked_at as string) : "belum ada"})${r?.error ? `\n⚠ Tarikan terakhir gagal: ${r.error}${r.data ? " — data di bawah dari tarikan sebelumnya." : ""}` : ""}`;
  };
  const out: string[] = [];

  if (part === "ringkasan" || part === "semua") {
    const s = by.get("ringkasan")?.data as NetkuSummary | null;
    out.push(head("ringkasan", "Ringkasan NetKu"));
    if (s) {
      out.push(`Router ${s.router.identity} (${s.router.board}, RouterOS ${s.router.version}) · uptime ${s.router.uptime} · CPU ${s.router.cpu_pct ?? "?"}% · memori ${s.router.mem_pct ?? "?"}%`);
      if (s.health.length) out.push(`Sensor: ${s.health.map((h) => `${h.name} ${h.value}${h.unit}`).join(", ")}`);
      if (s.wan.length) out.push(`WAN: ${s.wan.map((w) => `${w.name}${w.comment ? ` (${w.comment})` : ""} ${w.disabled ? "dinonaktifkan" : w.running ? `hidup ↓${mbps(w.rx_bps)} ↑${mbps(w.tx_bps)}` : "MATI"}`).join(" · ")}`);
      out.push(`Perangkat: ${s.devices.total ?? "?"} total, ${s.devices.online ?? "?"} online, ${s.devices.new ?? "?"} baru (<24 jam), ${s.devices.blocked ?? "?"} diblokir · Hotspot: ${s.hotspot.active} sesi aktif, ${s.hotspot.vouchers} voucher (${s.hotspot.vouchers_expired} kadaluarsa), ${s.hotspot.accounts} akun`);
    }
  }
  if (part === "ruijie" || part === "semua") {
    const r = by.get("ruijie")?.data as NetkuRuijie | null;
    out.push(head("ruijie", "WiFi Ruijie"));
    if (r && !r.enabled) out.push("Ruijie belum dihubungkan di NetKu.");
    else if (r) {
      if (r.error) out.push(`⚠ ${r.error}`);
      for (const a of r.aps ?? []) out.push(`- AP ${a.name} (${a.model}, ${a.ip}): ${a.online ? "hidup" : "MATI"}, ${a.clients} klien, kanal ${a.channel}, utilisasi ${a.chutil}%`);
      for (const s of r.switches ?? []) out.push(`- Switch ${s.name} (${s.model}, ${s.ip})`);
      const esw = r.esw;
      if (esw && "ports" in esw) out.push(`- Switch ${esw.model} (${esw.ip}) uptime ${esw.uptime}, PoE ${esw.poe_total_w ?? 0} W, port hidup: ${esw.ports.filter((p) => p.up).map((p) => p.port).join(",") || "-"}`);
      else if (esw && "error" in esw) out.push(`- Switch Easy-Smart: ${esw.error}`);
      if (r.clients) {
        out.push(`Klien WiFi: ${r.clients.total} (${Object.entries(r.clients.per_ap).map(([ap, c]) => `${ap}: ${c.total}`).join(", ")})`);
        if (r.clients.weak.length) out.push(`Sinyal lemah (≤ -75 dBm):\n${r.clients.weak.map((c) => `- ${c.name || c.mac} di ${c.ap} ${c.band}: ${c.rssi} dBm`).join("\n")}`);
      }
    }
  }
  if (part === "perangkat" || part === "baru" || part === "semua") {
    const all = (by.get("perangkat")?.data as NetkuDevice[] | null) ?? [];
    let list = part === "baru" ? all.filter((d) => d.new) : all;
    if (q) list = list.filter((d) => [d.name, d.nickname, d.hostname, d.ip, d.mac, d.vendor, d.vlan, d.wifi?.ap ?? ""].join(" ").toLowerCase().includes(q));
    if (input.online_only) list = list.filter((d) => d.online);
    const limit = Math.min(200, Math.max(1, Math.round(Number(input.limit) || 60)));
    out.push(head("perangkat", part === "baru" ? "Perangkat baru (<24 jam)" : "Perangkat di jaringan"));
    out.push(`${list.length} cocok dari ${all.length}${list.length > limit ? ` — ditampilkan ${limit}` : ""}:`);
    out.push(list.slice(0, limit).map(deviceLine).join("\n") || "(tidak ada)");
  }
  return out.join("\n");
}
