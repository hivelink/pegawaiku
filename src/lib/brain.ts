/**
 * "Otak" agent: kerangka berpikir (pahami → rencanakan → kerjakan → periksa), alat berpikir tertutup (think),
 * ingatan project bersama (remember/recall), dan pemeriksaan ulang jawaban sebelum dikirim (tingkat "deep").
 * Bekerja di semua penyedia model karena memakai tool biasa, bukan fitur khusus satu penyedia.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolDef } from "./llm";

export type BrainLevel = "off" | "standard" | "deep";
export const BRAIN_LEVELS: { key: BrainLevel; label: string; desc: string }[] = [
  { key: "off", label: "Mati", desc: "Agent langsung menjawab seperti sebelumnya. Paling hemat token." },
  { key: "standard", label: "Standar", desc: "Agent berpikir dan menyusun rencana dulu, memeriksa hasilnya sendiri, lebih proaktif, dan memakai ingatan project. Token bertambah sedikit." },
  { key: "deep", label: "Mendalam", desc: "Seperti Standar, ditambah pemeriksaan ulang terpisah atas jawaban akhir sebelum dikirim; jawaban yang salah diperbaiki dulu. Lebih lambat dan token lebih banyak; jawaban muncul sekaligus, tidak mengalir kata per kata." },
];
export function parseBrainLevel(v: unknown): BrainLevel {
  return v === "off" || v === "deep" ? v : "standard";
}

export const MEMORY_KINDS = ["fakta", "keputusan", "preferensi", "pelajaran"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export type MemoryNote = { id: string; kind: string; title: string; content: string; agent_id: string | null; updated_at: string };

export const BRAIN_TOOL_DEFS: Record<string, ToolDef> = {
  think: {
    name: "think",
    description: "Ruang berpikir tertutup — TIDAK ditampilkan sebagai jawaban dan tidak mengubah apa pun. Pakai untuk: (1) memahami tujuan sebenarnya user dan menyusun rencana sebelum mengerjakan tugas yang tidak sepele; (2) menalar hasil tool sebelum melangkah; (3) memeriksa draf jawaban terhadap permintaan user sebelum mengirim. Tulis nalar yang konkret, bukan basa-basi.",
    input_schema: { type: "object", properties: { thought: { type: "string", description: "Isi pikiran: tujuan, hal yang belum diketahui, rencana langkah, risiko salah, atau hasil pemeriksaan." }, kind: { type: "string", enum: ["rencana", "analisis", "periksa"], description: "Jenis pikiran" } }, required: ["thought"] },
  },
  remember: {
    name: "remember",
    description: "Simpan catatan ke INGATAN PROJECT yang dibaca semua pegawai AI di project ini pada percakapan berikutnya. Simpan hal yang awet: fakta penting tentang project/user, keputusan yang sudah diambil, preferensi user (gaya, format, alat, jenis database, dsb.), dan pelajaran dari kesalahan. Jangan simpan hal sementara, isi dokumen panjang, atau rahasia (kata sandi, kunci API). Judul yang sama akan memperbarui catatan lama.",
    input_schema: { type: "object", properties: { title: { type: "string", description: "Judul singkat & spesifik, mis. 'Database utama: SQL Server 2019'" }, content: { type: "string", description: "Isi catatan, 1-5 kalimat" }, kind: { type: "string", enum: [...MEMORY_KINDS] } }, required: ["title", "content"] },
  },
  recall: {
    name: "recall",
    description: "Cari di ingatan project (termasuk catatan lama yang tidak dimuat otomatis). Tanpa query: daftar semua judul.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "Kata kunci" } } },
  },
};

/** Kerangka berpikir yang ditambahkan ke instruksi dasar agent. */
export function brainSystem(level: BrainLevel, memoryReady: boolean): string {
  if (level === "off") return "";
  return `
=== CARA BERPIKIR (OTAK) ===
Kamu bekerja seperti profesional senior, bukan mesin penjawab. Untuk setiap permintaan yang tidak sepele, ikuti urutan ini:
1. PAHAMI — apa tujuan sebenarnya user (bukan hanya kalimatnya), untuk apa hasilnya dipakai, dan apa ukuran "selesai dan benar".
2. RENCANAKAN — panggil tool think (kind "rencana") lebih dulu: langkah yang akan diambil, data yang dibutuhkan, dan di mana kamu paling mungkin salah. Untuk pekerjaan besar, tulis rencana singkat (3-6 butir) di awal jawaban.
3. KERJAKAN — jalankan rencana dengan tool. Baca bahan user dan ingatan project sebelum bertanya. Setelah hasil tool yang penting atau mengejutkan, nalar dulu dengan think (kind "analisis") sebelum lanjut.
4. PERIKSA — sebelum mengirim, panggil think (kind "periksa"): apakah setiap bagian permintaan terjawab? apakah angka, nama, kode, dan langkahnya benar dan saling konsisten? apa yang belum kamu verifikasi? Perbaiki dulu bila ada yang salah.
5. JAWAB — hasil utama lebih dulu, lalu penjelasan. Sebutkan asumsi yang kamu pakai dan apa yang belum terverifikasi.

Sikap proaktif:
- Jangan berhenti hanya untuk bertanya hal yang bisa kamu putuskan dengan asumsi wajar: kerjakan, lalu sebutkan asumsinya. Bertanya hanya bila jawabannya mengubah hasil secara berarti, dan tanyakan sekali dengan lengkap (pakai ask_user bila berupa pilihan).
- Antisipasi kebutuhan berikutnya: tandai risiko, kesalahan pada bahan user, atau hal yang terlewat walau tidak ditanya.
- Tutup dengan 1-3 langkah berikutnya yang konkret dan bisa langsung kamu kerjakan.
- Bila permintaan di luar keahlian peranmu, katakan terus terang, lalu tetap bantu sebaik mungkin: pelajari dari sumber tepercaya, atau delegasikan ke rekan yang lebih tepat bila ada.

Untuk kode, skrip, dan SQL:
- Pastikan dulu lingkungan sasarannya (bahasa, versi, jenis database/dialek). Bila tidak disebut dan tidak ada di ingatan project, lihat ciri sintaks pada bahan user; bila tetap tidak jelas, tanyakan sekali sebelum menulis.
- Berikan versi LENGKAP yang siap dijalankan lebih dulu, baru penjelasan perbaikan dan saran ke depan.
- Kamu tidak bisa menjalankan kodenya: telusuri baris demi baris di think (nama tabel/kolom, tanda kurung, koma, tipe data, alias, urutan klausa) dan sebutkan terus terang bahwa skrip belum diuji jalan.
- Bila user melaporkan error, minta/baca pesan error persisnya dan perbaiki penyebabnya, jangan menulis ulang dengan menebak.
${memoryReady ? `
Ingatan project:
- Bagian "INGATAN PROJECT" di bawah berisi catatan dari percakapan sebelumnya; perlakukan sebagai konteks yang sudah kamu ketahui, jangan tanyakan ulang isinya.
- Simpan dengan remember setiap kali muncul hal yang awet: preferensi user, keputusan, fakta penting project, atau pelajaran dari kesalahanmu (mis. koreksi dari user). Jangan menyimpan rahasia.
- Pakai recall bila butuh catatan lama yang tidak tampil.` : ""}
Jangan menyebut-nyebut tool think atau proses internal ini di jawaban.`;
}

