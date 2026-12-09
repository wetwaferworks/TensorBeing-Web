/* loader.js - .nq2 shard loader for Tensor Beings — Web Edition (see SHARD-SPEC.md).
 *
 * Plain JS, ES module, no dependencies, no build step. Runs in browsers and
 * in Node >= 18 (tests). No Emscripten, no framework.
 *
 * What it does:
 *   - Opens a shard manifest (SHARD-SPEC.md section 4) against one or more
 *     sources (OPFS, a base URL, memory, or any object with get/put).
 *   - Releases shard bytes only after their SHA-256 matches the manifest.
 *   - Serves tensor-region reads (codes / scales) assembled from fragments,
 *     arbitrary pack slices, and in-order verified shard streams.
 *   - Imports: parses and validates a whole .nq2 pack in the browser, cuts
 *     it with the same algorithm as the reference C splitter (split_nq2.c),
 *     and stores shards + manifest into OPFS ("select a model locally,
 *     convert it on your own machine").
 *
 * The shard layer is format-neutral: it dispatches nothing itself, but it
 * surfaces pack.family / pack.flags / pack.bits verbatim so the engine
 * layer can select its decoder (decimal family flag 32 is the engine's
 * preferred family; uniform flag 8 remains supported).
 */

export class ShardError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "ShardError";
    this.code = code;
  }
}
const err = (code, msg, cause) => new ShardError(code, msg, cause ? { cause } : undefined);

/* ---------------- SHA-256 ---------------- */

