import Link from "next/link";
import { Server, HardDrive, Thermometer, Boxes, Search, Copy, FolderTree, AlertTriangle, Sparkles, RotateCcw, Check, X, Undo2, ListChecks, FolderInput } from "lucide-react";
import { Card } from "@/components/ui/card";
import { FormPending } from "@/components/ui/form-pending";
import { ConfirmButton } from "../jaringan/confirm";
import { askArka, decideAction, queueQuarantine, queueRestart, queueRestore } from "./actions";
import { Bot, Send } from "lucide-react";
import { fmtBytes } from "@/lib/nas/tools";
import { CATEGORY_LABEL, type NasCategory, type NasDocker, type NasHealth, type NasIndexStats, type NasStatusRow, type NasStorage } from "@/lib/nas/types";
import { AutoRefresh } from "../asisten/live";

export type ShareSum = { share: string; category: string; files: number; bytes: number };
export type DupGroup = { hash: string; copies: number; size: number; wasted: number; paths: string[] };
export type FoundFile = { id: number; share: string; path: string; name: string; category: string; size: number; mtime: string | null };
export type NasActionRow = {
  id: string; kind: string; payload: { groups?: { hash: string; keep: string }[]; moves?: { from: string; to: string }[]; name?: string; action_id?: string };
  label: string; reason: string | null; source: string; status: string; result: string | null; log: { from: string; to: string }[] | null; created_at: string; finished_at: string | null;
};

const btn = "inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs font-semibold hover:bg-slate-100";
const ACT_BADGE: Record<string, [string, string]> = {
  proposed: ["Menunggu persetujuan", "bg-amber-100 text-amber-800"], queued: ["Antre", "bg-slate-100 text-slate-700"], running: ["Berjalan", "bg-sky-100 text-sky-800"],
  done: ["Selesai", "bg-emerald-100 text-emerald-700"], failed: ["Gagal", "bg-red-100 text-red-700"], rejected: ["Ditolak", "bg-slate-100 text-slate-500"],
};
export type ChatItem = { id: string; ask: string; at: string; status: string; answer: string | null; error: string | null; runId: string | null };
const RUN_TXT: Record<string, string> = { queued: "Menunggu pekerja di NAS…", running: "Arka sedang bekerja…", waiting_approval: "Menunggu keputusan Anda di menu Asisten", done: "", failed: "Gagal", cancelled: "Dibatalkan" };
const SUGGEST = ["Cek kesehatan NAS dan container yang bermasalah", "Usulkan cara merapikan file kembar terbesar", "Kelompokkan foto di Photos per tahun dan bulan", "Folder mana yang paling boros ruang dan kenapa?"];

