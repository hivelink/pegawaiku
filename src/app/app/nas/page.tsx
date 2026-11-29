import Link from "next/link";
import { Server } from "lucide-react";
import { getContext } from "@/lib/context";
import { Card } from "@/components/ui/card";
import type { NasStatusRow } from "@/lib/nas/types";
import { NasView, type ChatItem, type DupGroup, type FoundFile, type NasActionRow, type ShareSum } from "./view";

export default async function NasPage({ searchParams }: { searchParams: Promise<{ q?: string; cat?: string; share?: string; sort?: string }> }) {
  const sp = await searchParams;
  const { supabase, org, user } = await getContext();
  if (!org) return <Card className="p-8 text-sm text-muted">Organisasi tidak ditemukan.</Card>;

  const [stR, sumR, dupR, meR, actR] = await Promise.all([
    supabase.from("nas_status").select("kind,data,error,checked_at").eq("org_id", org.id),
    supabase.from("nas_share_summary").select("share,category,files,bytes").eq("org_id", org.id),
    supabase.from("nas_duplicate_groups").select("hash,copies,size,wasted,paths").eq("org_id", org.id).order("wasted", { ascending: false }).limit(50),
    supabase.from("org_members").select("role").eq("org_id", org.id).eq("user_id", user.id).maybeSingle(),
    supabase.from("nas_actions").select("id,kind,payload,label,reason,source,status,result,log,created_at,finished_at").eq("org_id", org.id).order("created_at", { ascending: false }).limit(20),
  ]);
  if (stR.error) {
    return (
      <Card className="space-y-2 p-6 text-sm">
        <h1 className="flex items-center gap-2 text-xl font-extrabold text-primary"><Server /> NAS</h1>
        <p>Tab ini belum terpasang di database. Jalankan migrasi <code>0017_nas.sql</code> lewat <Link href="/app/settings/update" className="font-semibold text-primary underline">Pengaturan → Pembaruan</Link>.</p>
        <p className="text-xs text-muted">{stR.error.message}</p>
      </Card>
    );
  }

  // riwayat kolom "Tanya Arka": misi berawalan "NAS: " beserta run terakhirnya
  const { data: chatMissions } = await supabase.from("auto_missions").select("id,title,instructions,created_at").eq("org_id", org.id).like("title", "NAS: %").order("created_at", { ascending: false }).limit(8);
  const { data: chatRuns } = chatMissions?.length
    ? await supabase.from("auto_runs").select("id,mission_id,status,summary,error,created_at,finished_at").in("mission_id", chatMissions.map((m) => m.id)).order("created_at", { ascending: false })
    : { data: [] };
  const chat: ChatItem[] = (chatMissions ?? []).map((m) => {
    const run = (chatRuns ?? []).find((r) => r.mission_id === m.id);
    const ask = String(m.instructions ?? "").split("Permintaan user:\n").pop() ?? m.title;
    return { id: m.id as string, ask, at: m.created_at as string, status: (run?.status as string) ?? "queued", answer: (run?.summary as string | null) ?? null, error: (run?.error as string | null) ?? null, runId: (run?.id as string | undefined) ?? null };
  }).reverse();

  const q = (sp.q ?? "").trim().slice(0, 100), cat = sp.cat ?? "", share = sp.share ?? "", sort = sp.sort ?? "terbaru";
  let found: FoundFile[] | null = null;
  if (q || cat || share) {
    let fq = supabase.from("nas_files").select("id,share,path,name,category,size,mtime").eq("org_id", org.id);
    if (q) fq = fq.ilike("name", `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    if (cat) fq = fq.eq("category", cat);
    if (share) fq = fq.eq("share", share);
    fq = sort === "terbesar" ? fq.order("size", { ascending: false }) : sort === "nama" ? fq.order("name") : fq.order("mtime", { ascending: false, nullsFirst: false });
    const { data } = await fq.limit(200);
    found = (data ?? []) as FoundFile[];
  }

  return (
    <NasView
      status={(stR.data ?? []) as NasStatusRow[]} summary={(sumR.data ?? []) as ShareSum[]} duplicates={(dupR.data ?? []) as DupGroup[]}
      search={{ q, cat, share, sort }} found={found}
      isAdmin={!!meR.data && ["owner", "admin"].includes(meR.data.role)}
      actions={actR.error ? null : ((actR.data ?? []) as NasActionRow[])}
      chat={chat}
    />
  );
}