let _subtle = null;
async function sha256Hex(bytes) {
  if (!_subtle) {
    if (globalThis.crypto?.subtle) _subtle = globalThis.crypto.subtle;
    else {
      try { _subtle = (await import("node:crypto")).webcrypto.subtle; }
      catch { throw err("SOURCE_ERROR", "no WebCrypto implementation available for SHA-256"); }
    }
  }
  const dig = await _subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(dig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------------- .nq2 container parsing (import path) ----------------
 * Mirrors the validation discipline of NTSE's up_open / ud_open and of
 * split_nq2.c: shapes, group counts, byte counts, alignment, bounds,
 * ordering, duplicate names, and totals must all agree before a single
 * shard is cut. All integers little-endian. */

const ALIGN = 256;
const udecHmax = (bits) => (bits === 8 ? 99 : bits === 12 ? 999 : 9999);

export function parsePack(bytes) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bad = (m) => { throw err("PACK_INVALID", m); };
  if (bytes.length < 80) bad("file too small to hold an NQ2 header");
  const magic = String.fromCharCode(...bytes.subarray(0, 3));
  if (magic !== "NQ2" || bytes[3] !== 0) bad("not an NQ2 stream");
  const ver = dv.getUint32(4, true), blk = dv.getUint32(8, true), ent = dv.getUint32(12, true);
  const totalW = dv.getBigUint64(16, true), totalG = dv.getBigUint64(24, true);
  const n = dv.getUint32(32, true);
  if (ver !== 3 || blk !== 128) bad("need container version 3, block 128");
  if (n === 0 || n > 100000) bad("tensor count out of range");
  if (BigInt(n) * 8n > BigInt(bytes.length)) bad("tensor count larger than the file");
  let pos = 36;
  const gc = [];
  for (let i = 0; i < n; i++) { gc.push(dv.getBigUint64(pos, true)); pos += 8; }
  const gen = dv.getBigUint64(pos, true); pos += 8;
  const flags = dv.getUint32(pos, true); pos += 4;
  const prm = []; for (let i = 0; i < 6; i++) { prm.push(dv.getUint32(pos, true)); pos += 4; }
  const body = dv.getBigUint64(pos, true); pos += 8;
  const bits = prm[0];
  let family;
  if (flags === 8) {
    family = "uniform";
    if (![4, 6, 8, 12].includes(bits)) bad("uniform bits not 4, 6, 8 or 12");
    if (prm[1] !== (1 << (bits - 1)) - 1 || prm[2] !== (1 << (bits - 1))) bad("inconsistent uniform header");
  } else if (flags === 32) {
    family = "udec";
    if (![8, 12, 16].includes(bits)) bad("UDEC bits not 8, 12 or 16");
    if (prm[1] !== udecHmax(bits) || prm[2] !== udecHmax(bits)) bad("inconsistent UDEC header");
  } else bad(`flags ${flags}, not 8 (uniform) or 32 (UDEC)`);
  if (prm[3] !== 1 || prm[4] !== 256 || prm[5] !== 0) bad("bad scale-format, alignment or reserved field");
  if (ent !== 2 ** bits) bad("entries field disagrees with bits");
  const gbytes = 16 * bits;
  const dec = new TextDecoder("utf-8", { fatal: true });
  const tensors = [];
  let sw = 0n, sg = 0n, hdrSize = 80n + 8n * BigInt(n);
  for (let i = 0; i < n; i++) {
    if (pos + 2 > bytes.length) bad("header truncated");
    const L = dv.getUint16(pos, true); pos += 2;
    if (L === 0 || L >= 160) bad("tensor name length out of range");
    if (pos + L + 44 > bytes.length) bad("header truncated");
    let name;
    try { name = dec.decode(bytes.subarray(pos, pos + L)); } catch { bad("tensor name is not valid UTF-8"); }
    if (name.includes("\0") || name.length !== L) bad("tensor name holds a zero byte or a multibyte character");
    pos += L;
    const rows = dv.getUint32(pos, true), cols = dv.getUint32(pos + 4, true), ngr = dv.getUint32(pos + 8, true);
    const coff = dv.getBigUint64(pos + 12, true), cbytes = dv.getBigUint64(pos + 20, true);
    const soff = dv.getBigUint64(pos + 28, true), sbytes = dv.getBigUint64(pos + 36, true);
    pos += 44;
    hdrSize += 46n + BigInt(L);
    const t = { index: i, name, rows, cols, groups_per_row: ngr,
                coff: Number(coff), cbytes: Number(cbytes), soff: Number(soff), sbytes: Number(sbytes) };
    if (rows === 0 || cols === 0 || ngr !== Math.ceil(cols / 128)) bad(`${name}: bad shape or group count`);
    if (BigInt(rows) * BigInt(ngr) !== gc[i]) bad(`${name}: group count disagrees with the group table`);
    if (cbytes !== BigInt(rows) * BigInt(ngr) * BigInt(gbytes) || sbytes !== BigInt(rows) * BigInt(ngr) * 2n)
      bad(`${name}: byte counts do not match its shape`);
    if (coff % 256n || soff % 256n) bad(`${name}: offset not 256-byte aligned`);
    if (coff < body || soff < coff + cbytes || soff + sbytes > BigInt(bytes.length))
      bad(`${name}: data lies outside the body or past the end of the file`);
    if (i > 0 && t.coff < tensors[i - 1].soff + tensors[i - 1].sbytes) bad(`${name}: overlaps the previous tensor`);
    if (tensors.some((x) => x.name === name)) bad(`tensor name ${name} appears twice`);
    sw += BigInt(rows) * BigInt(cols); sg += gc[i];
    tensors.push(t);
  }
  if (BigInt(pos) !== hdrSize) bad("header size mismatch");
  if (body !== (hdrSize + 255n) / 256n * 256n) bad("body offset is wrong");
  const last = tensors[n - 1];
  if (last.soff + last.sbytes !== bytes.length) bad("file does not end at the last tensor");
  if (sw !== totalW || sg !== totalG) bad("total weight or group count disagrees with the tensor table");
  return {
    family, flags, bits, generation: gen.toString(16).padStart(16, "0"),
    bodyOffset: Number(body), packBytes: bytes.length,
    totalWeights: Number(totalW), totalGroups: Number(totalG), tensors,
  };
}

/* ---------------- cut planning (identical to split_nq2.c) ---------------- */

function planShards(parsed, targetBytes, maxBytes) {
  const bnd = new Set([0, parsed.bodyOffset, parsed.packBytes]);
  for (const t of parsed.tensors) {
    bnd.add(t.coff); bnd.add(t.coff + t.cbytes);
    bnd.add(t.soff); bnd.add(t.soff + t.sbytes);
  }
  const sorted = [...bnd].sort((a, b) => a - b);
  const gbytes = 16 * parsed.bits;
  const pieces = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i], len = sorted[i + 1] - a;
    let stride = 0;
    for (const t of parsed.tensors) {
      if (a === t.coff && len === t.cbytes) { stride = t.groups_per_row * gbytes; break; }
      if (a === t.soff && len === t.sbytes) { stride = t.groups_per_row * 2; break; }
    }
    if (stride && len > maxBytes) {
      let rowsPer = Math.floor(maxBytes / stride); if (rowsPer < 1) rowsPer = 1;
      for (let off = 0; off < len;) {
        const take = Math.min(rowsPer * stride, len - off);
        pieces.push({ start: a + off, len: take }); off += take;
      }
    } else pieces.push({ start: a, len });
  }
  const shards = [];
  for (const p of pieces) {
    const cur = shards[shards.length - 1];
    if (cur && cur.bytes > 0 && (cur.bytes + p.len > targetBytes || cur.bytes + p.len > maxBytes))
      shards.push({ start: p.start, bytes: 0 });
    if (!shards.length) shards.push({ start: p.start, bytes: 0 });
    shards[shards.length - 1].bytes += p.len;
  }
  return shards.map((s, id) => ({
    id, file: `${parsed.generation}-s${String(id).padStart(4, "0")}.nq2s`,
    pack_offset: s.start, bytes: s.bytes,
  }));
}

