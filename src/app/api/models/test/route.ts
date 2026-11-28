import { NextResponse } from "next/server";
import { llmStep, splitModelId, isValidModelId, type ToolDef } from "@/lib/llm";
import { orgKeys } from "../_org";

export const runtime = "nodejs";
export const maxDuration = 60;

const PING: ToolDef = { name: "cek_cuaca", description: "Ambil cuaca sebuah kota.", input_schema: { type: "object", properties: { kota: { type: "string" } }, required: ["kota"] } };

/** Uji satu model: (1) menjawab teks, (2) mau memanggil tool. Agent PegawaiKu butuh keduanya. */
export async function POST(req: Request) {
  const { model_id } = (await req.json().catch(() => ({}))) as { model_id?: string };
  if (!model_id || !isValidModelId(model_id)) return NextResponse.json({ error: "ID model tidak valid." }, { status: 400 });
  const ctx = await orgKeys();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { keyProvider, model } = splitModelId(model_id);
  const apiKey = ctx.keys[keyProvider] ?? (keyProvider === "anthropic" ? process.env.ANTHROPIC_API_KEY : undefined);
  if (!apiKey) return NextResponse.json({ error: `Kunci ${keyProvider} belum dipasang, atau Anda bukan owner/admin organisasi.` }, { status: 400 });
  const cfg = { provider: keyProvider, model, apiKey };
  const run = async (prompt: string, tools: ToolDef[]) => {
    const t0 = Date.now();
    try {
      const r = await llmStep(cfg, "Kamu asisten singkat. Jawab dalam Bahasa Indonesia.", [{ role: "user", content: prompt }], tools, () => {}, 300, AbortSignal.timeout(40_000));
      return { ok: true as const, ms: Date.now() - t0, text: r.text.slice(0, 200), calls: r.toolCalls.map((c) => ({ name: c.name, input: c.input })), tokens: r.usage.input + r.usage.output };
    } catch (e) {
      return { ok: false as const, ms: Date.now() - t0, error: String((e as Error)?.message ?? e).slice(0, 300) };
    }
  };
  const text = await run("Balas dengan satu kata: siap", []);
  if (!text.ok) return NextResponse.json({ model_id, text, tool: null, verdict: "gagal" });
  const tool = await run("Bagaimana cuaca di Pekanbaru sekarang? Gunakan tool yang tersedia.", [PING]);
  const toolOk = tool.ok && tool.calls.some((c) => c.name === "cek_cuaca" && typeof (c.input as { kota?: unknown }).kota === "string");
  return NextResponse.json({ model_id, text, tool, verdict: toolOk ? "lulus" : "tanpa_tool" });
}