function ArkaChat({ chat }: { chat: ChatItem[] }) {
  return (
    <Card className="space-y-3 p-4 text-sm">
      {chat.length === 0 ? (
        <p className="text-muted">Minta Arka memeriksa atau merapikan NAS. Arka membaca data tab ini lewat pekerja di NAS; pemindahan file selalu muncul dulu sebagai usulan di bagian Aksi.</p>
      ) : (
        <div className="max-h-[28rem] space-y-3 overflow-y-auto pr-1">
          {chat.map((c) => (
            <div key={c.id} className="space-y-1.5">
              <div className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-accent px-3 py-2 text-white">{c.ask}</div>
              <div className="flex max-w-[92%] gap-2">
                <Bot size={18} className="mt-1 shrink-0 text-primary" />
                <div className={`whitespace-pre-wrap rounded-2xl rounded-bl-sm px-3 py-2 ${c.status === "failed" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-800"}`}>
                  {c.answer ?? (c.status === "failed" ? `Gagal: ${c.error ?? "tanpa keterangan"}` : RUN_TXT[c.status] ?? c.status)}
                  {c.status === "waiting_approval" && <> — <Link href="/app/asisten" className="font-semibold underline">buka Asisten</Link></>}
                  <span className="mt-1 block text-[11px] text-muted">{when(c.at)}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <form action={askArka} className="space-y-2">
        <textarea name="message" required minLength={4} maxLength={2000} rows={2} placeholder="Mis. usulkan cara merapikan folder Photos, atau cek kenapa container netku sering restart"
          className="w-full resize-y rounded-lg border border-border bg-card p-2 text-sm" />
        <div className="flex flex-wrap items-center gap-2">
          {SUGGEST.map((s) => <button key={s} name="message" value={s} formNoValidate className="rounded-full border border-border px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-100">{s}</button>)}
          <button className="ml-auto inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-sky-600"><FormPending size={14} /><Send size={14} /> Kirim ke Arka</button>
        </div>
      </form>
    </Card>
  );
}

/** container yang tidak bisa direstart dari web (pekerja sendiri) */
const NO_RESTART = new Set(["pegawaiku-asisten"]);

const field = "h-9 rounded-lg border border-border bg-card px-2 text-sm";
const STALE_MS = 5 * 60_000;
const when = (iso: string | null | undefined) => { if (!iso) return "—"; try { return new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return iso.slice(0, 16); } };
const fresh = (iso: string | undefined) => !!iso && Date.now() - new Date(iso).getTime() < STALE_MS;
const CATS = Object.keys(CATEGORY_LABEL) as NasCategory[];
const CAT_COLOR: Record<string, string> = { foto: "bg-sky-500", video: "bg-violet-500", musik: "bg-pink-500", dokumen: "bg-emerald-500", arsip: "bg-amber-500", kode: "bg-slate-600", lainnya: "bg-slate-300" };

function Dot({ ok }: { ok: boolean | null | undefined }) {
  return <span className={`mr-1 inline-block h-2 w-2 rounded-full ${ok == null ? "bg-slate-300" : ok ? "bg-emerald-500" : "bg-red-500"}`} />;
}
function Stat({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <Card className="p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</div>
      <div className={`mt-1 text-2xl font-extrabold ${warn ? "text-red-600" : "text-primary"}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </Card>
  );
}
function Missing({ text }: { text: string | null | undefined }) {
  return <Card className="p-4 text-sm text-muted">{text ?? "Belum ada data dari pekerja."}</Card>;
}

/** Usulan sederhana: jenis file yang "nyasar" di folder yang didominasi jenis lain. Asisten bisa memberi usulan yang lebih lengkap. */
function strays(summary: ShareSum[]) {
  const per = new Map<string, ShareSum[]>();
  for (const s of summary) per.set(s.share, [...(per.get(s.share) ?? []), s]);
  const out: { share: string; main: string; cat: string; files: number; bytes: number }[] = [];
  for (const [share, rows] of per) {
    const total = rows.reduce((a, r) => a + Number(r.bytes), 0);
    const main = [...rows].sort((a, b) => Number(b.bytes) - Number(a.bytes))[0];
    if (!main || total === 0 || Number(main.bytes) / total < 0.6 || main.category === "lainnya") continue;
    for (const r of rows) if (r !== main && r.category !== "lainnya" && Number(r.files) >= 5) out.push({ share, main: main.category, cat: r.category, files: Number(r.files), bytes: Number(r.bytes) });
  }
  return out.sort((a, b) => b.bytes - a.bytes).slice(0, 12);
}

function ActionsPanel({ actions, isAdmin }: { actions: NasActionRow[]; isAdmin: boolean }) {
  const restored = new Set(actions.filter((a) => a.kind === "restore" && a.status !== "failed" && a.status !== "rejected").map((a) => a.payload.action_id));
  return (
    <Card className="divide-y divide-border text-sm">
      {actions.map((a) => {
        const [txt, cls] = ACT_BADGE[a.status] ?? [a.status, "bg-slate-100"];
        const moves = a.payload.moves ?? [], groups = a.payload.groups ?? [];
        return (
          <div key={a.id} className="space-y-1 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${cls}`}>{txt}</span>
              <span className="font-semibold">{a.label}</span>
              <span className="text-xs text-muted">{a.source === "assistant" ? "usulan Asisten · " : ""}{when(a.created_at)}</span>
            </div>
            {a.reason && <p className="text-xs text-slate-600">{a.reason}</p>}
            {(moves.length > 0 || groups.length > 0) && a.status === "proposed" && (
              <details className="text-xs text-slate-600">
                <summary className="cursor-pointer">{moves.length ? `${moves.length} file akan dipindah` : `${groups.length} kelompok kembar; salinan selain yang disimpan dipindah ke _Duplikat`}</summary>
                <ul className="mt-1 max-h-60 space-y-0.5 overflow-y-auto pl-4">
                  {moves.slice(0, 200).map((m) => <li key={m.from}>{m.from} <span className="text-muted">→</span> {m.to}</li>)}
                  {groups.slice(0, 100).map((g) => <li key={g.hash}>simpan: {g.keep}</li>)}
                </ul>
              </details>
            )}
            {a.result && <p className={`text-xs ${a.status === "failed" ? "text-red-600" : "text-slate-600"}`}>{a.result}</p>}
            {isAdmin && a.status === "proposed" && (
              <div className="flex gap-2 pt-1">
                <form action={decideAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="decision" value="approve" />
                  <ConfirmButton ask={`Setujui "${a.label}"?\n\nPekerja di NAS akan memindahkan file sesuai daftar. Tidak ada yang dihapus, dan semuanya bisa dikembalikan dengan tombol Kembalikan.`} className={`${btn} text-emerald-700`}><Check size={12} /> Setujui</ConfirmButton>
                </form>
                <form action={decideAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="decision" value="reject" /><button className={`${btn} text-red-600`}><FormPending size={12} /><X size={12} /> Tolak</button></form>
              </div>
            )}
            {isAdmin && a.status === "done" && (a.log?.length ?? 0) > 0 && a.kind !== "restore" && !restored.has(a.id) && (
              <form action={queueRestore}><input type="hidden" name="action_id" value={a.id} />
                <ConfirmButton ask={`Kembalikan ${a.log!.length} file ke lokasi semula?`} className={btn}><Undo2 size={12} /> Kembalikan</ConfirmButton>
              </form>
            )}
          </div>
        );
      })}
    </Card>
  );
}

export function NasView({ status, summary, duplicates, search, found, isAdmin, actions, chat }: { status: NasStatusRow[]; summary: ShareSum[]; duplicates: DupGroup[]; search: { q: string; cat: string; share: string; sort: string }; found: FoundFile[] | null; isAdmin: boolean; actions: NasActionRow[] | null; chat: ChatItem[] }) {
  const pending = actions?.filter((a) => ["proposed", "queued", "running"].includes(a.status)).length ?? 0;
  const by = new Map(status.map((s) => [s.kind, s]));
  const hRow = by.get("health"), dRow = by.get("docker"), sRow = by.get("storage"), iRow = by.get("index");
  const health = hRow?.data as NasHealth | null | undefined, docker = dRow?.data as NasDocker | null | undefined;
  const storage = sRow?.data as NasStorage | null | undefined, index = iRow?.data as NasIndexStats | null | undefined;
  const workerOnline = fresh(dRow?.checked_at) || fresh(sRow?.checked_at) || fresh(hRow?.checked_at);
  const vol = storage?.volumes?.[0];
  const running = docker?.containers.filter((c) => c.state === "running").length ?? 0;
  const badContainers = docker?.containers.filter((c) => c.health === "unhealthy" || (c.state !== "running" && c.state !== "created")) ?? [];
  const badDisks = health?.disks.filter((d) => !d.ok) ?? [];
  const badRaid = health?.raids.filter((r) => !r.ok) ?? [];
  const healthOk = health ? health.system_ok !== false && !badDisks.length && !badRaid.length && health.fan_ok !== false && health.power_ok !== false : null;

  const shares = [...new Set(summary.map((s) => s.share))].sort();
  const perShare = shares.map((sh) => { const rows = summary.filter((s) => s.share === sh); return { share: sh, files: rows.reduce((a, r) => a + Number(r.files), 0), bytes: rows.reduce((a, r) => a + Number(r.bytes), 0), rows }; });
  const indexedFiles = perShare.reduce((a, s) => a + s.files, 0);
  const wasted = duplicates.reduce((a, g) => a + Number(g.wasted), 0);
  const stray = strays(summary);

  return (
    <div className="space-y-6">
      <AutoRefresh fast={(actions?.some((a) => a.status === "queued" || a.status === "running") ?? false) || chat.some((c) => c.status === "queued" || c.status === "running")} />
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-extrabold text-primary"><Server /> NAS</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">Kesehatan NAS, container Docker, penyimpanan, dan indeks file. Dikumpulkan pekerja di NAS: status tiap menit, indeks file tiap beberapa jam. Semua bagian ini hanya membaca; isi file tidak pernah keluar dari NAS.</p>
      </div>

      {!status.length ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Belum ada data dari NAS. Pekerja perlu diperbarui dan diberi akses ke folder, Docker (lewat proxy hanya-baca), dan SNMP. Lihat <code>worker/README.md</code> bagian NAS.</div>
      ) : !workerOnline && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">Data NAS sudah lebih dari 5 menit tidak diperbarui. Periksa pekerja di menu <Link href="/app/asisten" className="font-semibold underline">Asisten</Link>.</div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Kesehatan" value={healthOk == null ? "—" : healthOk ? "Normal" : "Periksa"} warn={healthOk === false}
          sub={health ? `${health.temp != null ? `${health.temp}°C · ` : ""}CPU ${health.cpu ?? "?"}% · ${health.disks.length} disk` : hRow?.error ?? "belum ada data"} />
        <Stat label="Penyimpanan" value={vol ? `${Math.round(((vol.total - vol.free) / vol.total) * 100)}%` : "—"} warn={!!vol && vol.free / vol.total < 0.1}
          sub={vol ? `sisa ${fmtBytes(vol.free)} dari ${fmtBytes(vol.total)}` : sRow?.error ?? "belum ada data"} />
        <Stat label="Container" value={docker ? `${running} / ${docker.containers.length}` : "—"} warn={badContainers.length > 0}
          sub={docker ? (badContainers.length ? `${badContainers.length} perlu dicek` : "semua berjalan normal") : dRow?.error ?? "belum ada data"} />
        <Stat label="File terindeks" value={indexedFiles ? indexedFiles.toLocaleString("id-ID") : "—"}
          sub={index?.finished_at ? `indeks ${when(index.finished_at)}` : iRow?.error ?? "indeks pertama belum selesai"} />
      </div>

      {/* ---------- Tanya Arka ---------- */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-bold"><Bot size={18} /> Tanya Arka</h2>
        <ArkaChat chat={chat} />
      </section>

      {/* ---------- Aksi ---------- */}
      {actions && actions.length > 0 && (
        <section className="space-y-2">
          <h2 className="flex items-center gap-2 font-bold"><ListChecks size={18} /> Aksi {pending > 0 && <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white">{pending}</span>}</h2>
          <ActionsPanel actions={actions} isAdmin={isAdmin} />
        </section>
      )}

      {/* ---------- Kesehatan ---------- */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-bold"><Thermometer size={18} /> Kesehatan {health && <span className="text-xs font-normal text-muted">{health.model} · DSM {health.version} · {when(hRow?.checked_at)}</span>}</h2>
        {health && hRow?.error && <div className="rounded-xl border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">Pembacaan terakhir gagal ({hRow.error}) — yang tampil adalah data terakhir yang berhasil, {when(hRow.checked_at)}.</div>}
        {!health ? <Missing text={hRow?.error} /> : (
          <div className="grid gap-3 lg:grid-cols-2">
            <Card className="p-4 text-sm">
              <ul className="space-y-1">
                <li><Dot ok={health.system_ok} /> Sistem {health.system_ok === false ? "bermasalah" : "normal"}</li>
                <li><Dot ok={health.fan_ok} /> Kipas {health.fan_ok === false ? "bermasalah" : health.fan_ok ? "normal" : "tidak terbaca"}</li>
                <li><Dot ok={health.power_ok} /> Daya {health.power_ok === false ? "bermasalah" : health.power_ok ? "normal" : "tidak terbaca"}</li>
                <li><Dot ok={health.mem_total ? (health.mem_avail ?? 0) / health.mem_total > 0.1 : null} /> Memori bebas {fmtBytes(health.mem_avail)} dari {fmtBytes(health.mem_total)}</li>
                {health.upgrade && <li><Dot ok={health.upgrade !== "Ada pembaruan DSM"} /> {health.upgrade}</li>}
              </ul>
              {health.raids.length > 0 && (
                <div className="mt-3 border-t border-border pt-2">
                  <div className="text-xs font-semibold uppercase tracking-wide text-muted">Volume / RAID</div>
                  {health.raids.map((r) => <div key={r.name}><Dot ok={r.ok} /> {r.name}: {r.status}{r.total ? ` · ${fmtBytes((r.total ?? 0) - (r.free ?? 0))} / ${fmtBytes(r.total)}` : ""}</div>)}
                </div>
              )}
            </Card>
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs uppercase tracking-wide text-muted"><th className="p-2 pl-4">Disk</th><th className="p-2">Model</th><th className="p-2">Status</th><th className="p-2 pr-4 text-right">Suhu</th></tr></thead>
                <tbody>{health.disks.map((d) => (
                  <tr key={d.id} className="border-t border-border"><td className="p-2 pl-4 font-semibold">{d.id}</td><td className="p-2 text-xs">{d.model} <span className="text-muted">{d.type}</span></td><td className="p-2 text-xs font-semibold"><Dot ok={d.ok} />{d.status}</td><td className={`p-2 pr-4 text-right tabular-nums ${(d.temp ?? 0) >= 55 ? "text-red-600" : ""}`}>{d.temp != null ? `${d.temp}°C` : "—"}</td></tr>
                ))}</tbody>
              </table>
            </Card>
          </div>
        )}
      </section>

      {/* ---------- Docker ---------- */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-bold"><Boxes size={18} /> Docker {docker && <span className="text-xs font-normal text-muted">versi {docker.version} · {when(dRow?.checked_at)}</span>}</h2>
        {!docker ? <Missing text={dRow?.error} /> : (
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-muted"><th className="p-2 pl-4">Container</th><th className="p-2">Status</th><th className="p-2 text-right">CPU</th><th className="p-2 text-right">Memori</th><th className="p-2 text-right">Restart</th><th className="p-2">Image</th><th className="p-2 pr-4" /></tr></thead>
              <tbody>{docker.containers.map((c) => {
                const ok = c.state === "running" && c.health !== "unhealthy";
                return (
                  <tr key={c.id} className="border-t border-border">
                    <td className="p-2 pl-4 font-semibold">{c.name}</td>
                    <td className="p-2 text-xs"><span className="font-semibold"><Dot ok={c.state === "created" ? null : ok} />{c.state}{c.health ? ` · ${c.health}` : ""}</span><span className="block text-muted">{c.status}</span></td>
                    <td className="p-2 text-right tabular-nums">{c.cpu != null ? `${c.cpu}%` : "—"}</td>
                    <td className="p-2 text-right tabular-nums">{fmtBytes(c.mem)}</td>
                    <td className={`p-2 text-right tabular-nums ${c.restarts > 3 ? "font-semibold text-red-600" : ""}`}>{c.restarts}</td>
                    <td className="p-2 text-xs text-muted">{c.image}</td>
                    <td className="p-2 pr-4 text-right">
                      {isAdmin && !NO_RESTART.has(c.name) && (
                        <form action={queueRestart}><input type="hidden" name="name" value={c.name} />
                          <ConfirmButton ask={`Restart container ${c.name}?\n\nLayanannya berhenti beberapa detik lalu menyala lagi. Data di volume tidak berubah.`} className={`${btn} text-red-600`} title="Restart container"><RotateCcw size={12} /> Restart</ConfirmButton>
                        </form>
                      )}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </Card>
        )}
      </section>

      {/* ---------- Isi per folder ---------- */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-bold"><HardDrive size={18} /> Isi per folder</h2>
        {!perShare.length ? <Missing text={iRow?.error ?? "Indeks file belum ada. Putaran pertama dimulai 2 menit setelah pekerja menyala dan bisa memakan beberapa jam."} /> : (
          <Card className="space-y-3 p-4 text-sm">
            {perShare.map((s) => (
              <div key={s.share}>
                <div className="flex justify-between"><Link href={`/app/nas?share=${encodeURIComponent(s.share)}&sort=terbesar`} className="font-semibold hover:underline">{s.share}</Link><span className="text-xs text-muted">{s.files.toLocaleString("id-ID")} file · {fmtBytes(s.bytes)}</span></div>
                <div className="mt-1 flex h-2 overflow-hidden rounded-full bg-slate-100">
                  {[...s.rows].sort((a, b) => Number(b.bytes) - Number(a.bytes)).map((r) => <div key={r.category} className={CAT_COLOR[r.category] ?? "bg-slate-300"} style={{ width: `${s.bytes ? (Number(r.bytes) / s.bytes) * 100 : 0}%` }} title={`${CATEGORY_LABEL[r.category as NasCategory] ?? r.category}: ${r.files} file, ${fmtBytes(Number(r.bytes))}`} />)}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">{[...s.rows].sort((a, b) => Number(b.bytes) - Number(a.bytes)).map((r) => <span key={r.category}><span className={`mr-1 inline-block h-2 w-2 rounded-full ${CAT_COLOR[r.category] ?? "bg-slate-300"}`} />{CATEGORY_LABEL[r.category as NasCategory] ?? r.category} {r.files.toLocaleString("id-ID")} · {fmtBytes(Number(r.bytes))}</span>)}</div>
              </div>
            ))}
            {index && index.errors.length > 0 && <details className="text-xs text-muted"><summary className="cursor-pointer"><AlertTriangle size={12} className="inline text-amber-600" /> {index.errors.length} lokasi tidak terbaca saat indeks terakhir</summary><ul className="mt-1 list-disc pl-5">{index.errors.slice(0, 20).map((e) => <li key={e}>{e}</li>)}</ul></details>}
          </Card>
        )}
      </section>

      {/* ---------- Cari file ---------- */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-bold"><Search size={18} /> Cari file</h2>
        <Card className="p-4">
          <form className="flex flex-wrap items-end gap-3 text-xs font-semibold text-muted">
            <label className="grid gap-1">Nama file<input name="q" defaultValue={search.q} placeholder="mis. kontrak, IMG_2024" className={`${field} w-56`} /></label>
            <label className="grid gap-1">Jenis<select name="cat" defaultValue={search.cat} className={field}><option value="">Semua</option>{CATS.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></label>
            <label className="grid gap-1">Folder<select name="share" defaultValue={search.share} className={field}><option value="">Semua</option>{shares.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            <label className="grid gap-1">Urutkan<select name="sort" defaultValue={search.sort} className={field}><option value="terbaru">Terbaru</option><option value="terbesar">Terbesar</option><option value="nama">Nama</option></select></label>
            <button className="ml-auto inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-white hover:bg-sky-600"><Search size={14} /> Cari</button>
          </form>
          {found && (
            <div className="mt-3 overflow-x-auto">
              <div className="mb-1 text-xs text-muted">{found.length === 200 ? "200 hasil pertama" : `${found.length} hasil`}</div>
              <table className="w-full min-w-[640px] text-sm">
                <tbody>{found.map((f) => (
                  <tr key={f.id} className="border-t border-border">
                    <td className="p-2 pl-0"><span className="font-semibold">{f.name}</span><span className="block text-xs text-muted">{f.share}/{f.path}</span></td>
                    <td className="p-2 text-xs text-muted">{CATEGORY_LABEL[f.category as NasCategory] ?? f.category}</td>
                    <td className="p-2 text-right tabular-nums text-xs">{fmtBytes(Number(f.size))}</td>
                    <td className="p-2 pr-0 text-right text-xs text-muted whitespace-nowrap">{f.mtime ? when(f.mtime) : "—"}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Card>
      </section>

      {/* ---------- File kembar ---------- */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-bold"><Copy size={18} /> File kembar {duplicates.length > 0 && <span className="text-xs font-normal text-muted">{duplicates.length === 50 ? "50 kelompok terbesar" : `${duplicates.length} kelompok`} · bisa hemat {fmtBytes(wasted)}</span>}</h2>
        {!duplicates.length ? <Missing text={index && !index.finished_at ? "Indeks masih berjalan: isi folder sudah tampil, file kembar muncul setelah pengecekan isi file selesai (bisa beberapa jam di putaran pertama)." : perShare.length ? "Tidak ada file yang isinya sama persis." : "Menunggu indeks file selesai."} /> : (
          <>
            {isAdmin && (
              <form action={queueQuarantine} className="flex justify-end">
                {duplicates.map((g) => <input key={g.hash} type="hidden" name="group" value={`${g.hash}|${g.paths[0]}`} />)}
                <ConfirmButton ask={`Pindahkan salinan dari ${duplicates.length} kelompok kembar ini ke folder _Duplikat (±${fmtBytes(wasted)})?\n\nYang disimpan di tempat: salinan TERTUA tiap kelompok. Isi tiap file dicek ulang sebelum dipindah. Tidak ada yang dihapus; bisa dikembalikan.`} className={`${btn} text-amber-700`}><FolderInput size={12} /> Pindahkan semua salinan ke _Duplikat</ConfirmButton>
              </form>
            )}
            <Card className="divide-y divide-border text-sm">
              {duplicates.map((g) => (
                <details key={g.hash} className="p-3">
                  <summary className="cursor-pointer"><span className="font-semibold">{g.paths[0]?.split("/").pop()}</span> <span className="text-xs text-muted">· {g.copies} salinan × {fmtBytes(Number(g.size))} · lebih {fmtBytes(Number(g.wasted))}</span></summary>
                  {isAdmin ? (
                    <form action={queueQuarantine} className="mt-2 space-y-1 pl-4 text-xs text-slate-600">
                      <div className="text-muted">Pilih salinan yang <b>disimpan</b>; yang lain dipindah ke <code>_Duplikat</code> di folder masing-masing.</div>
                      {g.paths.map((p, i) => <label key={p} className="flex items-start gap-2"><input type="radio" name="group" value={`${g.hash}|${p}`} defaultChecked={i === 0} className="mt-0.5" /> {p}{i === 0 && <span className="text-muted">(tertua)</span>}</label>)}
                      <ConfirmButton ask="Pindahkan salinan lain ke folder _Duplikat? Isi dicek ulang dulu; tidak ada yang dihapus." className={`${btn} mt-1 text-amber-700`}><FolderInput size={12} /> Pindahkan salinan lain</ConfirmButton>
                    </form>
                  ) : <ul className="mt-1 space-y-0.5 pl-4 text-xs text-slate-600">{g.paths.map((p) => <li key={p}>{p}</li>)}</ul>}
                </details>
              ))}
            </Card>
          </>
        )}
        <p className="text-xs text-muted">Salinan dipindah ke <code>_Duplikat</code> di dalam folder yang sama, tidak dihapus. Setelah yakin, Anda bisa menghapus isi <code>_Duplikat</code> sendiri lewat File Station.</p>
      </section>

      {/* ---------- Usulan pengelompokan ---------- */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-bold"><FolderTree size={18} /> Usulan pengelompokan</h2>
        <Card className="space-y-2 p-4 text-sm">
          {!stray.length ? <p className="text-muted">Belum ada file yang tampak salah tempat{perShare.length ? "" : " (menunggu indeks)"}.</p> : (
            <ul className="space-y-1">{stray.map((s) => (
              <li key={`${s.share}-${s.cat}`}>
                Di <Link href={`/app/nas?share=${encodeURIComponent(s.share)}&cat=${s.cat}&sort=terbesar`} className="font-semibold hover:underline">{s.share}</Link> (kebanyakan {CATEGORY_LABEL[s.main as NasCategory]?.toLowerCase()}) ada {s.files.toLocaleString("id-ID")} file {CATEGORY_LABEL[s.cat as NasCategory]?.toLowerCase()} ({fmtBytes(s.bytes)}). Mungkin lebih rapi dipindah ke folder {CATEGORY_LABEL[s.cat as NasCategory]?.toLowerCase()}.
              </li>
            ))}</ul>
          )}
          <p className="flex items-center gap-1 text-xs text-muted"><Sparkles size={12} /> Minta Arka di <Link href="/app/asisten" className="font-semibold underline">Asisten</Link>, mis. &quot;kelompokkan foto di Photos per tahun dan bulan&quot;. Arka membuat usulan pemindahan yang muncul di bagian Aksi di atas; tidak ada yang dipindah sebelum Anda menekan Setujui.</p>
        </Card>
      </section>
    </div>
  );
}
