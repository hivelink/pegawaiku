import Link from "next/link";
import { Cpu, KeyRound, Brain } from "lucide-react";
import { getContext } from "@/lib/context";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { setChatModel, setFallbackModel, setBrainLevel } from "../../actions";
import { BRAIN_LEVELS, parseBrainLevel } from "@/lib/brain";
import { ModelGroups, groupModels } from "./model-groups";
import { ModelTester } from "./model-tools";

export default async function ModelSettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, org } = await getContext();
  if (!org) return <Card className="p-8 text-sm text-muted">Organisasi tidak ditemukan.</Card>;
  const [{ data: models }, { data: keyRows }, { data: orgRow }] = await Promise.all([
    supabase.from("ai_models").select("id,provider,name,pricing,price_usd,free_tier,key_provider,notes").eq("kind", "text").eq("is_active", true).order("sort"),
    supabase.from("org_api_keys").select("provider").eq("org_id", org.id),
    supabase.from("organizations").select("chat_model").eq("id", org.id).single(),
  ]);
  const keys = new Set((keyRows ?? []).map((k) => k.provider));
  const current = orgRow?.chat_model ?? "anthropic/claude-sonnet-5-5";
  const groups = groupModels(models ?? []);
  const brainRow = await supabase.from("organizations").select("brain_level").eq("id", org.id).single();
  const brainReady = !brainRow.error;
  const brainLevel = parseBrainLevel(brainRow.data?.brain_level);
  const fbRow = await supabase.from("organizations").select("fallback_model").eq("id", org.id).single();
  const fbReady = !fbRow.error;
  const fallbackId = (fbRow.data?.fallback_model as string | null) ?? "";
  const fbOptions = (models ?? []).filter((m) => m.id !== current && m.key_provider !== "cloudflare" && keys.has(m.key_provider));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-extrabold text-primary"><Cpu /> Model AI untuk Chat</h1>
        <p className="mt-1 text-sm text-muted">Model yang dipakai semua pegawai AI saat bekerja. Claude (bawaan) memakai kredit PegawaiKu; model lain memakai kunci API Anda sendiri — beberapa <b>gratis</b>.</p>
      </div>
      {sp.ok && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">Model chat diperbarui.</p>}
      {sp.error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      <form action={setChatModel} className="space-y-3">
        <ModelGroups groups={groups} keys={[...keys]} current={current} />
        <Button type="submit">Simpan pilihan</Button>
      </form>

      <form action={setFallbackModel} className="space-y-3 rounded-2xl border border-border bg-card p-4">
        <div>
          <h2 className="text-base font-bold text-primary">Model cadangan (otomatis)</h2>
          <p className="mt-1 text-xs text-muted">Bila model utama gagal karena kredit/kuota habis, kunci bermasalah, atau terkena limit, pegawai AI langsung pindah ke model ini dan melanjutkan pekerjaan tanpa terputus. Hanya model dari penyedia yang kuncinya sudah Anda pasang yang bisa dipilih.</p>
        </div>
        {!fbReady && <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">Fitur ini butuh migrasi 0013 — jalankan di Pengaturan → Pembaruan.</p>}
        <select name="fallback_id" defaultValue={fallbackId} disabled={!fbReady} className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm">
          <option value="">Tidak ada cadangan</option>
          {groups.map((g) => {
            const opts = fbOptions.filter((m) => m.key_provider === g.key);
            return opts.length ? <optgroup key={g.key} label={g.label}>{opts.map((m) => <option key={m.id} value={m.id}>{m.name}{m.free_tier ? " (gratis)" : ""} — {m.pricing}</option>)}</optgroup> : null;
          })}
        </select>
        <input name="fallback_custom" defaultValue={fallbackId && !fbOptions.some((m) => m.id === fallbackId) ? fallbackId : ""} disabled={!fbReady} spellCheck={false} placeholder="atau ketik ID lengkap, mis. vercel/deepseek/deepseek-v4.1-flash" className="h-9 w-full rounded-lg border border-border bg-white px-3 font-mono text-xs" />
        {fbOptions.length === 0 && <Link href="/app/settings/api-keys" className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700"><KeyRound size={11} /> Pasang kunci OpenAI/Gemini/Groq dulu agar bisa dipilih sebagai cadangan</Link>}
        <Button type="submit" disabled={!fbReady}>Simpan model cadangan</Button>
      </form>

      <ModelTester current={current} fallback={fallbackId} />

      <form id="otak" action={setBrainLevel} className="space-y-3 rounded-2xl border border-border bg-card p-4">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-primary"><Brain size={18} /> Otak agent</h2>
          <p className="mt-1 text-xs text-muted">Mengatur seberapa dalam pegawai AI berpikir sebelum menjawab: memahami tujuan, menyusun rencana, memeriksa hasil, dan memakai ingatan project. Berlaku untuk semua agent dan semua model.</p>
        </div>
        {!brainReady && <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">Pilihan ini bisa disimpan setelah migrasi 0015 dijalankan (Pengaturan → Pembaruan). Sebelum itu agent memakai tingkat Standar tanpa ingatan project.</p>}
        <div className="space-y-1.5">
          {BRAIN_LEVELS.map((b) => (
            <label key={b.key} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${brainLevel === b.key ? "border-primary bg-sky-50" : "border-border hover:bg-slate-50"}`}>
              <input type="radio" name="brain_level" value={b.key} defaultChecked={brainLevel === b.key} disabled={!brainReady} className="mt-0.5 h-4 w-4" />
              <div className="min-w-0 flex-1"><div className="text-sm font-semibold">{b.label}</div><div className="text-xs text-muted">{b.desc}</div></div>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={!brainReady}>Simpan</Button>
          <Link href="/app/project/memory" className="text-xs font-semibold text-primary hover:underline">Lihat ingatan project →</Link>
        </div>
      </form>

      <Card className="p-4 text-xs text-muted">
        <b>Catatan kemampuan:</b> dukungan tool (cari web, simpan ke Drive, belajar mandiri) paling andal di Claude, Gemini, GPT, Groq Llama 3.3 70B, Mistral, dan Cerebras. Cloudflare Workers AI dan model gratis OpenRouter berjalan tanpa tool.
      </Card>
    </div>
  );
}
