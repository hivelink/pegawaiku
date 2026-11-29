import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { executeAction, processNasActions, resolveNasPath, moveFile } from "../src/lib/nas/actions";
import { fullHash } from "../src/lib/nas/indexer";

/** Supabase palsu di memori: cukup untuk select/eq/in/contains/maybeSingle/update/delete/insert yang dipakai aksi NAS. */
function fakeDb(tables: Record<string, Record<string, unknown>[]>) {
  const q = (table: string) => {
    const filters: ((r: Record<string, unknown>) => boolean)[] = [];
    let op: "select" | "update" | "delete" = "select", patch: Record<string, unknown> = {}, single = false, limit = Infinity, returning = false;
    const run = () => {
      const rows = (tables[table] ??= []).filter((r) => filters.every((f) => f(r)));
      if (op === "delete") { tables[table] = tables[table].filter((r) => !rows.includes(r)); return { data: null, error: null }; }
      if (op === "update") { rows.forEach((r) => Object.assign(r, patch)); return { data: returning ? rows : null, error: null }; }
      const out = rows.slice(0, limit);
      return { data: single ? out[0] ?? null : out, error: null, count: out.length };
    };
    const b = {
      select: () => { if (op !== "select") returning = true; return b; },
      eq: (k: string, v: unknown) => { filters.push((r) => r[k] === v); return b; },
      in: (k: string, v: unknown[]) => { filters.push((r) => v.includes(r[k])); return b; },
      contains: (k: string, v: Record<string, unknown>) => { filters.push((r) => Object.entries(v).every(([kk, vv]) => (r[k] as Record<string, unknown>)?.[kk] === vv)); return b; },
      order: () => b, limit: (n: number) => { limit = n; return b; },
      maybeSingle: () => { single = true; return Promise.resolve(run()); },
      update: (p: Record<string, unknown>) => { op = "update"; patch = p; return b; },
      delete: () => { op = "delete"; return b; },
      insert: (row: Record<string, unknown>) => { tables[table].push(row); return Promise.resolve({ error: null }); },
      then: (res: (v: unknown) => void, rej: (e: unknown) => void) => Promise.resolve(run()).then(res, rej),
    };
    return b;
  };
  return { from: q } as unknown as SupabaseClient;
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "nasact-"));
  await mkdir(join(root, "Photos", "2024"), { recursive: true });
  await mkdir(join(root, "Document"), { recursive: true });
  return root;
}

test("aksi NAS: lokasi diperiksa ketat", async () => {
  const root = "/nas", shares = ["Photos", "Document"];
  assert.equal(resolveNasPath(root, shares, "Photos/2024/a.jpg").rel, "2024/a.jpg");
  assert.equal(resolveNasPath(root, shares, "Photos/_Duplikat/2024/a.jpg").rel, "_Duplikat/2024/a.jpg");
  for (const bad of ["Photos/../etc/passwd", "Photos/a/../../x", "Lain/a.jpg", "Photos", "Photos/", "Photos/@eaDir/x", "Photos/#recycle/x", "Photos/.ssh/key", "/etc/passwd"]) {
    assert.throws(() => resolveNasPath(root, shares, bad), Error, bad);
  }
});

