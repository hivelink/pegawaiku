import snmp from "net-snmp";
import type { NasDisk, NasHealth, NasRaid } from "./types";

/**
 * Kesehatan NAS lewat SNMP (hanya baca, tanpa akun admin DSM). Aktifkan di DSM: Control Panel → Terminal & SNMP → SNMP.
 * OID dari "Synology DiskStation MIB Guide" (cabang 1.3.6.1.4.1.6574) + UCD-SNMP (CPU/memori, 1.3.6.1.4.1.2021).
 */

const SYN = "1.3.6.1.4.1.6574";
export const SCALARS = {
  systemStatus: `${SYN}.1.1.0`, temperature: `${SYN}.1.2.0`, powerStatus: `${SYN}.1.3.0`, systemFan: `${SYN}.1.4.1.0`, cpuFan: `${SYN}.1.4.2.0`,
  model: `${SYN}.1.5.1.0`, version: `${SYN}.1.5.3.0`, upgrade: `${SYN}.1.5.4.0`,
  cpuIdle: "1.3.6.1.4.1.2021.11.11.0", memTotal: "1.3.6.1.4.1.2021.4.5.0", memAvail: "1.3.6.1.4.1.2021.4.6.0", memBuffer: "1.3.6.1.4.1.2021.4.14.0", memCached: "1.3.6.1.4.1.2021.4.15.0",
} as const;
export const DISK_TABLE = `${SYN}.2.1.1`;
export const RAID_TABLE = `${SYN}.3.1.1`;

const DISK_STATUS: Record<number, string> = { 1: "Normal", 2: "Diinisialisasi", 3: "Belum diinisialisasi", 4: "Partisi sistem gagal", 5: "Rusak (crashed)" };
const DISK_HEALTH: Record<number, string> = { 1: "Normal", 2: "Peringatan", 3: "Kritis", 4: "Akan rusak" };
const RAID_STATUS: Record<number, string> = {
  1: "Normal", 2: "Memperbaiki", 3: "Migrasi", 4: "Memperluas", 5: "Menghapus", 6: "Membuat", 7: "Sinkronisasi", 8: "Cek paritas", 9: "Merakit",
  10: "Membatalkan", 11: "Terdegradasi", 12: "Rusak (crashed)", 13: "Data scrubbing", 14: "Deploying", 15: "Undeploying", 16: "Mount cache", 17: "Unmount cache",
  18: "Expanding unfinished SHR", 19: "Convert SHR ke pool", 20: "Migrasi SHR1→SHR2", 21: "Status tidak dikenal",
};
const UPGRADE: Record<number, string> = { 1: "Ada pembaruan DSM", 2: "Terbaru", 3: "Memeriksa", 4: "Tidak terhubung", 5: "Lainnya" };

type Val = number | string | Buffer | bigint | null | undefined;

/** Nilai SNMP → angka (Counter64 datang sebagai Buffer big-endian). */
export function toNum(v: Val): number | null {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "bigint") return Number(v);
  if (Buffer.isBuffer(v)) { let n = 0; for (const b of v) n = n * 256 + b; return v.length ? n : null; }
  const n = Number(v); return Number.isFinite(n) ? n : null;
}
const toStr = (v: Val) => (v == null ? "" : Buffer.isBuffer(v) ? v.toString("utf8") : String(v)).trim();

/** Bentuk data mentah (OID → nilai) menjadi NasHealth. Terpisah agar mudah diuji. */
export function parseHealth(sc: Record<string, Val>, disk: Record<string, Val>, raid: Record<string, Val>): NasHealth {
  const col = (tbl: Record<string, Val>, base: string, c: number) => {
    const m = new Map<string, Val>();
    for (const [oid, v] of Object.entries(tbl)) if (oid.startsWith(`${base}.${c}.`)) m.set(oid.slice(base.length + String(c).length + 2), v);
    return m;
  };
  const dId = col(disk, DISK_TABLE, 2), dModel = col(disk, DISK_TABLE, 3), dType = col(disk, DISK_TABLE, 4), dStatus = col(disk, DISK_TABLE, 5), dTemp = col(disk, DISK_TABLE, 6), dHealth = col(disk, DISK_TABLE, 13);
  const disks: NasDisk[] = [...dId.keys()].map((i) => {
    const st = toNum(dStatus.get(i)), hl = toNum(dHealth.get(i));
    const ok = (st == null || st === 1 || st === 2) && (hl == null || hl === 1);
    return { id: toStr(dId.get(i)), model: toStr(dModel.get(i)), type: toStr(dType.get(i)), status: hl != null && hl !== 1 ? DISK_HEALTH[hl] ?? `kode ${hl}` : DISK_STATUS[st ?? 0] ?? `kode ${st}`, ok, temp: toNum(dTemp.get(i)) };
  });
  const rName = col(raid, RAID_TABLE, 2), rStatus = col(raid, RAID_TABLE, 3), rFree = col(raid, RAID_TABLE, 4), rTotal = col(raid, RAID_TABLE, 5);
  const raids: NasRaid[] = [...rName.keys()].map((i) => {
    const st = toNum(rStatus.get(i));
    return { name: toStr(rName.get(i)), status: RAID_STATUS[st ?? 0] ?? `kode ${st}`, ok: st !== 11 && st !== 12 && st !== 21, total: toNum(rTotal.get(i)), free: toNum(rFree.get(i)) };
  });
  const ok = (k: keyof typeof SCALARS) => { const n = toNum(sc[SCALARS[k]]); return n == null ? null : n === 1; };
  const idle = toNum(sc[SCALARS.cpuIdle]);
  const kb = (k: keyof typeof SCALARS) => { const n = toNum(sc[SCALARS[k]]); return n == null ? null : n * 1024; };
  const avail = kb("memAvail"), buf = kb("memBuffer"), cached = kb("memCached");
  const up = toNum(sc[SCALARS.upgrade]);
  return {
    model: toStr(sc[SCALARS.model]), version: toStr(sc[SCALARS.version]), system_ok: ok("systemStatus"), temp: toNum(sc[SCALARS.temperature]),
    power_ok: ok("powerStatus"), fan_ok: ok("systemFan") === false || ok("cpuFan") === false ? false : ok("systemFan") ?? ok("cpuFan"),
    upgrade: up == null ? null : UPGRADE[up] ?? null, cpu: idle == null ? null : Math.max(0, Math.min(100, 100 - idle)),
    mem_total: kb("memTotal"), mem_avail: avail == null ? null : avail + (buf ?? 0) + (cached ?? 0), disks, raids,
  };
}

