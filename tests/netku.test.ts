import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeSupabase } from "./fake-supabase";
import { netkuCfgFromEnv, netkuGet, netkuOnce, type Fetcher } from "../src/lib/netku/loop";
import { netkuOverview } from "../src/lib/netku/tools";
import { classifyTool } from "../src/lib/autopilot/risk";

const cfg = { url: "http://netku:8088", token: "nk_rahasia" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const SUMMARY = {
  router: { identity: "RB4011", board: "RB4011iGS+", version: "7.16", uptime: "3d", cpu_pct: 4, mem_pct: 20, hdd_pct: 10 },
  health: [{ name: "temperature", value: "41", unit: "C" }],
  wan: [{ name: "ether1", comment: "Indihome", running: true, disabled: false, rx_bps: 12_000_000, tx_bps: 2_000_000 }],
  devices: { total: 3, online: 2, new: 1, blocked: 1 },
  hotspot: { active: 1, accounts: 2, vouchers: 5, vouchers_expired: 1 },
};
const DEVICES = [
  { mac: "AA:BB:CC:00:00:01", name: "MacBook-Indra", nickname: "", hostname: "MacBook-Indra", ip: "192.168.10.23", vlan: "VLAN10", vendor: "Apple", online: true, new: false, first_seen: 1, static: true, hotspot_user: "", blocked: false, wifi: { ap: "AP_Indoor", ssid: "SWT130", band: "5G", rssi: "-51", rate: "866M" }, reyee: null },
  { mac: "AA:BB:CC:00:00:02", name: "Xiaomi", nickname: "", hostname: "", ip: "192.168.20.9", vlan: "VLAN20", vendor: "Xiaomi", online: true, new: true, first_seen: Date.now() / 1000 - 7200, static: false, hotspot_user: "tamu1", blocked: false, wifi: null, reyee: null },
  { mac: "AA:BB:CC:00:00:03", name: "Asing", nickname: "", hostname: "", ip: "", vlan: "-", vendor: "", online: false, new: false, first_seen: null, static: false, hotspot_user: "", blocked: true, wifi: null, reyee: null },
];
const RUIJIE = { enabled: true, ok: true, aps: [{ sn: "G1", name: "AP_Porch", ip: "192.168.10.233", mac: "", model: "RAP2260(G)", firmware: "", online: true, clients: 11, channel: "6,149", band: "", chutil: "48,12" }], switches: [], esw: { error: "login switch gagal" }, clients: { total: 2, per_ap: { AP_Porch: { total: 2, "2.4G": 1, "5G": 1 } }, weak: [{ mac: "x", name: "Kindle-Ibu", ip: "", ap: "AP_Porch", band: "2.4G", rssi: -80 }] } };

test("netku: pengaturan dari env", () => {
  assert.equal(netkuCfgFromEnv({}), null);
  assert.equal(netkuCfgFromEnv({ NETKU_URL: "http://x" }), null);
  assert.deepEqual(netkuCfgFromEnv({ NETKU_URL: " http://192.168.50.10:8088/ ", NETKU_TOKEN: " nk_a " }), { url: "http://192.168.50.10:8088", token: "nk_a" });
});

test("netku: memanggil /api/v1 dengan token Bearer dan pesan galat jelas", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const f: Fetcher = async (url, init) => { seen.push({ url, auth: new Headers(init.headers).get("authorization") }); return json(200, { ok: true, data: { token: "pegawaiku" } }); };
  assert.deepEqual(await netkuGet(cfg, "saya", f), { token: "pegawaiku" });
  assert.deepEqual(seen, [{ url: "http://netku:8088/api/v1/saya", auth: "Bearer nk_rahasia" }]);

  await assert.rejects(netkuGet(cfg, "saya", async () => json(401, { ok: false, error: { code: "token_salah", message: "x" } })), /Token NetKu ditolak/);
  await assert.rejects(netkuGet(cfg, "saya", async () => new Response("<html>Not Found</html>", { status: 404 })), /perbarui NetKu ke versi 1\.10\.0/);
  await assert.rejects(netkuGet(cfg, "ringkasan", async () => json(502, { ok: false, error: { code: "router", message: "router tidak menjawab" } })), /NetKu: router tidak menjawab/);
  await assert.rejects(netkuGet(cfg, "saya", async () => { throw new Error("ECONNREFUSED"); }), /tidak terjangkau.*ECONNREFUSED/);
});