test("aksi NAS: pindah tidak pernah menimpa, tidak mengikuti symlink", async () => {
  const root = await setup();
  try {
    await writeFile(join(root, "Photos", "a.jpg"), "A");
    await writeFile(join(root, "Photos", "b.jpg"), "B");
    await assert.rejects(moveFile(join(root, "Photos", "a.jpg"), join(root, "Photos", "b.jpg")), /tujuan sudah ada/);
    assert.equal(await readFile(join(root, "Photos", "b.jpg"), "utf8"), "B");
    // symlink butuh hak khusus di Windows; di NAS (Linux) selalu bisa diuji
    const linked = await symlink(join(root, "Photos", "a.jpg"), join(root, "Photos", "link.jpg")).then(() => true, (e) => { if ((e as NodeJS.ErrnoException).code === "EPERM") return false; throw e; });
    if (linked) await assert.rejects(moveFile(join(root, "Photos", "link.jpg"), join(root, "Photos", "c.jpg")), /bukan file biasa/);
    await moveFile(join(root, "Photos", "a.jpg"), join(root, "Photos", "2025", "07", "a.jpg"));
    assert.ok(existsSync(join(root, "Photos", "2025", "07", "a.jpg")) && !existsSync(join(root, "Photos", "a.jpg")));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("aksi NAS: kembar dipindah ke _Duplikat setelah isi dicek ulang; yang berubah dilewati; bisa dikembalikan", async () => {
  const root = await setup();
  try {
    const body = Buffer.alloc(200 * 1024, 3);
    await writeFile(join(root, "Photos", "2024", "asli.jpg"), body);
    await writeFile(join(root, "Photos", "salinan.jpg"), body);
    await writeFile(join(root, "Document", "salinan.jpg"), body);
    await writeFile(join(root, "Document", "berubah.jpg"), Buffer.alloc(200 * 1024, 4)); // indeks bilang kembar, tapi isinya sudah lain
    const hash = await fullHash(join(root, "Photos", "2024", "asli.jpg"));
    const org = "o1";
    const tables: Record<string, Record<string, unknown>[]> = {
      nas_files: [
        { id: 1, org_id: org, share: "Photos", path: "2024/asli.jpg", size: body.length, hash },
        { id: 2, org_id: org, share: "Photos", path: "salinan.jpg", size: body.length, hash },
        { id: 3, org_id: org, share: "Document", path: "salinan.jpg", size: body.length, hash },
        { id: 4, org_id: org, share: "Document", path: "berubah.jpg", size: body.length, hash },
      ],
      nas_actions: [],
    };
    const d = { sb: fakeDb(tables), orgId: org, root, shares: ["Document", "Photos"] };
    const out = await executeAction(d, { kind: "quarantine_duplicates", payload: { groups: [{ hash, keep: "Photos/2024/asli.jpg" }] } });
    assert.match(out.result, /^2 salinan dipindah ke _Duplikat/);
    assert.match(out.result, /berubah\.jpg: isinya berbeda/);
    assert.ok(existsSync(join(root, "Photos", "2024", "asli.jpg")), "yang disimpan tetap di tempat");
    assert.ok(existsSync(join(root, "Photos", "_Duplikat", "salinan.jpg")) && existsSync(join(root, "Document", "_Duplikat", "salinan.jpg")));
    assert.ok(existsSync(join(root, "Document", "berubah.jpg")), "file yang isinya berubah tidak disentuh");
    assert.deepEqual(tables.nas_files.map((r) => r.id).sort(), [1, 4]);
    assert.deepEqual(out.log, [{ from: "Photos/salinan.jpg", to: "Photos/_Duplikat/salinan.jpg" }, { from: "Document/salinan.jpg", to: "Document/_Duplikat/salinan.jpg" }]);

    // dikembalikan lewat aksi restore
    tables.nas_actions.push({ id: "a1", org_id: org, kind: "quarantine_duplicates", status: "done", log: out.log });
    const back = await executeAction(d, { kind: "restore", payload: { action_id: "a1" } });
    assert.match(back.result, /2 dari 2 file dipindah/);
    assert.ok(existsSync(join(root, "Photos", "salinan.jpg")) && existsSync(join(root, "Document", "salinan.jpg")));
    tables.nas_actions.push({ id: "r1", org_id: org, kind: "restore", status: "done", payload: { action_id: "a1" } });
    await assert.rejects(executeAction(d, { kind: "restore", payload: { action_id: "a1" } }), /sudah pernah dikembalikan/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("aksi NAS: kelompokkan memindah file dan memperbarui indeks; langkah tak aman dilewati", async () => {
  const root = await setup();
  try {
    await writeFile(join(root, "Photos", "IMG_1.jpg"), "1");
    await writeFile(join(root, "Photos", "IMG_2.jpg"), "2");
    const tables: Record<string, Record<string, unknown>[]> = { nas_files: [{ id: 1, org_id: "o", share: "Photos", path: "IMG_1.jpg", name: "IMG_1.jpg" }], nas_actions: [] };
    const d = { sb: fakeDb(tables), orgId: "o", root, shares: ["Photos"] };
    const out = await executeAction(d, { kind: "move", payload: { moves: [
      { from: "Photos/IMG_1.jpg", to: "Photos/2023/07/IMG_1.jpg" },
      { from: "Photos/IMG_2.jpg", to: "Photos/../../luar.jpg" },
      { from: "Photos/tidak-ada.jpg", to: "Photos/x.jpg" },
    ] } });
    assert.match(out.result, /^1 dari 3 file dipindah\. 2 dilewati/);
    assert.ok(existsSync(join(root, "Photos", "2023", "07", "IMG_1.jpg")) && existsSync(join(root, "Photos", "IMG_2.jpg")));
    assert.deepEqual([tables.nas_files[0].path, tables.nas_files[0].name, tables.nas_files[0].category], ["2023/07/IMG_1.jpg", "IMG_1.jpg", "foto"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("aksi NAS: antrean — hanya queued yang dijalankan, restart pekerja sendiri ditolak, restart kedaluwarsa tidak dijalankan", async () => {
  const now = new Date().toISOString(), old = new Date(Date.now() - 30 * 60_000).toISOString();
  const tables: Record<string, Record<string, unknown>[]> = { nas_actions: [
    { id: "p", org_id: "o", kind: "container_restart", payload: { name: "netku" }, status: "proposed", created_at: now },
    { id: "q1", org_id: "o", kind: "container_restart", payload: { name: "pegawaiku-asisten" }, status: "queued", created_at: now },
    { id: "q2", org_id: "o", kind: "container_restart", payload: { name: "netku" }, status: "queued", created_at: old },
    { id: "q3", org_id: "o", kind: "container_restart", payload: { name: "netku" }, status: "queued", created_at: now },
  ] };
  const realFetch = globalThis.fetch; const hits: string[] = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => { hits.push(`${init?.method} ${String(url)}`); return new Response(null, { status: 204 }); }) as typeof fetch;
  try {
    const ran = await processNasActions({ sb: fakeDb(tables), orgId: "o", root: "/nas", shares: [], dockerProxy: "http://docker-proxy:2375" });
    assert.equal(ran, 3);
    const st = (id: string) => tables.nas_actions.find((a) => a.id === id)!;
    assert.equal(st("p").status, "proposed", "usulan belum disetujui tidak dijalankan");
    assert.equal(st("q1").status, "failed"); assert.match(String(st("q1").result), /pekerja ini sendiri/);
    assert.equal(st("q2").status, "failed"); assert.match(String(st("q2").result), /kedaluwarsa/);
    assert.equal(st("q3").status, "done");
    assert.deepEqual(hits, ["POST http://docker-proxy:2375/containers/netku/restart?t=10"]);
  } finally { globalThis.fetch = realFetch; }
});
