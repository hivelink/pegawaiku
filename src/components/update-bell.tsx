"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { CloudDownload } from "lucide-react";

const KEY = "pk_update_check";
const TTL = 15 * 60 * 1000;

/** Ikon notifikasi "pembaruan tersedia" (hanya admin platform). Dicek paling sering 15 menit sekali per tab. */
export function UpdateBell() {
  const [n, setN] = useState(0);
  useEffect(() => {
    let stop = false;
    const read = () => { try { const c = JSON.parse(sessionStorage.getItem(KEY) || "null") as { at: number; n: number } | null; return c && Date.now() - c.at < TTL ? c : null; } catch { return null; } };
    const save = (v: number) => { try { sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), n: v })); } catch { /* abaikan */ } };
    const cached = read();
    if (cached) { const t = setTimeout(() => { if (!stop) setN(cached.n); }, 0); return () => { stop = true; clearTimeout(t); }; }
    fetch("/api/admin/update/remote").then(async (r) => {
      // bukan admin / token belum diatur → tidak ada notifikasi; jangan dicek berulang
      const v = r.ok ? Number(((await r.json()) as { ahead?: number }).ahead ?? 0) : 0;
      save(v); if (!stop) setN(v);
    }).catch(() => {});
    return () => { stop = true; };
  }, []);
  if (n <= 0) return null;
  return (
    <Link href="/app/settings/update#github" aria-label={`${n} pembaruan aplikasi tersedia`} title={`${n} pembaruan aplikasi tersedia — klik untuk memasang`} className="relative rounded-lg p-2 text-emerald-600 hover:bg-slate-100">
      <CloudDownload size={18} />
      <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-emerald-600 px-1 text-[10px] font-bold text-white">{n > 9 ? "9+" : n}</span>
    </Link>
  );
}
