import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";

/** Org aktif user + kunci API-nya (hanya terbaca oleh owner/admin org lewat RLS). null = belum login / tanpa org. */
export async function orgKeys(): Promise<{ orgId: string; keys: Record<string, string> } | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: orgs } = await supabase.from("organizations").select("id").order("created_at");
  if (!orgs?.length) return null;
  const want = (await cookies()).get("pk_org")?.value;
  const orgId = (orgs.find((o) => o.id === want) ?? orgs[0]).id as string;
  const { data: rows } = await supabase.from("org_api_keys").select("provider,secret").eq("org_id", orgId);
  return { orgId, keys: Object.fromEntries((rows ?? []).map((r) => [r.provider, r.secret])) };
}
