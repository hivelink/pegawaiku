import { adminRoute } from "../../_guard";
import { gh, repoOf, type AdminCtx } from "@/lib/platform";

export const runtime = "nodejs";

/** Cabang tempat pembaruan ditaruh sebelum dipasang. Cabang utama (yang di-deploy Vercel) tidak pernah ditulis langsung dari luar. */
export const UPDATE_BRANCH = process.env.PEGAWAIKU_UPDATE_BRANCH || "pembaruan";

type Compare = { status: string; ahead_by: number; behind_by: number; commits: { sha: string; commit: { message: string; author: { name: string; date: string } } }[]; files?: { filename: string; status: string }[] };

async function compare(ctx: AdminCtx) {
  const { repo, branch } = repoOf(ctx);
  try {
    const c = await gh<Compare>(ctx, `/repos/${repo}/compare/${encodeURIComponent(branch)}...${encodeURIComponent(UPDATE_BRANCH)}`);
    const files = c.files ?? [];
    return {
      exists: true, repo, branch, updateBranch: UPDATE_BRANCH, ahead: c.ahead_by, behind: c.behind_by,
      commits: c.commits.slice(-30).reverse().map((x) => ({ sha: x.sha, message: x.commit.message.split("\n")[0].slice(0, 200), body: x.commit.message.split("\n").slice(1).join("\n").trim().slice(0, 1500), author: x.commit.author?.name ?? "", date: x.commit.author?.date ?? "" })),
      files: files.length, migrations: files.filter((f) => /^supabase\/migrations\/.+\.sql$/.test(f.filename) && f.status !== "removed").map((f) => f.filename.split("/").pop() as string),
    };
  } catch (e) {
    // cabang pembaruan belum dibuat = belum ada pembaruan (bukan kesalahan)
    if (/\(404\)/.test((e as Error).message)) return { exists: false, repo, branch, updateBranch: UPDATE_BRANCH, ahead: 0, behind: 0, commits: [], files: 0, migrations: [] as string[] };
    throw e;
  }
}

/** Cek apakah ada pembaruan menunggu di GitHub. */
export const GET = adminRoute("update.remote", async (ctx) => compare(ctx));

/** Pasang: gabungkan cabang pembaruan ke cabang utama → Vercel men-deploy otomatis. */
export const POST = adminRoute("update.remote.install", async (ctx, req) => {
  const { expect } = (await req.json().catch(() => ({}))) as { expect?: string };
  const cur = await compare(ctx);
  if (!cur.exists || cur.ahead === 0) throw new Error("Tidak ada pembaruan untuk dipasang.");
  // yang dipasang harus persis yang dilihat admin di layar
  if (expect && cur.commits[0]?.sha !== expect) throw new Error("Isi pembaruan berubah sejak halaman ini dibuka. Muat ulang, periksa lagi, lalu pasang.");
  const { repo, branch } = repoOf(ctx);
  try {
    const m = await gh<{ sha: string } | null>(ctx, `/repos/${repo}/merges`, { method: "POST", body: { base: branch, head: cur.commits[0].sha, commit_message: `Pasang pembaruan dari cabang ${UPDATE_BRANCH}: ${cur.commits[0].message}` } });
    if (!m?.sha) throw new Error("Tidak ada perubahan yang digabung.");
    return { ok: true, sha: m.sha, count: cur.files, migrations: cur.migrations };
  } catch (e) {
    if (/conflict/i.test((e as Error).message)) throw new Error("Pembaruan bertabrakan dengan perubahan di cabang utama, jadi tidak bisa dipasang otomatis. Aplikasi tidak diubah. Minta paket pembaruan yang disusun ulang di atas versi terbaru.");
    throw e;
  }
});
