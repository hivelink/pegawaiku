import Link from "next/link";
import { Gift, KeyRound, Check, ChevronRight } from "lucide-react";
import { RouterModelInput } from "./model-tools";

export type ModelRow = { id: string; provider: string; name: string; pricing: string | null; price_usd?: number | null; free_tier: boolean | null; key_provider: string; notes: string | null };
export type ModelGroup = { key: string; label: string; models: ModelRow[] };

const ROUTERS = ["vercel", "openrouter", "classai"];
const ROUTER_NOTE: Record<string, string> = {
  vercel: "Satu kunci untuk Claude, GPT, Gemini, DeepSeek dengan harga resmi penyedia.",
  openrouter: "Satu kunci untuk ratusan model; harga resmi + biaya isi kredit.",
  classai: "Reseller pihak ketiga: murah, tetapi tanpa jaminan uptime dan kredit hangus 30 hari. Uji dulu sebelum diandalkan.",
};
const LABELS: Record<string, string> = { vercel: "Vercel AI Gateway", classai: "Classai Router", anthropic: "Claude (Anthropic)", openai: "GPT (OpenAI)", google: "Gemini (Google)", groq: "Groq", openrouter: "OpenRouter", mistral: "Mistral", cerebras: "Cerebras", cloudflare: "Cloudflare Workers AI", together: "Together AI", huggingface: "Hugging Face" };

/** Kelompokkan model per penyedia AI; urutan kelompok mengikuti urutan model pertama tiap penyedia. */
export function groupModels(models: ModelRow[]): ModelGroup[] {
  const groups: ModelGroup[] = [];
  for (const m of models) {
    let g = groups.find((x) => x.key === m.key_provider);
    if (!g) { g = { key: m.key_provider, label: LABELS[m.key_provider] ?? m.provider, models: [] }; groups.push(g); }
    g.models.push(m);
  }
  // penyedia router selalu tampil walau katalog belum punya modelnya (model dipilih dari daftar penyedia)
  for (const k of ROUTERS) if (!groups.some((g) => g.key === k)) groups.push({ key: k, label: LABELS[k] ?? k, models: [] });
  return groups;
}

/** Daftar model bertingkat: penyedia AI (bisa dibuka-tutup) → Berbayar / Gratis → model + estimasi biaya. */
export function ModelGroups({ groups, keys: keyList, current }: { groups: ModelGroup[]; keys: string[]; current: string }) {
  const keys = new Set(keyList);
  return (
    <>
        {groups.map((g) => {
          const available = g.key === "anthropic" || keys.has(g.key);
          const isRouter = ROUTERS.includes(g.key);
          const customSelected = isRouter && current.startsWith(g.key + "/") && !g.models.some((m) => m.id === current);
          const hasSelected = g.models.some((m) => m.id === current) || customSelected;
          const paid = g.models.filter((m) => !m.free_tier);
          const free = g.models.filter((m) => m.free_tier);
          return (
            <details key={g.key} open={hasSelected} className={`group rounded-2xl border bg-card ${hasSelected ? "border-primary" : "border-border"}`}>
              <summary className="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden">
                <ChevronRight size={16} className="shrink-0 text-muted transition-transform group-open:rotate-90" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
                    {g.label}
                    <span className="text-xs font-normal text-muted">{isRouter ? "banyak model" : `${g.models.length} model`}</span>
                    {free.length > 0 && <span className="flex items-center gap-0.5 rounded-md bg-emerald-50 px-1.5 text-[10px] font-semibold text-emerald-700"><Gift size={10} /> {paid.length ? `${free.length} gratis` : "gratis"}</span>}
                    {hasSelected && <span className="flex items-center gap-0.5 rounded-md bg-primary px-1.5 text-[10px] font-semibold text-white"><Check size={10} /> dipakai</span>}
                  </div>
                  <div className="text-xs text-muted">
                    {g.key === "anthropic" && !keys.has("anthropic") ? "Memakai kredit PegawaiKu" : available ? "Kunci API terpasang" : "Kunci API belum dipasang"}
                    {hasSelected ? ` · aktif: ${g.models.find((m) => m.id === current)?.name ?? current.slice(g.key.length + 1)}` : ""}
                  </div>
                </div>
                {!available && <Link href="/app/settings/api-keys" className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-amber-700"><KeyRound size={11} /> Pasang kunci</Link>}
              </summary>
              <div className="space-y-3 border-t border-border p-3 pl-6">
                {isRouter && <p className="px-1 text-xs text-muted">{ROUTER_NOTE[g.key]}</p>}
                {[["Berbayar", paid] as const, ["Gratis", free] as const].map(([title, list]) => list.length > 0 && (
                  <div key={title}>
                    <div className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</div>
                    <div className="space-y-1.5">
                      {list.map((m) => {
                        const selected = m.id === current;
                        return (
                          <label key={m.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${selected ? "border-primary bg-sky-50" : "border-border"} ${!available ? "opacity-70" : "hover:bg-slate-50"}`}>
                            <input type="radio" name="model_id" value={m.id} defaultChecked={selected} disabled={!available} className="h-4 w-4" />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                                {m.name}
                                {selected && <span className="flex items-center gap-0.5 rounded-md bg-primary px-1.5 text-[10px] font-semibold text-white"><Check size={10} /> aktif</span>}
                              </div>
                              <div className="text-xs text-muted">{m.pricing}{m.notes ? ` — ${m.notes}` : ""}</div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {isRouter && (
                  <div>
                    <div className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Model lain dari penyedia ini</div>
                    <label className={`block rounded-xl border p-3 ${customSelected ? "border-primary bg-sky-50" : "border-border"} ${!available ? "opacity-70" : ""}`}>
                      <span className="flex cursor-pointer items-center gap-3">
                        <input type="radio" name="model_id" value={`__custom:${g.key}`} defaultChecked={customSelected} disabled={!available} className="h-4 w-4" />
                        <span className="text-sm font-semibold">Pilih dari daftar penyedia atau ketik ID model</span>
                        {customSelected && <span className="flex items-center gap-0.5 rounded-md bg-primary px-1.5 text-[10px] font-semibold text-white"><Check size={10} /> aktif</span>}
                      </span>
                      <RouterModelInput provider={g.key} defaultValue={customSelected ? current.slice(g.key.length + 1) : ""} disabled={!available} />
                    </label>
                  </div>
                )}
              </div>
            </details>
          );
        })}
    </>
  );
}
