"use client";
import { useState } from "react";
import { Loader2, ListFilter, FlaskConical, CheckCircle2, XCircle, AlertTriangle } from "lucide-react";

type Listed = { id: string; name: string | null; in: number | null; out: number | null };

/** Kolom ID model untuk penyedia router + tombol memuat daftar model langsung dari penyedianya. */
export function RouterModelInput({ provider, defaultValue, disabled }: { provider: string; defaultValue: string; disabled: boolean }) {
  const [list, setList] = useState<Listed[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [value, setValue] = useState(defaultValue);
  const picked = list?.find((m) => m.id === value);
  async function load() {
    setBusy(true); setErr("");
    try {
      const r = await fetch(`/api/models/list?provider=${provider}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setList(j.models as Listed[]);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="mt-2 space-y-1">
      <div className="flex gap-2">
        <input name={`custom_${provider}`} value={value} onChange={(e) => setValue(e.target.value)} list={`models-${provider}`} disabled={disabled} placeholder="ID model, mis. anthropic/claude-sonnet-5.5" autoComplete="off" spellCheck={false}
          className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-white px-3 font-mono text-xs" />
        <button type="button" onClick={load} disabled={disabled || busy} className="flex shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <ListFilter size={13} />} {list ? `${list.length} model` : "Muat daftar"}
        </button>
      </div>
      <datalist id={`models-${provider}`}>{(list ?? []).map((m) => <option key={m.id} value={m.id}>{m.in != null ? `$${m.in} / $${m.out ?? "?"} per 1M` : m.name ?? ""}</option>)}</datalist>
      {picked && picked.in != null && <div className="text-[11px] text-muted">Harga dari penyedia: ${picked.in} masuk / ${picked.out ?? "?"} keluar per 1 juta token.</div>}
      {list && !err && <div className="text-[11px] text-muted">Ketik sebagian nama untuk mencari di daftar. Setelah memilih, klik Simpan pilihan lalu uji modelnya di bawah.</div>}
      {err && <div className="text-[11px] text-red-600">{err}</div>}
    </div>
  );
}

type Run = { ok: boolean; ms: number; text?: string; error?: string; calls?: { name: string }[]; tokens?: number };
type Result = { model_id: string; text: Run; tool: Run | null; verdict: "lulus" | "tanpa_tool" | "gagal" };

/** Uji model: menjawab teks + mau memanggil tool. Dipakai sebelum mengandalkan model/penyedia baru. */
export function ModelTester({ current, fallback }: { current: string; fallback: string }) {
  const [id, setId] = useState(current);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState("");
  async function test() {
    setBusy(true); setErr(""); setRes(null);
    try {
      const r = await fetch("/api/models/test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model_id: id.trim() }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      setRes(j as Result);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <div>
        <h2 className="flex items-center gap-2 text-base font-bold text-primary"><FlaskConical size={18} /> Uji model</h2>
        <p className="mt-1 text-xs text-muted">Mengirim dua permintaan kecil ke model: satu jawaban teks dan satu pemanggilan tool. Pegawai AI butuh keduanya untuk bekerja (cari web, Drive, delegasi). Memakai sedikit token dari kunci Anda.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <input value={id} onChange={(e) => setId(e.target.value)} spellCheck={false} aria-label="ID model yang diuji" className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-white px-3 font-mono text-xs" />
        {fallback && fallback !== id && <button type="button" onClick={() => setId(fallback)} className="rounded-lg border border-border px-2.5 text-xs hover:bg-slate-50">Pakai model cadangan</button>}
        <button type="button" onClick={test} disabled={busy || !id.trim()} className="flex items-center gap-1 rounded-lg bg-primary px-3 text-xs font-semibold text-white disabled:opacity-50">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <FlaskConical size={13} />} {busy ? "Menguji…" : "Uji sekarang"}
        </button>
      </div>
      {err && <div className="rounded-lg bg-red-50 p-3 text-xs text-red-700">{err}</div>}
      {res && (
        <div className="space-y-1.5 text-xs" data-verdict={res.verdict}>
          <Row ok={res.text.ok} label="Menjawab teks" detail={res.text.ok ? `${res.text.ms} ms — "${res.text.text}"` : res.text.error ?? ""} />
          {res.tool && <Row ok={res.verdict === "lulus"} label="Memanggil tool" detail={res.tool.ok ? (res.verdict === "lulus" ? `${res.tool.ms} ms — tool dipanggil dengan benar` : `Model menjawab tanpa memanggil tool: "${res.tool.text ?? ""}"`) : res.tool.error ?? ""} />}
          <div className={`flex items-start gap-2 rounded-lg p-3 ${res.verdict === "lulus" ? "bg-emerald-50 text-emerald-700" : res.verdict === "tanpa_tool" ? "bg-amber-50 text-amber-800" : "bg-red-50 text-red-700"}`}>
            {res.verdict === "lulus" ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> : res.verdict === "tanpa_tool" ? <AlertTriangle size={15} className="mt-0.5 shrink-0" /> : <XCircle size={15} className="mt-0.5 shrink-0" />}
            <span>{res.verdict === "lulus" ? "Lulus — model ini bisa dipakai pegawai AI." : res.verdict === "tanpa_tool" ? "Model menjawab, tetapi tool tidak berjalan. Pegawai AI tidak akan bisa mencari web, membaca Drive, atau mendelegasikan dengan model ini." : "Gagal — periksa ID model, kunci API, dan saldo di penyedia."}</span>
          </div>
        </div>
      )}
    </div>
  );
}
function Row({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return <div className="flex items-start gap-2">{ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600" /> : <XCircle size={14} className="mt-0.5 shrink-0 text-red-600" />}<span><b>{label}:</b> <span className="break-all text-muted">{detail}</span></span></div>;
}
