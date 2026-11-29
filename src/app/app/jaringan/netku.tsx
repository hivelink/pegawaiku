"use client";

import { useState } from "react";
import { Search, Wifi, Network, ShieldBan, Sparkles, Router } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { NetkuDevice, NetkuRuijie, NetkuStatusRow, NetkuSummary } from "@/lib/netku/types";

/** Bagian NetKu di tab Jaringan (tahap A: hanya membaca). Data ditarik pekerja dari NetKu tiap menit. */

const STALE_MS = 5 * 60_000;
const field = "h-9 rounded-lg border border-border bg-card px-2 text-sm";
const mins = (iso: string, now: number) => Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
const mbps = (b: number | null) => (b == null ? "—" : b >= 1e9 ? `${(b / 1e9).toFixed(2)} Gbps` : `${(b / 1e6).toFixed(1)} Mbps`);
const rssiCls = (r: number) => (r <= -75 ? "text-red-600" : r <= -67 ? "text-amber-600" : "text-emerald-700");
type Filter = "semua" | "online" | "baru" | "diblokir";

/** `now` datang dari server (saat halaman dirender) supaya tampilan tidak bergantung jam browser saat render. */
export function NetkuSection({ rows, now }: { rows: NetkuStatusRow[]; now: number }) {
  const by = new Map(rows.map((r) => [r.kind, r]));
  const s = by.get("ringkasan")?.data as NetkuSummary | null | undefined;
  const devices = (by.get("perangkat")?.data as NetkuDevice[] | null | undefined) ?? [];
  const rj = by.get("ruijie")?.data as NetkuRuijie | null | undefined;
  const newest = rows.reduce((a, r) => (r.checked_at > a ? r.checked_at : a), "");
  const stale = !newest || now - new Date(newest).getTime() > STALE_MS;
  const errors = rows.filter((r) => r.error).map((r) => `${r.kind}: ${r.error}`);

  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("semua");
  const [vlan, setVlan] = useState("");
  const vlans = [...new Set(devices.map((d) => d.vlan).filter(Boolean))].sort();
  const ql = q.trim().toLowerCase();
  const shown = devices.filter((d) =>
      (filter === "semua" || (filter === "online" && d.online) || (filter === "baru" && d.new) || (filter === "diblokir" && d.blocked)) &&
      (!vlan || d.vlan === vlan) &&
      (!ql || [d.name, d.nickname, d.hostname, d.ip, d.mac, d.vendor, d.wifi?.ap ?? ""].join(" ").toLowerCase().includes(ql)));

  if (!rows.length) return null;
  const esw = rj?.esw && "ports" in rj.esw ? rj.esw : null;
  const eswErr = rj?.esw && "error" in rj.esw ? rj.esw.error : null;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="flex items-center gap-2 font-bold"><Router size={18} /> NetKu</h2>
        <span className={`text-xs ${stale ? "text-amber-700" : "text-muted"}`}>{newest ? `diperbarui ${mins(newest, now)} menit lalu` : "belum ada data"}{stale ? " — pekerja tidak sedang menarik data NetKu" : ""}</span>
      </div>
      {errors.length > 0 && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">{errors.map((e) => <div key={e}>{e}</div>)}</div>}

      {s && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["Perangkat online", `${s.devices.online ?? "—"} / ${s.devices.total ?? "—"}`, `${s.devices.new ?? 0} baru · ${s.devices.blocked ?? 0} diblokir`, (s.devices.new ?? 0) > 0 ? "text-amber-600" : ""],
            ...s.wan.slice(0, 2).map((w) => [`WAN ${w.name}${w.comment ? ` · ${w.comment}` : ""}`, w.disabled ? "nonaktif" : w.running ? `↓ ${mbps(w.rx_bps)}` : "MATI", w.running ? `↑ ${mbps(w.tx_bps)}` : "", w.running || w.disabled ? "" : "text-red-600"]),
            ["Hotspot", String(s.hotspot.active), `sesi aktif · ${s.hotspot.vouchers} voucher`, ""],
          ].slice(0, 4).map(([label, value, sub, cls]) => (
            <Card key={label} className="p-4">
              <div className="truncate text-xs font-semibold uppercase tracking-wide text-muted">{label}</div>
              <div className={`mt-1 text-2xl font-extrabold ${cls || "text-primary"}`}>{value}</div>
              <div className="text-xs text-muted">{sub}</div>
            </Card>
          ))}
        </div>
      )}

      {rj?.enabled && (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {(rj.aps ?? []).map((a) => {
            const per = rj.clients?.per_ap[a.name];
            return (
              <Card key={a.sn} className="p-4 text-sm">
                <div className="flex items-center gap-2"><Wifi size={16} className="text-primary" /><b className="truncate">{a.name}</b>
                  <span className="flex items-center gap-1 text-xs font-semibold"><span className={`h-2 w-2 rounded-full ${a.online ? "bg-emerald-500" : "bg-red-500"}`} />{a.online ? "Hidup" : "Mati"}</span></div>
                <div className="text-xs text-muted">{a.model} · {a.ip}</div>
                <div className="mt-2 text-xs">{a.clients} klien{per ? ` (2.4G ${per["2.4G"]} · 5G ${per["5G"]})` : ""} · kanal {a.channel || "—"} · utilisasi {a.chutil || "—"}%</div>
              </Card>
            );
          })}
          {esw && (
            <Card className="p-4 text-sm">
              <div className="flex items-center gap-2"><Network size={16} className="text-primary" /><b>{esw.model}</b><span className="text-xs text-muted">{esw.ip}</span></div>
              <div className="text-xs text-muted">hidup {esw.uptime} · PoE {esw.poe_total_w ?? 0} W</div>
              <div className="mt-2 flex flex-wrap gap-1">{esw.ports.map((p) => (
                <span key={p.port} title={`${p.link}${p.poe ? ` · PoE ${p.poe}` : ""} · VLAN ${p.vlan}`} className={`grid h-7 w-7 place-items-center rounded-md text-[11px] font-bold ${p.up ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-400"}`}>{p.port}</span>
              ))}</div>
            </Card>
          )}
          {eswErr && <Card className="p-4 text-xs text-amber-800">Switch Easy-Smart: {eswErr}</Card>}
          {!!rj.clients?.weak.length && (
            <Card className="p-4 text-sm">
              <b className="text-xs uppercase tracking-wide text-muted">Sinyal WiFi lemah</b>
              <ul className="mt-1 space-y-0.5 text-xs">{rj.clients.weak.map((c) => <li key={c.mac}><span className={`font-semibold ${rssiCls(c.rssi)}`}>{c.rssi} dBm</span> {c.name || c.mac} <span className="text-muted">· {c.ap} {c.band}</span></li>)}</ul>
            </Card>
          )}
        </div>
      )}

      {devices.length > 0 && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
            <label className="relative min-w-0 flex-1 basis-48">
              <Search size={14} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama, IP, MAC, vendor, AP…" className={`${field} w-full pl-7`} />
            </label>
            <select value={vlan} onChange={(e) => setVlan(e.target.value)} className={field} aria-label="VLAN"><option value="">Semua VLAN</option>{vlans.map((v) => <option key={v}>{v}</option>)}</select>
            <div className="flex gap-1 text-xs font-semibold">
              {(["semua", "online", "baru", "diblokir"] as Filter[]).map((f) => (
                <button key={f} type="button" onClick={() => setFilter(f)} className={`rounded-lg border px-2 py-1 capitalize ${filter === f ? "border-primary bg-primary text-white" : "border-border hover:bg-slate-100"}`}>{f}</button>
              ))}
            </div>
          </div>
          <div className="max-h-[32rem] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-card text-left text-xs text-muted"><tr><th className="p-2">Perangkat</th><th className="p-2">IP · VLAN</th><th className="hidden p-2 md:table-cell">MAC · vendor</th><th className="p-2">WiFi</th></tr></thead>
              <tbody className="divide-y divide-border">
                {shown.map((d) => (
                  <tr key={d.mac} className={d.blocked ? "bg-red-50/50" : ""}>
                    <td className="p-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${d.online ? "bg-emerald-500" : "bg-slate-300"}`} title={d.online ? "online" : "offline"} />
                        <b className="break-all">{d.name}</b>
                        {d.new && <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-800"><Sparkles size={10} />BARU</span>}
                        {d.blocked && <span className="inline-flex items-center gap-0.5 rounded bg-red-100 px-1 text-[10px] font-bold text-red-700"><ShieldBan size={10} />DIBLOKIR</span>}
                        {d.reyee && <span className="rounded bg-sky-100 px-1 text-[10px] font-bold text-sky-800">{d.reyee.kind === "ap" ? "AP" : "SWITCH"}</span>}
                      </div>
                      {d.hotspot_user && <div className="text-xs text-muted">hotspot: {d.hotspot_user}</div>}
                    </td>
                    <td className="p-2 text-xs"><div className="font-mono">{d.ip || "—"}{d.static ? " 📌" : ""}</div><div className="text-muted">{d.vlan}</div></td>
                    <td className="hidden p-2 text-xs md:table-cell"><div className="font-mono">{d.mac}</div><div className="text-muted">{d.vendor || "—"}</div></td>
                    <td className="p-2 text-xs">{d.wifi ? <><div>{d.wifi.ap} · {d.wifi.band}</div><div className={rssiCls(Number(d.wifi.rssi))}>{d.wifi.rssi} dBm</div></> : <span className="text-muted">—</span>}</td>
                  </tr>
                ))}
                {!shown.length && <tr><td colSpan={4} className="p-4 text-center text-xs text-muted">Tidak ada perangkat yang cocok.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="border-t border-border p-2 text-xs text-muted">{shown.length} dari {devices.length} perangkat · blokir, nama panggilan, dan IP tetap diatur di NetKu (di jaringan rumah).</div>
        </Card>
      )}
    </section>
  );
}
