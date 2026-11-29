import Link from "next/link";
import { Server, HardDrive, Thermometer, Boxes, Search, Copy, FolderTree, AlertTriangle, Sparkles } from "lucide-react";
import { Card } from "@/components/ui/card";
import { fmtBytes } from "@/lib/nas/tools";
import { CATEGORY_LABEL, type NasCategory, type NasDocker, type NasHealth, type NasIndexStats, type NasStatusRow, type NasStorage } from "@/lib/nas/types";
import { AutoRefresh } from "../asisten/live";

export type ShareSum = { share: string; category: string; files: number; bytes: number };
export type DupGroup = { hash: string; copies: number; size: number; wasted: number; paths: string[] };
export type FoundFile = { id: number; share: string; path: string; name: string; category: string; size: number; mtime: string | null };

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

export function NasView({ status, summary, duplicates, search, found }: { status: NasStatusRow[]; summary: ShareSum[]; duplicates: DupGroup[]; search: { q: string; cat: string; share: string; sort: string }; found: FoundFile[] | null }) {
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
      <AutoRefresh fast={false} />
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

      {/* ---------- Kesehatan ---------- */}
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-bold"><Thermometer size={18} /> Kesehatan {health && <span className="text-xs font-normal text-muted">{health.model} · DSM {health.version} · {when(hRow?.checked_at)}</span>}</h2>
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
              <thead><tr className="text-left text-xs uppercase tracking-wide text-muted"><th className="p-2 pl-4">Container</th><th className="p-2">Status</th><th className="p-2 text-right">CPU</th><th className="p-2 text-right">Memori</th><th className="p-2 text-right">Restart</th><th className="p-2 pr-4">Image</th></tr></thead>
              <tbody>{docker.containers.map((c) => {
                const ok = c.state === "running" && c.health !== "unhealthy";
                return (
                  <tr key={c.id} className="border-t border-border">
                    <td className="p-2 pl-4 font-semibold">{c.name}</td>
                    <td className="p-2 text-xs"><span className="font-semibold"><Dot ok={c.state === "created" ? null : ok} />{c.state}{c.health ? ` · ${c.health}` : ""}</span><span className="block text-muted">{c.status}</span></td>
                    <td className="p-2 text-right tabular-nums">{c.cpu != null ? `${c.cpu}%` : "—"}</td>
                    <td className="p-2 text-right tabular-nums">{fmtBytes(c.mem)}</td>
                    <td className={`p-2 text-right tabular-nums ${c.restarts > 3 ? "font-semibold text-red-600" : ""}`}>{c.restarts}</td>
                    <td className="p-2 pr-4 text-xs text-muted">{c.image}</td>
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
        {!duplicates.length ? <Missing text={perShare.length ? "Tidak ada file yang isinya sama persis." : "Menunggu indeks file selesai."} /> : (
          <Card className="divide-y divide-border text-sm">
            {duplicates.map((g) => (
              <details key={g.hash} className="p-3">
                <summary className="cursor-pointer"><span className="font-semibold">{g.paths[0]?.split("/").pop()}</span> <span className="text-xs text-muted">· {g.copies} salinan × {fmtBytes(Number(g.size))} · lebih {fmtBytes(Number(g.wasted))}</span></summary>
                <ul className="mt-1 space-y-0.5 pl-4 text-xs text-slate-600">{g.paths.map((p, i) => <li key={p}>{i === 0 ? <b>asli? </b> : ""}{p}</li>)}</ul>
              </details>
            ))}
          </Card>
        )}
        <p className="text-xs text-muted">Belum ada yang dipindah atau dihapus. Tahap berikutnya: memindahkan salinan ke folder <code>_Duplikat</code> setelah Anda setujui per kelompok.</p>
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
          <p className="flex items-center gap-1 text-xs text-muted"><Sparkles size={12} /> Untuk usulan lengkap (per tahun, per acara, unduhan lama), tanya Arka di <Link href="/app/asisten" className="font-semibold underline">Asisten</Link>: &quot;usulkan cara merapikan folder Photos&quot;.</p>
        </Card>
      </section>
    </div>
  );
}