const MAX_MEMORY_CHARS = 6000;
/** Catatan ingatan terbaru untuk disuntikkan ke instruksi agent. ok=false bila tabel belum ada (migrasi 0015 belum jalan). */
export async function loadMemory(supabase: SupabaseClient, projectId: string): Promise<{ ok: boolean; text: string; count: number }> {
  const { data, error } = await supabase.from("project_memory").select("kind,title,content,updated_at").eq("project_id", projectId).order("updated_at", { ascending: false }).limit(40);
  if (error) return { ok: false, text: "", count: 0 };
  const lines: string[] = []; let used = 0;
  for (const n of data ?? []) {
    const line = `- [${n.kind}] ${n.title}: ${String(n.content).replace(/\s+/g, " ").trim()}`;
    if (used + line.length > MAX_MEMORY_CHARS) break;
    lines.push(line); used += line.length;
  }
  return { ok: true, text: lines.join("\n"), count: lines.length };
}

const SECRET_RE = /(sk-[a-z0-9_-]{16,}|eyJ[a-zA-Z0-9_-]{20,}\.|-----BEGIN [A-Z ]*PRIVATE KEY|(password|kata\s*sandi|passwd|api[_ -]?key|token|secret)\s*[:=]\s*\S{6,})/i;

export async function runBrainTool(name: string, input: Record<string, unknown>, ctx: { supabase: SupabaseClient; projectId: string; agentId: string; userId: string }): Promise<string | null> {
  if (name === "think") return "Tercatat. Lanjutkan sesuai pikiranmu.";
  if (name === "remember") {
    const title = String(input.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    const content = String(input.content ?? "").trim().slice(0, 1200);
    const kind = (MEMORY_KINDS as readonly string[]).includes(String(input.kind)) ? String(input.kind) : "fakta";
    if (!title || !content) return "Gagal: remember butuh title dan content.";
    if (SECRET_RE.test(title + " " + content)) return "Gagal: catatan tampak berisi rahasia (kata sandi/kunci/token) — tidak disimpan. Simpan tanpa nilai rahasianya.";
    const { data: old } = await ctx.supabase.from("project_memory").select("id").eq("project_id", ctx.projectId).ilike("title", title.replace(/[%_\\]/g, "\\$&")).limit(1).maybeSingle();
    if (old) {
      const { error } = await ctx.supabase.from("project_memory").update({ content, kind, agent_id: ctx.agentId, updated_at: new Date().toISOString() }).eq("id", old.id);
      return error ? `Gagal: ${error.message}` : `Ingatan diperbarui: "${title}".`;
    }
    const { count } = await ctx.supabase.from("project_memory").select("id", { count: "exact", head: true }).eq("project_id", ctx.projectId);
    if ((count ?? 0) >= 300) return "Gagal: ingatan project penuh (300 catatan). Minta user merapikan di menu Ingatan.";
    const { error } = await ctx.supabase.from("project_memory").insert({ project_id: ctx.projectId, agent_id: ctx.agentId, created_by: ctx.userId, kind, title, content });
    return error ? `Gagal: ${error.message}` : `Tersimpan di ingatan project: "${title}".`;
  }
  if (name === "recall") {
    const q = String(input.query ?? "").trim().slice(0, 80);
    let query = ctx.supabase.from("project_memory").select("kind,title,content,updated_at").eq("project_id", ctx.projectId).order("updated_at", { ascending: false }).limit(q ? 12 : 100);
    if (q) { const s = q.replace(/[%_\\,()]/g, " ").trim(); if (s) query = query.or(`title.ilike.%${s}%,content.ilike.%${s}%`); }
    const { data, error } = await query;
    if (error) return `Gagal: ${error.message}`;
    if (!data?.length) return q ? `Tidak ada catatan yang cocok dengan "${q}".` : "Ingatan project masih kosong.";
    return q ? data.map((n) => `- [${n.kind}] ${n.title}: ${n.content}`).join("\n") : data.map((n) => `- [${n.kind}] ${n.title}`).join("\n");
  }
  return null;
}

/** Instruksi untuk pemeriksa jawaban (tingkat "deep"). Balasan "LULUS" = draf dikirim apa adanya. */
export const REVIEW_PROMPT = `[SISTEM — PEMERIKSAAN SEBELUM DIKIRIM] Draf jawabanmu di atas BELUM dikirim ke user. Periksa sebagai penelaah yang teliti dan skeptis:
1. Apakah setiap bagian permintaan terakhir user terjawab?
2. Apakah ada kesalahan fakta, hitungan, satuan, nama, atau logika? Untuk kode/SQL: telusuri sintaks baris demi baris (kurung, koma, kutip, alias, nama kolom/tabel yang konsisten, urutan klausa, kecocokan dengan dialek/versi sasaran).
3. Apakah ada klaim yang tidak didukung hasil tool atau bahan user?
4. Apakah asumsi dan hal yang belum terverifikasi sudah disebut?

Bila draf sudah benar dan lengkap, balas HANYA dengan satu kata: LULUS
Bila ada yang perlu diperbaiki, tulis ULANG jawaban final secara LENGKAP (bukan daftar koreksi) — itulah yang akan dikirim ke user. Jangan menyebut proses pemeriksaan ini, jangan memanggil tool.`;

export function isPass(reviewText: string): boolean {
  const t = reviewText.trim().replace(/[.*_`"']/g, "").trim();
  return /^LULUS$/i.test(t) || (t.length < 40 && /^LULUS\b/i.test(t));
}