test("netku: satu putaran menyimpan tiga jenis data; yang gagal menyimpan galat tanpa menghapus data lama", async () => {
  const { sb, writes } = fakeSupabase({});
  const f: Fetcher = async (url) => url.endsWith("/ruijie") ? json(502, { ok: false, error: { code: "ruijie", message: "eWeb mati" } }) : json(200, { ok: true, data: url.endsWith("/perangkat") ? DEVICES : SUMMARY });
  const r = await netkuOnce({ sb, orgId: "org1", cfg, fetcher: f });
  assert.deepEqual(r, { ok: 2, failed: 1 });
  assert.deepEqual(writes.map((w) => [w.table, w.op, (w.payload as { kind: string }).kind]), [["netku_status", "upsert", "ringkasan"], ["netku_status", "upsert", "perangkat"], ["netku_status", "upsert", "ruijie"]]);
  const failed = writes[2].payload as Record<string, unknown>;
  assert.equal(failed.error, "NetKu: eWeb mati");
  assert.equal("data" in failed, false, "data lama tidak ditimpa null");
  assert.equal((writes[1].payload as { data: unknown[] }).data.length, 3);
});

test("netku: alat Arka membaca ringkasan, perangkat baru, pencarian, dan Ruijie", async () => {
  const now = new Date().toISOString();
  const { sb } = fakeSupabase({ netku_status: [
    { org_id: "org1", kind: "ringkasan", data: SUMMARY, error: null, checked_at: now },
    { org_id: "org1", kind: "perangkat", data: DEVICES, error: null, checked_at: now },
    { org_id: "org1", kind: "ruijie", data: RUIJIE, error: "eWeb lambat", checked_at: now },
  ] });
  const ctx = { supabase: sb, orgId: "org1" };
  const ring = await netkuOverview({}, ctx);
  assert.match(ring, /Router RB4011/);
  assert.match(ring, /ether1 \(Indihome\) hidup ↓12\.0 Mbps/);
  assert.match(ring, /3 total, 2 online, 1 baru/);

  const baru = await netkuOverview({ part: "baru" }, ctx);
  assert.match(baru, /1 cocok dari 3/);
  assert.match(baru, /Xiaomi .*BARU \(pertama terlihat 2 jam lalu\)/);
  assert.doesNotMatch(baru, /MacBook/);

  const cari = await netkuOverview({ part: "perangkat", query: "ap_indoor" }, ctx);
  assert.match(cari, /MacBook-Indra .*WiFi AP_Indoor 5G -51 dBm/);
  assert.match(await netkuOverview({ part: "perangkat", query: "asing" }, ctx), /DIBLOKIR/);

  const rj = await netkuOverview({ part: "ruijie" }, ctx);
  assert.match(rj, /Tarikan terakhir gagal: eWeb lambat/);
  assert.match(rj, /AP AP_Porch .*11 klien/);
  assert.match(rj, /Switch Easy-Smart: login switch gagal/);
  assert.match(rj, /Kindle-Ibu di AP_Porch 2\.4G: -80 dBm/);
});

test("netku: belum ada data → petunjuk pemasangan; alat dianggap aman (hanya membaca)", async () => {
  const { sb } = fakeSupabase({});
  assert.match(await netkuOverview({}, { supabase: sb, orgId: "org1" }), /NETKU_URL dan NETKU_TOKEN/);
  assert.equal(classifyTool("netku_overview", {}), "safe");
});