function buildManifest(parsed, shards, shardHashes, packSha256, { targetBytes, maxBytes, createdBy }) {
  const region = (off, len) => {
    const fragments = [];
    for (const s of shards) {
      const ss = s.pack_offset, se = ss + s.bytes;
      if (se <= off || ss >= off + len) continue;
      const fs = Math.max(off, ss), fe = Math.min(off + len, se);
      fragments.push({ shard: s.id, shard_offset: fs - ss, bytes: fe - fs });
    }
    return { pack_offset: off, bytes: len, fragments };
  };
  return {
    format: "nq2-shard-manifest", version: 1, created_by: createdBy,
    pack: {
      family: parsed.family, flags: parsed.flags, bits: parsed.bits,
      container_version: 3, block: 128, generation: parsed.generation,
      pack_bytes: parsed.packBytes, pack_sha256: packSha256,
      body_offset: parsed.bodyOffset, tensor_count: parsed.tensors.length,
      total_weights: parsed.totalWeights, total_groups: parsed.totalGroups,
    },
    policy: { target_bytes: targetBytes, max_bytes: maxBytes },
    shards: shards.map((s, i) => ({ ...s, sha256: shardHashes[i] })),
    tensors: parsed.tensors.map((t) => ({
      index: t.index, name: t.name, rows: t.rows, cols: t.cols,
      groups_per_row: t.groups_per_row,
      codes: region(t.coff, t.cbytes), scales: region(t.soff, t.sbytes),
    })),
    signature: null,
  };
}

/** Split a whole pack held in memory. Returns { manifest, shards: Map<file, Uint8Array> }. */
export async function splitPackBytes(bytes, { targetBytes = 33554432, maxBytes = 50331648, createdBy = "loader.js 1.0" } = {}) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  const parsed = parsePack(bytes);
  const plan = planShards(parsed, targetBytes, maxBytes);
  const shards = new Map(), hashes = [];
  for (const s of plan) {
    const slice = bytes.slice(s.pack_offset, s.pack_offset + s.bytes);
    shards.set(s.file, slice);
    hashes.push(await sha256Hex(slice));
  }
  const manifest = buildManifest(parsed, plan, hashes, await sha256Hex(bytes), { targetBytes, maxBytes, createdBy });
  return { manifest, shards };
}

/* ---------------- sources ----------------
 * A source is any object with async get(name) -> Uint8Array (or null / a
 * SHARD_NOT_FOUND error for a miss) and optionally async put(name, bytes).
 * Misses fall through to the next configured source; bytes that fail hash
 * verification never do (SHARD-SPEC.md section 5). */

export class MemorySource {
  constructor(map = new Map()) { this.map = map instanceof Map ? map : new Map(Object.entries(map)); }
  async get(name) { return this.map.has(name) ? this.map.get(name) : null; }
  async put(name, bytes) { this.map.set(name, bytes); }
  async has(name) { return this.map.has(name); }
}

