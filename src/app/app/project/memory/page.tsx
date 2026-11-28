import { Brain, Trash2 } from "lucide-react";
import { getContext } from "@/lib/context";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { FormPending } from "@/components/ui/form-pending";
import { MEMORY_KINDS } from "@/lib/brain";
import { addMemory, deleteMemory } from "../../actions";

const KIND_STYLE: Record<string, string> = { fakta: "bg-sky-50 text-primary", keputusan: "bg-emerald-50 text-emerald-700", preferensi: "bg-amber-50 text-amber-800", pelajaran: "bg-red-50 text-red-700" };

export default async function ProjectMemoryPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const { supabase, project } = await getContext();
  if (!project) return <Card className="p-8 text-sm text-muted">Belum ada project.</Card>;
  const { data, error } = await supabase.from("project_memory").select("id,kind,title,content,updated_at,agent:agents(display_name)").eq("project_id", project.id).order("updated_at", { ascending: false }).limit(300);
  const notes = (data ?? []) as unknown as { id: string; kind: string; title: string; content: string; updated_at: string; agent: { display_name: string } | null }[];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-extrabold text-primary"><Brain /> Ingatan project</h1>
        <p className="mt-1 text-sm text-muted">Catatan yang diingat semua pegawai AI di project <b>{project.name}</b>: fakta penting, keputusan, preferensi Anda, dan pelajaran dari kesalahan. Agent menambahkannya sendiri saat bekerja; Anda bisa menambah atau menghapusnya di sini.</p>
      </div>
      {error && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Ingatan project belum aktif — jalankan migrasi 0015 di Pengaturan → Pembaruan.</p>}
      {sp.ok && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">Catatan disimpan.</p>}
      {sp.error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{sp.error}</p>}

      {!error && (
        <form action={addMemory} className="space-y-2 rounded-2xl border border-border bg-card p-4">
          <div className="text-sm font-bold">Tambah catatan</div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <select name="kind" defaultValue="preferensi" className="h-10 rounded-lg border border-border bg-white px-2 text-sm capitalize">
              {MEMORY_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <input name="title" required maxLength={120} placeholder="Judul, mis. Database utama: SQL Server 2019" className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-white px-3 text-sm" />
          </div>
          <textarea name="content" required maxLength={1200} rows={2} placeholder="Isi catatan (1–5 kalimat). Jangan menulis kata sandi atau kunci API." className="w-full rounded-lg border border-border bg-white p-3 text-sm" />
          <Button type="submit" size="sm">Simpan catatan</Button>
        </form>
      )}

      {!error && notes.length === 0 && <Card className="p-8 text-center text-sm text-muted">Belum ada catatan. Agent akan mulai mengisi ingatan ini saat Anda bekerja dengan mereka.</Card>}
      <div className="space-y-2">
        {notes.map((n) => (
          <div key={n.id} className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${KIND_STYLE[n.kind] ?? "bg-slate-100 text-slate-600"}`}>{n.kind}</span>
                <span className="text-sm font-semibold">{n.title}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{n.content}</p>
              <div className="mt-1 text-[11px] text-muted">{n.agent?.display_name ? `Dicatat ${n.agent.display_name}` : "Dicatat Anda"} · {new Date(n.updated_at).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })}</div>
            </div>
            <form action={deleteMemory}>
              <input type="hidden" name="id" value={n.id} />
              <button aria-label={`Hapus catatan ${n.title}`} title="Hapus catatan" className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"><FormPending size={12} /><Trash2 size={15} /></button>
            </form>
          </div>
        ))}
      </div>
    </div>
  );
}
