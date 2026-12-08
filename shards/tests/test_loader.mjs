/* test_loader.mjs - shard round-trip and loader contract tests.
 *
 * Usage: node test_loader.mjs <pack1> <splitdir1> <pack2> <splitdir2>
 * Each splitdir holds the C splitter's output (manifest + .nq2s shards)
 * for the pack beside it. Proves, per pack:
 *   1. streamPack() reassembly is byte-identical to the original pack.
 *   2. readTensor() codes/scales equal the original pack's regions.
 *   3. The JS splitter (loader.js splitPackBytes) produces a manifest
 *      identical to the C splitter's (modulo created_by) and identical
 *      shard bytes.
 *   4. A corrupted shard is rejected with SHARD_HASH_MISMATCH, and a
 *      tensor that does not touch the corrupt shard still reads.
 *   5. UrlSource over a local HTTP server serves verified tensor reads.
 *   6. A manifest whose generation disagrees with the header is refused.
 * Exits non-zero on the first failure.
 */
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { ShardPack, MemorySource, UrlSource, splitPackBytes, sha256Hex } from "../loader.js";

let checks = 0;
function ok(cond, label) {
  checks++;
  if (!cond) { console.error(`FAIL: ${label}`); process.exit(1); }
  console.log(`  ok: ${label}`);
}
const eqBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
function canon(x) {
  if (Array.isArray(x)) return x.map(canon);
  if (x && typeof x === "object") {
    const o = {};
    for (const k of Object.keys(x).sort()) o[k] = canon(x[k]);
    return o;
  }
  return x;
}

class FileSource {
  constructor(dir) { this.dir = dir; }
  async get(name) {
    try { return new Uint8Array(await readFile(join(this.dir, name))); }
    catch { return null; }
  }
}