export class UrlSource {
  constructor(baseUrl) { this.base = baseUrl.endsWith("/") ? baseUrl : baseUrl + "/"; }
  async get(name) {
    let res;
    try { res = await fetch(this.base + name); }
    catch (e) { throw err("SOURCE_ERROR", `fetch failed for ${name}`, e); }
    if (res.status === 404) return null;
    if (!res.ok) throw err("SOURCE_ERROR", `HTTP ${res.status} fetching ${name}`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

export class OpfsSource {
  /** dirHandle: a FileSystemDirectoryHandle for the pack's directory. */
  constructor(dirHandle) { this.dir = dirHandle; }
  static async _root() {
    if (typeof navigator === "undefined" || !navigator.storage?.getDirectory)
      throw err("SOURCE_ERROR", "OPFS is not available in this environment");
    return navigator.storage.getDirectory();
  }
  /** Navigate tensorpets/packs/<gen>/ below the OPFS root. */
  static async open(gen, { create = false } = {}) {
    let dir = await OpfsSource._root();
    for (const part of ["tensorpets", "packs", gen])
      dir = await dir.getDirectoryHandle(part, { create });
    return new OpfsSource(dir);
  }
  async get(name) {
    let fh;
    try { fh = await this.dir.getFileHandle(name); }
    catch { return null; }
    return new Uint8Array(await (await fh.getFile()).arrayBuffer());
  }
  async put(name, bytes) {
    const fh = await this.dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(bytes); await w.close();
  }
  async has(name) {
    try { await this.dir.getFileHandle(name); return true; } catch { return false; }
  }
}

/* ---------------- the loader ---------------- */

function validateManifest(m) {
  const bad = (msg) => { throw err("MANIFEST_INVALID", msg); };
  if (!m || typeof m !== "object") bad("manifest is not an object");
  if (m.format !== "nq2-shard-manifest") bad("manifest format is not nq2-shard-manifest");
  if (m.version !== 1) bad(`manifest version ${m.version} not implemented by this loader`);
  if (!m.pack || typeof m.pack.generation !== "string" || !/^[0-9a-f]{16}$/.test(m.pack.generation))
    bad("manifest pack.generation missing or malformed");
  if (!Array.isArray(m.shards) || m.shards.length === 0) bad("manifest has no shards");
  let expect = 0;
  m.shards.forEach((s, i) => {
    if (s.id !== i) bad(`shard ${i}: id out of order`);
    if (s.pack_offset !== expect) bad(`shard ${i}: does not tile the pack (offset ${s.pack_offset}, expected ${expect})`);
    if (!(s.bytes > 0)) bad(`shard ${i}: empty shard`);
    if (!/^[0-9a-f]{64}$/.test(s.sha256 || "")) bad(`shard ${i}: sha256 missing or malformed`);
    expect += s.bytes;
  });
  if (expect !== m.pack.pack_bytes) bad("shards do not add up to pack.pack_bytes");
  if (!Array.isArray(m.tensors) || m.tensors.length !== m.pack.tensor_count) bad("tensor index size disagrees with pack.tensor_count");
  for (const t of m.tensors) {
    for (const part of ["codes", "scales"]) {
      const r = t[part];
      if (!r || !Array.isArray(r.fragments)) bad(`tensor ${t.name}: ${part} region malformed`);
      const sum = r.fragments.reduce((a, f) => a + f.bytes, 0);
      if (sum !== r.bytes) bad(`tensor ${t.name}: ${part} fragments sum to ${sum}, region is ${r.bytes}`);
      let cursor = r.pack_offset;
      for (const f of r.fragments) {
        const s = m.shards[f.shard];
        if (!s) bad(`tensor ${t.name}: fragment names unknown shard ${f.shard}`);
        if (s.pack_offset + f.shard_offset !== cursor) bad(`tensor ${t.name}: ${part} fragments are not contiguous in pack order`);
        cursor += f.bytes;
      }
    }
  }
  return m;
}

export class ShardPack {
  constructor(manifest, sources, { cacheBytes = 256 * 1024 * 1024 } = {}) {
    this.manifest = validateManifest(manifest);
    this.sources = Array.isArray(sources) ? sources : [sources];
    this.cacheBytes = cacheBytes;
    this._cache = new Map();       // shard id -> verified Uint8Array (insertion order = LRU order)
    this._cacheTotal = 0;
    this._inflight = new Map();    // shard id -> Promise<Uint8Array>
    this._byName = new Map(this.manifest.tensors.map((t) => [t.name, t]));
    this._headerChecked = false;
  }

  /** manifest: object. source/sources: one source or an ordered list. */
  static async open({ manifest, source, sources, cacheBytes } = {}) {
    const pack = new ShardPack(manifest, sources ?? source, { cacheBytes });
    await pack._checkHeader();
    return pack;
  }

  get generation() { return this.manifest.pack.generation; }
  get family() { return this.manifest.pack.family; }
  get flags() { return this.manifest.pack.flags; }
  get bits() { return this.manifest.pack.bits; }
  get tensorCount() { return this.manifest.tensors.length; }
  tensorMeta(ref) {
    const t = typeof ref === "number" ? this.manifest.tensors[ref] : this._byName.get(ref);
    if (!t) throw err("TENSOR_NOT_FOUND", `no tensor named or indexed ${ref}`);
    return t;
  }

  /* Read the pack header out of the shards and bind it to the manifest. */
  async _checkHeader() {
    if (this._headerChecked) return;
    const head = await this.readPackSlice(0, 36);
    const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const n = dv.getUint32(32, true);
    if (n !== this.manifest.pack.tensor_count) throw err("MANIFEST_INVALID", "header tensor count disagrees with the manifest");
    const mid = await this.readPackSlice(36, 8 * n + 12);
    const mdv = new DataView(mid.buffer, mid.byteOffset, mid.byteLength);
    const gen = mdv.getBigUint64(8 * n, true).toString(16).padStart(16, "0");
    const flags = mdv.getUint32(8 * n + 8, true);
    if (gen !== this.manifest.pack.generation)
      throw err("MANIFEST_INVALID", `header generation ${gen} does not match manifest generation ${this.manifest.pack.generation}`);
    if (flags !== this.manifest.pack.flags)
      throw err("MANIFEST_INVALID", `header flags ${flags} do not match manifest flags ${this.manifest.pack.flags}`);
    this._headerChecked = true;
  }

  async _fetchRaw(file) {
    for (const src of this.sources) {
      let out;
      try { out = await src.get(file); }
      catch (e) {
        if (e && e.code === "SHARD_NOT_FOUND") continue;
        throw e instanceof ShardError ? e : err("SOURCE_ERROR", `source failed on ${file}`, e);
      }
      if (out !== null && out !== undefined) return out instanceof Uint8Array ? out : new Uint8Array(out);
    }
    return null;
  }

  /** Verified shard bytes. The returned array is shared cache state: read-only. */
  async getShard(id) {
    const meta = this.manifest.shards[id];
    if (!meta) throw err("SHARD_NOT_FOUND", `no shard with id ${id}`);
    const hit = this._cache.get(id);
    if (hit) { this._cache.delete(id); this._cache.set(id, hit); return hit; }
    if (this._inflight.has(id)) return this._inflight.get(id);
    const job = (async () => {
      const bytes = await this._fetchRaw(meta.file);
      if (bytes === null) throw err("SHARD_NOT_FOUND", `shard ${meta.file} not held by any source`);
      if (bytes.length !== meta.bytes)
        throw err("SHARD_HASH_MISMATCH", `shard ${meta.file}: ${bytes.length} bytes, manifest says ${meta.bytes}`);
      const digest = await sha256Hex(bytes);
      if (digest !== meta.sha256)
        throw err("SHARD_HASH_MISMATCH", `shard ${meta.file}: sha256 ${digest}, manifest says ${meta.sha256}`);
      this._cache.set(id, bytes); this._cacheTotal += bytes.length;
      while (this._cacheTotal > this.cacheBytes && this._cache.size > 1) {
        const lru = this._cache.keys().next().value;
        this._cacheTotal -= this._cache.get(lru).length; this._cache.delete(lru);
      }
      return bytes;
    })();
    this._inflight.set(id, job);
    try { return await job; } finally { this._inflight.delete(id); }
  }

  /** Warm the cache for the given shard ids; resolves to per-id success flags. */
  async prefetch(ids) {
    const res = await Promise.allSettled(ids.map((id) => this.getShard(id)));
    return res.map((r) => r.status === "fulfilled");
  }

  async _readRegion(region) {
    const out = new Uint8Array(region.bytes);
    let offset = 0;
    const jobs = region.fragments.map((f) => {
      const at = offset; offset += f.bytes;
      return (async () => {
        const shard = await this.getShard(f.shard);
        out.set(shard.subarray(f.shard_offset, f.shard_offset + f.bytes), at);
      })();
    });
    await Promise.all(jobs);
    return out;
  }

  /** One region ("codes" or "scales") of one tensor, complete and verified. */
  async readTensorPart(ref, part) {
    if (part !== "codes" && part !== "scales") throw err("TENSOR_NOT_FOUND", `unknown tensor part ${part}`);
    await this._checkHeader();
    return this._readRegion(this.tensorMeta(ref)[part]);
  }

  /** A whole tensor: { index, name, rows, cols, groups_per_row, codes, scales }. */
  async readTensor(ref) {
    await this._checkHeader();
    const t = this.tensorMeta(ref);
    const [codes, scales] = await Promise.all([this._readRegion(t.codes), this._readRegion(t.scales)]);
    return { index: t.index, name: t.name, rows: t.rows, cols: t.cols, groups_per_row: t.groups_per_row, codes, scales };
  }

  /** Any byte range of the original pack, assembled from verified shards. */
  async readPackSlice(offset, length) {
    if (offset < 0 || length < 0 || offset + length > this.manifest.pack.pack_bytes)
      throw err("SOURCE_ERROR", `pack slice [${offset}, ${offset + length}) outside the pack`);
    const out = new Uint8Array(length);
    const jobs = [];
    for (const s of this.manifest.shards) {
      const ss = s.pack_offset, se = ss + s.bytes;
      if (se <= offset || ss >= offset + length) continue;
      jobs.push((async () => {
        const shard = await this.getShard(s.id);
        const fs = Math.max(offset, ss), fe = Math.min(offset + length, se);
        out.set(shard.subarray(fs - ss, fe - ss), fs - offset);
      })());
    }
    await Promise.all(jobs);
    return out;
  }

  /** Verified shard buffers in pack order, for whole-pack consumers. */
  async *streamPack() {
    for (const s of this.manifest.shards) yield await this.getShard(s.id);
  }
}

/* ---------------- OPFS import / open ---------------- */

/** Parse, cut, and store a user-selected pack into OPFS. Returns { manifest, pack }. */
export async function importPackToOpfs(fileOrBytes, opts = {}) {
  const bytes = fileOrBytes instanceof Uint8Array ? fileOrBytes : new Uint8Array(await fileOrBytes.arrayBuffer());
  const { manifest, shards } = await splitPackBytes(bytes, opts);
  const src = await OpfsSource.open(manifest.pack.generation, { create: true });
  for (const [name, data] of shards) await src.put(name, data);
  await src.put("manifest.json", new TextEncoder().encode(JSON.stringify(manifest, null, 2)));
  return { manifest, pack: await ShardPack.open({ manifest, source: src }) };
}

/** Store a pre-split shard set into OPFS, verifying every shard before writing it. */
export async function importShardsToOpfs(manifest, files) {
  validateManifest(manifest);
  const src = await OpfsSource.open(manifest.pack.generation, { create: true });
  const get = (name) => (files instanceof Map ? files.get(name) : files[name]);
  for (const s of manifest.shards) {
    const f = get(s.file);
    if (!f) throw err("SHARD_NOT_FOUND", `import set is missing ${s.file}`);
    const bytes = f instanceof Uint8Array ? f : new Uint8Array(await f.arrayBuffer());
    if (bytes.length !== s.bytes || (await sha256Hex(bytes)) !== s.sha256)
      throw err("SHARD_HASH_MISMATCH", `import set shard ${s.file} does not match the manifest`);
    await src.put(s.file, bytes);
  }
  await src.put("manifest.json", new TextEncoder().encode(JSON.stringify(manifest, null, 2)));
  return { manifest, pack: await ShardPack.open({ manifest, source: src }) };
}

/** Open a pack previously imported into OPFS, by generation id. */
export async function openFromOpfs(gen, opts = {}) {
  const src = await OpfsSource.open(gen);
  const raw = await src.get("manifest.json");
  if (raw === null) throw err("SHARD_NOT_FOUND", `no pack ${gen} in the OPFS store`);
  const manifest = JSON.parse(new TextDecoder().decode(raw));
  return ShardPack.open({ manifest, source: src, ...opts });
}

export { sha256Hex };
