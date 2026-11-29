import type { NasContainer, NasDocker } from "./types";

/**
 * Status Docker lewat docker-socket-proxy yang hanya mengizinkan GET (lihat worker/docker-compose.yml).
 * Pekerja TIDAK memegang socket Docker langsung, jadi tidak bisa membuat, menghapus, atau menjalankan perintah di container.
 */

type Fetcher = (path: string) => Promise<unknown>;

export function dockerFetcher(base: string): Fetcher {
  const root = base.replace(/\/$/, "");
  return async (path) => {
    let r: Response;
    try { r = await fetch(`${root}${path}`, { signal: AbortSignal.timeout(10_000) }); }
    catch (e) { throw new Error(`docker-proxy tidak bisa dijangkau di ${root} (${(e as Error).message})`); }
    if (!r.ok) throw new Error(`docker-proxy HTTP ${r.status} untuk ${path.split("?")[0]}`);
    return r.json();
  };
}

type Raw = Record<string, unknown>;

/** Persentase CPU dari satu sampel /stats (rumus yang sama dengan `docker stats`). */
export function cpuPercent(s: Raw): number | null {
  const cur = s.cpu_stats as Raw | undefined, pre = s.precpu_stats as Raw | undefined;
  const cu = (cur?.cpu_usage as Raw | undefined)?.total_usage as number | undefined, pu = (pre?.cpu_usage as Raw | undefined)?.total_usage as number | undefined;
  const cs = cur?.system_cpu_usage as number | undefined, ps = pre?.system_cpu_usage as number | undefined;
  if (cu == null || pu == null || cs == null || ps == null || cs <= ps) return null;
  const n = (cur?.online_cpus as number | undefined) ?? ((cur?.cpu_usage as Raw | undefined)?.percpu_usage as unknown[] | undefined)?.length ?? 1;
  return Math.round(((cu - pu) / (cs - ps)) * n * 1000) / 10;
}

/** Memori terpakai tanpa cache halaman (sama dengan `docker stats`). */
export function memUsage(s: Raw): number | null {
  const m = s.memory_stats as Raw | undefined;
  const usage = m?.usage as number | undefined;
  if (usage == null) return null;
  const st = (m?.stats as Raw | undefined) ?? {};
  const cache = (st.inactive_file as number | undefined) ?? (st.total_inactive_file as number | undefined) ?? 0;
  return Math.max(0, usage - cache);
}

export async function readDocker(get: Fetcher): Promise<NasDocker> {
  const [info, list, ver] = await Promise.all([get("/info") as Promise<Raw>, get("/containers/json?all=1") as Promise<Raw[]>, (get("/version") as Promise<Raw>).catch(() => ({}) as Raw)]);
  const containers: NasContainer[] = await Promise.all((list ?? []).map(async (c) => {
    const id = String(c.Id ?? "");
    const name = String(((c.Names as string[] | undefined) ?? [])[0] ?? id.slice(0, 12)).replace(/^\//, "");
    const state = String(c.State ?? "");
    const [detail, stats] = await Promise.all([
      (get(`/containers/${id}/json`) as Promise<Raw>).catch(() => ({}) as Raw),
      state === "running" ? (get(`/containers/${id}/stats?stream=false`) as Promise<Raw>).catch(() => null) : Promise.resolve(null),
    ]);
    const st = (detail.State as Raw | undefined) ?? {};
    const mem = stats ? memUsage(stats) : null;
    return {
      id: id.slice(0, 12), name, image: String(c.Image ?? ""), state, status: String(c.Status ?? ""),
      health: ((st.Health as Raw | undefined)?.Status as string | undefined) ?? null,
      restarts: Number(detail.RestartCount ?? 0), started_at: (st.StartedAt as string | undefined) ?? null,
      cpu: stats ? cpuPercent(stats) : null, mem, mem_limit: stats ? (((stats.memory_stats as Raw | undefined)?.limit as number | undefined) ?? null) : null,
    };
  }));
  containers.sort((a, b) => (a.state === b.state ? a.name.localeCompare(b.name) : a.state === "running" ? -1 : 1));
  return { version: String(ver.Version ?? info.ServerVersion ?? ""), containers, mem_total: (info.MemTotal as number | undefined) ?? null, cpus: (info.NCPU as number | undefined) ?? null };
}
