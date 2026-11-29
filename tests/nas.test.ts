import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanShare, needFullHash, fullHash, quickHash, skipEntry, type FileRec } from "../src/lib/nas/indexer";
import { categoryOf, extOf } from "../src/lib/nas/types";
import { parseHealth, toNum, SCALARS, DISK_TABLE, RAID_TABLE } from "../src/lib/nas/snmp";
import { cpuPercent, memUsage, readDocker } from "../src/lib/nas/docker";
import { readStorage } from "../src/lib/nas/loop";

test("nas: jenis file dari ekstensi", () => {
  assert.equal(categoryOf("IMG_0001.JPG"), "foto");
  assert.equal(categoryOf("film.mkv"), "video");
  assert.equal(categoryOf("Laporan.Final.PDF"), "dokumen");
  assert.equal(categoryOf("README"), "lainnya");
  assert.equal(extOf(".bashrc"), "");
});

test("nas: folder sistem Synology dan berkas tersembunyi dilewati", () => {
  for (const n of ["@eaDir", "#recycle", "#snapshot", ".DS_Store", "Thumbs.db", ".git"]) assert.equal(skipEntry(n), true, n);
  for (const n of ["Foto 2024", "a.jpg"]) assert.equal(skipEntry(n), false, n);
});

test("nas: indeks menemukan file kembar, memakai ulang sidik jari lama, dan tidak menyentuh file", async () => {
  const root = await mkdtemp(join(tmpdir(), "nas-"));
  try {
    const big = Buffer.alloc(300 * 1024, 7);
    const big2 = Buffer.from(big); big2[150 * 1024] = 9; // beda di tengah: qhash sama, isi beda
    await mkdir(join(root, "2024", "Liburan"), { recursive: true });
    await mkdir(join(root, "@eaDir"));
    await writeFile(join(root, "2024", "Liburan", "a.jpg"), big);
    await writeFile(join(root, "salinan-a.jpg"), big);
    await writeFile(join(root, "mirip-a.jpg"), big2);
    await writeFile(join(root, "kecil.txt"), "halo");
    await writeFile(join(root, "kecil-lagi.txt"), "halo");
    await writeFile(join(root, "@eaDir", "thumb.jpg"), "x");
    const t = new Date("2024-05-01T00:00:00Z"); for (const f of ["2024/Liburan/a.jpg", "salinan-a.jpg", "mirip-a.jpg"]) await utimes(join(root, f), t, t);

    const errors: string[] = [];
    const first = await scanShare(root, "Photos", new Map(), errors);
    assert.deepEqual([...first.keys()].sort(), ["2024/Liburan/a.jpg", "kecil-lagi.txt", "kecil.txt", "mirip-a.jpg", "salinan-a.jpg"]);
    assert.equal(errors.length, 0);
    // file kecil dibaca utuh → hash langsung terisi dan sama
    assert.ok(first.get("kecil.txt")!.hash && first.get("kecil.txt")!.hash === first.get("kecil-lagi.txt")!.hash);
    // file besar: hanya qhash; ketiganya calon kembar karena awal & akhirnya sama
    const cand = needFullHash([...first.values()]);
    assert.deepEqual(cand.map((r) => r.path).sort(), ["2024/Liburan/a.jpg", "mirip-a.jpg", "salinan-a.jpg"]);
    for (const r of cand) r.hash = await fullHash(join(root, r.path));
    assert.equal(first.get("2024/Liburan/a.jpg")!.hash, first.get("salinan-a.jpg")!.hash);
    assert.notEqual(first.get("2024/Liburan/a.jpg")!.hash, first.get("mirip-a.jpg")!.hash, "isi beda di tengah → bukan kembar");

    // putaran kedua: file tidak berubah → tidak dibaca ulang, tidak ditandai berubah
    const known = new Map<string, FileRec>([...first].map(([p, r]) => [p, { ...r, id: 1, dirty: false }]));
    const second = await scanShare(root, "Photos", known, []);
    assert.ok([...second.values()].every((r) => !r.dirty));
    assert.equal(second.get("salinan-a.jpg")!.hash, first.get("salinan-a.jpg")!.hash);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("nas: qhash file besar hanya membaca awal & akhir", async () => {
  const root = await mkdtemp(join(tmpdir(), "nas-"));
  try {
    const f = join(root, "x.bin");
    await writeFile(f, Buffer.alloc(200 * 1024, 1));
    const q = await quickHash(f, 200 * 1024);
    assert.equal(q.full, false);
    const g = join(root, "y.bin");
    await writeFile(g, Buffer.alloc(100 * 1024, 1));
    assert.equal((await quickHash(g, 100 * 1024)).full, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("nas: kapasitas volume dibaca dan folder di volume yang sama digabung", async () => {
  const root = await mkdtemp(join(tmpdir(), "nas-"));
  try {
    await mkdir(join(root, "A")); await mkdir(join(root, "B"));
    const s = await readStorage(root, ["A", "B", "tidak-ada"]);
    assert.equal(s.volumes.length, 1);
    assert.deepEqual(s.volumes[0].mounts, ["A", "B"]);
    assert.ok(s.volumes[0].total > 0 && s.volumes[0].free >= 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("nas: data SNMP Synology menjadi ringkasan kesehatan", () => {
  const sc = {
    [SCALARS.systemStatus]: 1, [SCALARS.temperature]: 41, [SCALARS.powerStatus]: 1, [SCALARS.systemFan]: 1, [SCALARS.cpuFan]: 1,
    [SCALARS.model]: Buffer.from("DS920+"), [SCALARS.version]: Buffer.from("DSM 7.2.2-72806"), [SCALARS.upgrade]: 2,
    [SCALARS.cpuIdle]: 88, [SCALARS.memTotal]: 3_900_000, [SCALARS.memAvail]: 500_000, [SCALARS.memBuffer]: 100_000, [SCALARS.memCached]: 1_400_000,
  };
  const disk = {
    [`${DISK_TABLE}.2.0`]: Buffer.from("Drive 1"), [`${DISK_TABLE}.3.0`]: Buffer.from("WD80EFZZ"), [`${DISK_TABLE}.4.0`]: Buffer.from("SATA"), [`${DISK_TABLE}.5.0`]: 1, [`${DISK_TABLE}.6.0`]: 38,
    [`${DISK_TABLE}.2.1`]: Buffer.from("Drive 2"), [`${DISK_TABLE}.3.1`]: Buffer.from("WD80EFZZ"), [`${DISK_TABLE}.4.1`]: Buffer.from("SATA"), [`${DISK_TABLE}.5.1`]: 1, [`${DISK_TABLE}.6.1`]: 40, [`${DISK_TABLE}.13.1`]: 2,
  };
  const raid = { [`${RAID_TABLE}.2.0`]: Buffer.from("Volume 1"), [`${RAID_TABLE}.3.0`]: 11, [`${RAID_TABLE}.4.0`]: Buffer.from([0x01, 0x00, 0x00, 0x00, 0x00]), [`${RAID_TABLE}.5.0`]: Buffer.from([0x07, 0x00, 0x00, 0x00, 0x00]) };
  const h = parseHealth(sc, disk, raid);
  assert.equal(h.model, "DS920+"); assert.equal(h.temp, 41); assert.equal(h.cpu, 12); assert.equal(h.system_ok, true); assert.equal(h.fan_ok, true);
  assert.equal(h.upgrade, "Terbaru");
  assert.equal(h.mem_total, 3_900_000 * 1024); assert.equal(h.mem_avail, 2_000_000 * 1024);
  assert.deepEqual(h.disks.map((d) => [d.id, d.ok, d.status, d.temp]), [["Drive 1", true, "Normal", 38], ["Drive 2", false, "Peringatan", 40]]);
  assert.deepEqual(h.raids.map((r) => [r.name, r.ok, r.status, r.total, r.free]), [["Volume 1", false, "Terdegradasi", 0x0700000000, 0x0100000000]]);
  assert.equal(toNum(Buffer.from([])), null);
});

test("nas: status Docker dari proxy hanya-baca", async () => {
  const calls: string[] = [];
  const get = async (p: string) => {
    calls.push(p);
    if (p === "/info") return { MemTotal: 8e9, NCPU: 4, ServerVersion: "24.0.2" };
    if (p === "/version") return { Version: "24.0.2" };
    if (p.startsWith("/containers/json")) return [
      { Id: "aaaaaaaaaaaaaaaa", Names: ["/netku"], Image: "netku:1.5.1", State: "running", Status: "Up 2 days (healthy)" },
      { Id: "bbbbbbbbbbbbbbbb", Names: ["/lama"], Image: "x", State: "exited", Status: "Exited (1) 3 days ago" },
    ];
    if (p === "/containers/aaaaaaaaaaaaaaaa/json") return { RestartCount: 2, State: { Health: { Status: "healthy" }, StartedAt: "2026-11-27T00:00:00Z" } };
    if (p === "/containers/bbbbbbbbbbbbbbbb/json") return { RestartCount: 0, State: {} };
    if (p.startsWith("/containers/aaaaaaaaaaaaaaaa/stats")) return {
      cpu_stats: { cpu_usage: { total_usage: 2_000_000 }, system_cpu_usage: 20_000_000, online_cpus: 4 },
      precpu_stats: { cpu_usage: { total_usage: 1_000_000 }, system_cpu_usage: 10_000_000 },
      memory_stats: { usage: 300, limit: 1000, stats: { inactive_file: 100 } },
    };
    throw new Error(`tak terduga ${p}`);
  };
  const d = await readDocker(get);
  assert.equal(d.version, "24.0.2");
  assert.deepEqual(d.containers.map((c) => [c.name, c.state, c.health, c.restarts, c.cpu, c.mem]), [["netku", "running", "healthy", 2, 40, 200], ["lama", "exited", null, 0, null, null]]);
  assert.ok(!calls.some((c) => c.startsWith("/containers/bbbbbbbbbbbbbbbb/stats")), "container mati tidak diminta stats");
  assert.equal(cpuPercent({}), null); assert.equal(memUsage({}), null);
});

test("nas: indeks menulis bertahap — isi folder tersimpan sebelum pengecekan isi file selesai", async () => {
  const { fakeSupabase } = await import("./fake-supabase");
  const { indexAll } = await import("../src/lib/nas/indexer");
  const root = await mkdtemp(join(tmpdir(), "nas-"));
  try {
    await mkdir(join(root, "Photos"), { recursive: true }); await mkdir(join(root, "Docs"), { recursive: true });
    const big = Buffer.alloc(300 * 1024, 5);
    await writeFile(join(root, "Photos", "a.jpg"), big); await writeFile(join(root, "Photos", "b.jpg"), big);
    await writeFile(join(root, "Docs", "x.txt"), "halo");
    const { sb, writes } = fakeSupabase({});
    const ac = new AbortController();
    // batalkan setelah folder dipindai tetapi sebelum hash penuh: kemajuan tetap harus sudah tersimpan
    const log = (m: string) => { if (m.includes("calon kembar")) ac.abort(); };
    await indexAll({ sb, orgId: "org1", root, shares: ["Docs", "Photos"], log, signal: ac.signal });
    const up = writes.filter((w) => w.table === "nas_files" && w.op === "upsert");
    const saved = up.flatMap((w) => w.payload as { path: string; hash: string | null }[]);
    assert.deepEqual(saved.map((r) => r.path).sort(), ["a.jpg", "b.jpg", "x.txt"]);
    assert.ok(saved.find((r) => r.path === "x.txt")!.hash, "file kecil langsung punya hash");
    assert.equal(saved.find((r) => r.path === "a.jpg")!.hash, null, "file besar belum di-hash saat dibatalkan");

    // putaran lengkap: hash penuh ditulis dan kedua salinan punya hash yang sama
    const full = fakeSupabase({}); 
    const st = await indexAll({ sb: full.sb, orgId: "org1", root, shares: ["Docs", "Photos"] });
    assert.ok(st.finished_at && st.hashed === 2);
    const last = new Map<string, string | null>();
    for (const w of full.writes.filter((x) => x.table === "nas_files" && x.op === "upsert")) for (const r of w.payload as { path: string; hash: string | null }[]) last.set(r.path, r.hash);
    assert.ok(last.get("a.jpg") && last.get("a.jpg") === last.get("b.jpg"));
  } finally { await rm(root, { recursive: true, force: true }); }
});
