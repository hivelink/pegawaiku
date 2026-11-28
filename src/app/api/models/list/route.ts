import { NextResponse } from "next/server";
import { isRouterProvider, providerBase } from "@/lib/llm";
import { orgKeys } from "../_org";

export const runtime = "nodejs";

type Raw = { id?: string; name?: string; type?: string; pricing?: { prompt?: string | number; completion?: string | number; input?: string | number; output?: string | number } };

/** Daftar model langsung dari penyedia router (ID selalu persis seperti yang diterima penyedia). */
export async function GET(req: Request) {
  const provider = new URL(req.url).searchParams.get("provider") ?? "";
  if (!isRouterProvider(provider)) return NextResponse.json({ error: "Penyedia tidak didukung." }, { status: 400 });
  const ctx = await orgKeys();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const key = ctx.keys[provider];
  if (!key) return NextResponse.json({ error: `Kunci ${provider} belum dipasang (Pengaturan → Kunci API), atau Anda bukan owner/admin organisasi.` }, { status: 400 });
  try {
    const r = await fetch(`${providerBase(provider)}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000), cache: "no-store" });
    const text = await r.text();
    if (!r.ok) return NextResponse.json({ error: `Penyedia menjawab HTTP ${r.status}: ${text.slice(0, 160)}` }, { status: 502 });
    const j = JSON.parse(text) as { data?: Raw[] } | Raw[];
    const list = (Array.isArray(j) ? j : j.data ?? []).filter((m) => m && typeof m.id === "string" && (!m.type || m.type === "language" || m.type === "chat" || m.type === "model"));
    // harga per 1 juta token bila penyedia menyertakannya (umumnya USD per token)
    const per1M = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Number((n * 1e6).toPrecision(4)) : null; };
    const models = list.slice(0, 1500).map((m) => ({ id: m.id as string, name: m.name ?? null, in: per1M(m.pricing?.prompt ?? m.pricing?.input), out: per1M(m.pricing?.completion ?? m.pricing?.output) }));
    models.sort((a, b) => a.id.localeCompare(b.id));
    return NextResponse.json({ models });
  } catch (e) {
    return NextResponse.json({ error: `Gagal mengambil daftar model: ${(e as Error).message}` }, { status: 502 });
  }
}
