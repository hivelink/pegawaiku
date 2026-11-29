/** Data dari NetKu (/api/v1, NetKu ≥ 1.10.0). Pekerja menyimpannya apa adanya di tabel netku_status. */

export const NETKU_KINDS = ["ringkasan", "perangkat", "ruijie"] as const;
export type NetkuKind = (typeof NETKU_KINDS)[number];

export type NetkuSummary = {
  router: { identity: string; board: string; version: string; uptime: string; cpu_pct: number | null; mem_pct: number | null; hdd_pct: number | null };
  health: { name: string; value: string; unit: string }[];
  wan: { name: string; comment: string; running: boolean; disabled: boolean; rx_bps: number | null; tx_bps: number | null }[];
  devices: { total: number | null; online: number | null; new: number | null; blocked: number | null };
  hotspot: { active: number; accounts: number; vouchers: number; vouchers_expired: number };
};

export type NetkuWifi = { ap: string; ssid: string; band: string; rssi: string; rate: string };
export type NetkuDevice = {
  mac: string; name: string; nickname: string; hostname: string; ip: string; vlan: string; vendor: string;
  online: boolean; new: boolean; first_seen: number | null; static: boolean; hotspot_user: string; blocked: boolean;
  wifi: NetkuWifi | null; reyee: { kind: string; sn: string } | null;
};

export type NetkuAp = { sn: string; name: string; ip: string; mac: string; model: string; firmware: string; online: boolean; clients: number; channel: string; band: string; chutil: string };
export type NetkuSwitch = { sn: string; name: string; model: string; ip: string; mac: string; firmware: string };
export type NetkuEswPort = { port: number; up: boolean; link: string; vlan: string; poe: string; rx_kbps: number | null; tx_kbps: number | null };
export type NetkuRuijie = {
  enabled: boolean; ok?: boolean; error?: string | null; partial?: boolean; network?: string;
  aps?: NetkuAp[]; switches?: NetkuSwitch[];
  esw?: { model: string; sn: string; ip: string; firmware: string; uptime: string; poe_total_w: number | null; ports: NetkuEswPort[] } | { error: string } | null;
  clients?: { total: number; per_ap: Record<string, { total: number; "2.4G": number; "5G": number }>; weak: { mac: string; name: string; ip: string; ap: string; band: string; rssi: number }[] };
};

export type NetkuStatusRow = { org_id: string; kind: NetkuKind; data: unknown; error: string | null; checked_at: string };