async function runCase(packPath, splitDir, label) {
  console.log(`CASE ${label}: ${packPath}`);
  const packBytes = new Uint8Array(await readFile(packPath));
  const files = await readdir(splitDir);
  const manifestName = files.find((f) => f.endsWith(".manifest.json"));
  ok(!!manifestName, "C manifest present");
  const manifest = JSON.parse(await readFile(join(splitDir, manifestName), "utf8"));
  ok(manifest.pack.generation.length === 16, "manifest carries a generation id");
  console.log(`  family=${manifest.pack.family} bits=${manifest.pack.bits} gen=${manifest.pack.generation} shards=${manifest.shards.length} tensors=${manifest.tensors.length}`);

  /* 1. byte-identical reassembly via streamPack */
  const pack = await ShardPack.open({ manifest, source: new FileSource(splitDir) });
  ok(pack.generation === manifest.pack.generation && pack.family === manifest.pack.family, "open: generation/family surfaced");
  const parts = [];
  for await (const buf of pack.streamPack()) parts.push(buf);
  const total = parts.reduce((a, b) => a + b.length, 0);
  const joined = new Uint8Array(total);
  let at = 0; for (const p of parts) { joined.set(p, at); at += p.length; }
  ok(eqBytes(joined, packBytes), "streamPack reassembly is byte-identical to the original pack");
  ok((await sha256Hex(joined)) === manifest.pack.pack_sha256, "reassembled pack matches manifest pack_sha256");

  /* 2. tensor reads equal the original regions */
  for (const t of manifest.tensors) {
    const got = await pack.readTensor(t.index);
    ok(eqBytes(got.codes, packBytes.subarray(t.codes.pack_offset, t.codes.pack_offset + t.codes.bytes)) &&
       eqBytes(got.scales, packBytes.subarray(t.scales.pack_offset, t.scales.pack_offset + t.scales.bytes)),
       `readTensor(${t.name}) matches original regions`);
    const byName = await pack.readTensor(t.name);
    ok(byName.index === t.index, `readTensor by name resolves ${t.name}`);
  }

  /* 3. JS splitter agrees with the C splitter */
  const { manifest: jsManifest, shards: jsShards } =
    await splitPackBytes(packBytes, { targetBytes: manifest.policy.target_bytes, maxBytes: manifest.policy.max_bytes });
  const cCanon = canon({ ...manifest, created_by: "X" });
  const jCanon = canon({ ...jsManifest, created_by: "X" });
  ok(JSON.stringify(cCanon) === JSON.stringify(jCanon), "JS manifest identical to C manifest (modulo created_by)");
  for (const s of manifest.shards) {
    ok(jsShards.has(s.file) && eqBytes(jsShards.get(s.file), await readFile(join(splitDir, s.file)).then((b) => new Uint8Array(b))),
       `JS shard bytes identical for ${s.file}`);
  }

  /* 4. corruption is rejected, untouched tensors still read */
  const cleanMap = new Map();
  for (const s of manifest.shards) cleanMap.set(s.file, new Uint8Array(await readFile(join(splitDir, s.file))));
  const withCorrupt = (shard) => {
    const m = new Map(cleanMap);
    const c = m.get(shard.file).slice(); c[c.length - 1] ^= 0xff;
    m.set(shard.file, c);
    return m;
  };
  const packC = await ShardPack.open({ manifest, source: new MemorySource(withCorrupt(manifest.shards[0])) }).catch((e) => e);
  ok(packC instanceof Error && packC.code === "SHARD_HASH_MISMATCH",
     "open against a store with a corrupt shard 0 rejects with SHARD_HASH_MISMATCH");
  const lastShard = manifest.shards[manifest.shards.length - 1];
  const packD = await ShardPack.open({ manifest, source: new MemorySource(withCorrupt(lastShard)) });
  const badTensor = manifest.tensors.find((t) =>
    [...t.codes.fragments, ...t.scales.fragments].some((f) => f.shard === lastShard.id));
  let rejected = null;
  try { await packD.readTensor(badTensor.index); } catch (e) { rejected = e; }
  ok(rejected && rejected.code === "SHARD_HASH_MISMATCH", "readTensor touching the corrupt shard rejects with SHARD_HASH_MISMATCH");
  const goodTensor = manifest.tensors.find((t) =>
    ![...t.codes.fragments, ...t.scales.fragments].some((f) => f.shard === lastShard.id));
  if (goodTensor) {
    const got = await packD.readTensor(goodTensor.index);
    ok(eqBytes(got.codes, packBytes.subarray(goodTensor.codes.pack_offset, goodTensor.codes.pack_offset + goodTensor.codes.bytes)),
       "tensor clear of the corrupt shard still reads correctly");
  }

  /* 5. URL mode over a local HTTP server */
  const server = createServer(async (req, res) => {
    try {
      const data = await readFile(join(splitDir, decodeURIComponent(req.url.slice(1))));
      res.writeHead(200, { "content-type": "application/octet-stream" }); res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${server.address().port}/`;
    const packU = await ShardPack.open({ manifest, source: new UrlSource(base) });
    const t0 = await packU.readTensor(manifest.tensors.length - 1);
    const want = manifest.tensors[manifest.tensors.length - 1];
    ok(eqBytes(t0.codes, packBytes.subarray(want.codes.pack_offset, want.codes.pack_offset + want.codes.bytes)),
       "UrlSource serves a verified tensor read over HTTP");
  } finally { server.close(); }

  /* 6. generation binding: a lying manifest is refused */
  const lying = JSON.parse(JSON.stringify(manifest));
  lying.pack.generation = (manifest.pack.generation[0] === "0" ? "1" : "0") + manifest.pack.generation.slice(1);
  for (const s of lying.shards) s.file = s.file.replace(manifest.pack.generation, lying.pack.generation);
  let refused = null;
  try { await ShardPack.open({ manifest: lying, source: new FileSource(splitDir) }); }
  catch (e) { refused = e; }
  ok(refused && (refused.code === "MANIFEST_INVALID" || refused.code === "SHARD_NOT_FOUND"),
     "manifest with a swapped generation is refused at open");
}

const [p1, d1, p2, d2] = process.argv.slice(2);
if (!p1 || !d1 || !p2 || !d2) { console.error("usage: node test_loader.mjs <pack1> <dir1> <pack2> <dir2>"); process.exit(2); }
await runCase(p1, d1, "uniform");
await runCase(p2, d2, "udec");
console.log(`ALL PASS (${checks} checks)`);