export type SnmpCfg = { host: string; community?: string; user?: string; authPass?: string; privPass?: string; authProto?: string; privProto?: string };

/** Konfigurasi dari env pekerja. null = SNMP belum diatur. */
export function snmpCfgFromEnv(env: NodeJS.ProcessEnv): SnmpCfg | null {
  const host = env.NAS_SNMP_HOST;
  if (!host) return null;
  if (env.NAS_SNMP_USER) return { host, user: env.NAS_SNMP_USER, authPass: env.NAS_SNMP_AUTH_PASS, privPass: env.NAS_SNMP_PRIV_PASS, authProto: env.NAS_SNMP_AUTH_PROTO, privProto: env.NAS_SNMP_PRIV_PROTO };
  if (env.NAS_SNMP_COMMUNITY) return { host, community: env.NAS_SNMP_COMMUNITY };
  return null;
}

function session(cfg: SnmpCfg) {
  // NAS yang sedang sibuk (mis. indeks file membaca disk berjam-jam) menjawab SNMP lebih lambat dari 5 dtk
  const opts = { port: 161, retries: 2, timeout: 10_000 };
  if (!cfg.user) return snmp.createSession(cfg.host, cfg.community ?? "public", { ...opts, version: snmp.Version2c });
  const auth = (cfg.authProto ?? "sha").toLowerCase(), priv = (cfg.privProto ?? "aes").toLowerCase();
  const user = {
    name: cfg.user,
    level: cfg.privPass ? snmp.SecurityLevel.authPriv : cfg.authPass ? snmp.SecurityLevel.authNoPriv : snmp.SecurityLevel.noAuthNoPriv,
    authProtocol: auth === "md5" ? snmp.AuthProtocols.md5 : snmp.AuthProtocols.sha, authKey: cfg.authPass,
    privProtocol: priv === "des" ? snmp.PrivProtocols.des : snmp.PrivProtocols.aes, privKey: cfg.privPass,
  };
  return snmp.createV3Session(cfg.host, user, { ...opts, version: snmp.Version3 });
}

type VB = { oid: string; value: Val };

export async function readHealth(cfg: SnmpCfg): Promise<NasHealth> {
  const s = session(cfg);
  try {
    const get = (oids: string[]) => new Promise<VB[]>((res, rej) => s.get(oids, (e: Error | null, vbs: VB[]) => (e ? rej(e) : res(vbs))));
    const walk = (oid: string) => new Promise<Record<string, Val>>((res, rej) => {
      const out: Record<string, Val> = {};
      s.subtree(oid, 20, (vbs: VB[]) => { for (const vb of vbs) if (!snmp.isVarbindError(vb)) out[vb.oid] = vb.value; }, (e: Error | null) => (e ? rej(e) : res(out)));
    });
    // satu OID yang tidak ada di DSM tertentu tidak boleh menggagalkan semuanya → ambil satu per satu
    const sc: Record<string, Val> = {};
    for (const oid of Object.values(SCALARS)) {
      try { const [vb] = await get([oid]); if (vb && !snmp.isVarbindError(vb)) sc[oid] = vb.value; }
      catch (e) { if (/timed? ?out|Timeout|authentication|Unknown user|decrypt/i.test((e as Error).message)) throw e; }
    }
    const [disk, raid] = await Promise.all([walk(DISK_TABLE).catch(() => ({})), walk(RAID_TABLE).catch(() => ({}))]);
    return parseHealth(sc, disk, raid);
  } finally { s.close(); }
}
