/* Hosted wiring smoke battery (2026-12-09): guards the two failures
 * the Dec 9 live acceptance tests found on the deployed page.
 *
 * Failure one (the silent no-op): the hosted pack source was offered
 * in the UI and the loader machinery (ShardPack over a source) was
 * complete, but the Load pack click handler demanded a local
 * tokenizer table file BEFORE dispatching on source... and since the
 * release carried no tokenizer and a first-time visitor has no such
 * file, the hosted button did nothing: no download, no progress, no
 * error, chat forever "no generation pack bound".
 *
 * Failure two (the CORS wall): once wired, the hosted flow fetched
 * the manifest from the github.com release download URL. Node's
 * fetch does not enforce CORS, so the node live proof passed; every
 * real browser killed the fetch ("manifest fetch failed: Failed to
 * fetch"), because the download route's 302 redirect carries no
 * Access-Control-Allow-Origin header. The api.github.com asset
 * route was then tried in a real browser too: its redirects carry
 * the header, but the final release-storage payload response does
 * not (MissingAllowOriginHeader), so release asset bytes are not
 * downloadable by any web page on either GitHub route (the full
 * chain evidence is in shards/HOSTING.md, "Browser CORS diagnosis").
 * The resolution (2026-12-09): the pack is mirrored byte-identically
 * on Hugging Face (JaydeeWetwork/tensorbeing-packs), whose file
 * downloads answer with Access-Control-Allow-Origin at every hop,
 * and the page fetches manifest, tokenizer and shards from there.
 *
 * The route the page now ships, and what this battery pins:
 *  (a) the wired handler: hosted source selected, NO files picked,
 *      clicking the real Load pack button reaches genLoadHosted,
 *      loads manifest, tokenizer and shards through the mirror
 *      seam, binds the pack in the bridge, reports progress stages
 *      in the status line on the way, and ends at "Pack bound";
 *  (b) the tokenizer record: genLoadHosted(null) fetches the table,
 *      holds it to its recorded length and SHA-256, and journals the
 *      fetch; a corrupted table refuses the load and binds nothing;
 *  (c) honest failure: when the manifest cannot be fetched, the
 *      click still answers in the status line ("Pack not bound:
 *      ..."), never silence, and nothing binds;
 *  (d) the route itself: the hosted source record names the
 *      Hugging Face mirror base and the mirror manifest and
 *      tokenizer URLs (never a github.com URL... app.js must not
 *      contain the releases/download route or the api.github.com
 *      route at all), the old unconditional tokenizer guard text is
 *      gone, and the mocked network in (a) is never asked for a
 *      github.com URL;
 *  (e) the shard refusal, when it comes, is reported as what it
 *      is: when the shard fetch dies before any bytes arrive, the
 *      status reports a network refusal against the mirror (naming
 *      the Access-Control-Allow-Origin contract the mirror was
 *      chosen for), and nothing binds;
 *  (f) the recorded values are the release's: the manifest file
 *      committed under shards/manifests/ names the recorded
 *      generation and pack SHA-256, and the repository's tokenizer
 *      table (the file the mirror's tokenizer was uploaded from)
 *      hashes to the recorded SHA-256 at the recorded length.
 *
 * The fetch is mocked (no live network in batteries); the live
 * release is exercised by engine-wasm/test/hosted_live_check.mjs
 * (node) and engine-wasm/test/hosted_browser_check.mjs (a real
 * browser). The hosted source record is pinned to a small fixture
 * release (the same crafted 200-byte pack shape phase5 uses),
 * because the handler consults the record's recorded pack SHA-256:
 * the wiring under test is the dispatch, the route and the
 * verification, not the fixture bytes.
 *
 * Run: node web/tests/hosted-wiring-smoke.mjs
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadApp, makeChecker, TESTS_DIR } from './harness.mjs';
import * as Loader from '../../shards/loader.js';

const check = makeChecker('hosted wiring smoke');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const REPO_ROOT = path.join(TESTS_DIR, '..', '..');

/* ---- the fixture release ---- */
const packBytes = new Uint8Array(200);
{
  const dv = new DataView(packBytes.buffer);
  dv.setUint32(32, 1, true);
  dv.setBigUint64(44, 0x5ffe91cf6e137a3dn, true);
  dv.setUint32(52, 8, true);
  for (let i = 100; i < 200; i++) packBytes[i] = i & 0xff;
}
const packSha = sha(packBytes);
const tokBytes = new Uint8Array(512);
for (let i = 0; i < tokBytes.length; i++) tokBytes[i] = (i * 7 + 3) & 0xff;
const tokSha = sha(tokBytes);
const manifest = {
  format: 'nq2-shard-manifest', version: 1, created_by: 'hosted-wiring battery fixture',
  pack: { family: 'uniform', flags: 8, bits: 4, container_version: 3, block: 128,
    generation: '5ffe91cf6e137a3d', pack_bytes: 200, pack_sha256: packSha,
    body_offset: 0, tensor_count: 1, total_weights: 0, total_groups: 0 },
  policy: { target_bytes: 200, max_bytes: 200 },
  shards: [{ id: 0, file: '5ffe91cf6e137a3d-s0000.nq2s', pack_offset: 0, bytes: 200, sha256: packSha }],
  tensors: [{ index: 0, name: 'fixture', rows: 1, cols: 1, groups_per_row: 1,
    codes: { pack_offset: 100, bytes: 50, fragments: [{ shard: 0, shard_offset: 100, bytes: 50 }] },
    scales: { pack_offset: 150, bytes: 50, fragments: [{ shard: 0, shard_offset: 150, bytes: 50 }] } }],
  signature: null,
};
function makeStub() {
  return {
    _state: 0, memfs: {},
    genAvailable() { return true; },
    genMissingExports() { return []; },
    genState() { return this._state; },
    memfsAdd(name, bytes) { this.memfs[name] = bytes; return { ok: true, name, bytes: bytes.length }; },
    genInit() { this._state = 1; return { ok: true, state: 1 }; },
  };
}

/* The mocked network models the shipped route's shape: one mirror
 * base, under which the manifest, the tokenizer table and the
 * shards all live. Every requested URL is recorded so the battery
 * can prove no github.com URL is ever used. */
function mockFetchFor({ manifestOk = true, corruptTok = false, shardRefused = false } = {}, seenUrls) {
  return async (url) => {
    if (seenUrls) seenUrls.push(String(url));
    if (url.endsWith('.manifest.json')) {
      if (!manifestOk) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, status: 200, json: async () => manifest,
        arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(manifest)).buffer };
    }
    if (url.endsWith('tokenizer-fixture.qwt')) {
      const bytes = corruptTok ? tokBytes.map((b, i) => (i === 10 ? b ^ 0xff : b)) : tokBytes;
      return { ok: true, status: 200, arrayBuffer: async () => bytes.slice().buffer };
    }
    if (url.endsWith('.nq2s')) {
      if (shardRefused) throw new TypeError('Failed to fetch');
      return { ok: true, status: 200, arrayBuffer: async () => packBytes.slice().buffer };
    }
    return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  };
}

/* Pin the page's hosted source record to the fixture release and
 * install the seams (real loader module, mocked fetch, stub bridge). */
function pinFixture(app, fetchImpl) {
  const { ctx } = app;
  const src = ctx.GEN_PACK_SOURCES.filter((s) => s.id === 'hosted-qwen2.5-1.5b-u4')[0];
  src.packSha256 = packSha;
  src.mirrorBase = 'fixture';
  src.manifestUrl = 'fixture/5ffe91cf6e137a3d.manifest.json';
  src.tokenizerUrl = 'fixture/tokenizer-fixture.qwt';
  src.tokenizerBytes = tokBytes.length;
  src.tokenizerSha256 = tokSha;
  ctx.genLoaderModule = Loader;
  ctx.fetch = fetchImpl;
  const stub = makeStub();
  ctx.window.TensorBeingsEngine = stub;
  return stub;
}

async function withFetch(fetchImpl, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try { return await fn(); } finally { globalThis.fetch = prev; }
}

/* ---- (d) the source record, the route pins, the handler's shape ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const src = ctx.GEN_PACK_SOURCES.filter((s) => s.id === 'hosted-qwen2.5-1.5b-u4')[0];
  check(!!src && src.tokenizer === 'tokenizer-qwen2.5.qwt1' && src.tokenizerBytes === 3170792
    && src.tokenizerSha256 === '1af4fd6101d914bc1344eef98d1bcd0436418f9eae5bec919d36d6db0186bdbc',
    'record: the hosted source names the release tokenizer asset with its recorded length and SHA-256');
  check(!!src && src.mirrorBase === 'https://huggingface.co/JaydeeWetwork/tensorbeing-packs/resolve/main'
    && src.mirrorRepo === 'JaydeeWetwork/tensorbeing-packs'
    && src.manifestUrl === 'https://huggingface.co/JaydeeWetwork/tensorbeing-packs/resolve/main/5ffe91cf6e137a3d.manifest.json'
    && src.tokenizerUrl === 'https://huggingface.co/JaydeeWetwork/tensorbeing-packs/resolve/main/tokenizer-qwen2.5.qwt1'
    && !('apiBase' in src) && !('baseUrl' in src) && !('baseUrl' in ctx.GEN_MODEL),
    'route: the hosted flow is pinned to the Hugging Face mirror base and its manifest and tokenizer URLs (no GitHub route anywhere in the record)');
  const appSrc = readFileSync(path.join(TESTS_DIR, '..', 'app.js'), 'utf8');
  check(appSrc.includes('https://huggingface.co/JaydeeWetwork/tensorbeing-packs/resolve/main'),
    'route: app.js names the Hugging Face mirror base the hosted flow fetches from');
  check(!appSrc.includes('releases/download'),
    'route: app.js contains no github.com release download URL (the route a browser cannot fetch)');
  check(!appSrc.includes('api.github.com/repos/'),
    'route: app.js contains no GitHub API base URL (the route is superseded by the mirror; the diagnosis prose may still name it)');
  check(!appSrc.includes('A tokenizer table file is needed either way'),
    'handler: the old unconditional tokenizer guard (the no-op) is gone from app.js');
  const btn = app.el('genPackLoadBtn');
  check(!!btn && Array.isArray(btn._listeners.click) && btn._listeners.click.length === 1,
    'handler: the Load pack button carries exactly one click listener after init');
}

/* ---- (f) the recorded values are the release's own ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const src = ctx.GEN_PACK_SOURCES.filter((s) => s.id === 'hosted-qwen2.5-1.5b-u4')[0];
  const committed = JSON.parse(readFileSync(path.join(REPO_ROOT,
    'shards', 'manifests', '5ffe91cf6e137a3d.manifest.json'), 'utf8'));
  check(committed.pack.generation === src.generation
    && committed.pack.pack_sha256 === src.packSha256
    && committed.pack.pack_bytes === 796049688 && committed.shards.length === 25,
    'committed manifest: the manifest names the recorded generation, pack SHA-256, byte count and 25 shards');
  const table = readFileSync(path.join(REPO_ROOT,
    'engine-wasm', 'test', 'tok-vectors', 'qwen25.qwt'));
  check(table.length === src.tokenizerBytes && sha(table) === src.tokenizerSha256,
    'committed tokenizer: the table the mirror was uploaded from is the recorded length and hashes to the recorded SHA-256');
}

/* ---- (a) the wired handler, visitor state: no files at all ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const seenUrls = [];
  const stub = pinFixture(app, mockFetchFor({}, seenUrls));
  const statusEl = app.el('genPackStatus');
  const seen = [];
  let cur = statusEl.textContent;
  Object.defineProperty(statusEl, 'textContent', {
    get() { return cur; },
    set(v) { cur = String(v); seen.push(cur); },
  });
  const sel = app.el('genPackSource');
  sel.value = 'hosted-qwen2.5-1.5b-u4';
  const btn = app.el('genPackLoadBtn');
  await withFetch(ctx.fetch, async () => {
    for (const fn of btn._listeners.click) await fn();
  });
  check(ctx.genPack.bound === true && ctx.genReady() === true,
    'wired: with the hosted source selected and no files picked, clicking Load pack binds the pack');
  check(!!stub.memfs['being-pack.nq2'] && Buffer.from(stub.memfs['being-pack.nq2']).equals(Buffer.from(packBytes)),
    'wired: the pack bytes fed into engine memfs are the verified, reassembled fixture pack');
  check(!!stub.memfs['being-tokenizer.txt'] && Buffer.from(stub.memfs['being-tokenizer.txt']).equals(Buffer.from(tokBytes)),
    'wired: the tokenizer fed into engine memfs is the verified table the flow fetched, not a local file');
  check(seen.some((t) => /tokenizer table/.test(t))
    && seen.some((t) => /shard 1 of 1/.test(t))
    && /Pack bound:/.test(cur),
    'wired: the status line reported the tokenizer stage and the shard stage on the way, and ended at Pack bound');
  const tokEv = app.xlogOf('gen_hosted_tokenizer');
  check(tokEv.length === 1 && tokEv[0].data.sha256 === tokSha && tokEv[0].data.bytes === tokBytes.length,
    'wired: the tokenizer fetch is journaled with its verified SHA-256 and length');
  check(seenUrls.length > 0 && seenUrls.every((u) => !u.includes('releases/download') && !u.startsWith('https://github.com/')),
    'wired: the mocked network was never asked for a github.com URL (either browser-refused route)');
  check(seenUrls.some((u) => u === 'fixture/5ffe91cf6e137a3d-s0000.nq2s'),
    'wired: the shard was addressed through the mirror base');
}

/* ---- (b) the tokenizer refuses when corrupted ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const stub = pinFixture(app, mockFetchFor({ corruptTok: true }));
  const r = await withFetch(ctx.fetch, () =>
    ctx.genLoadHosted(null, { expectedPackSha256: packSha }));
  check(r.ok === false && /tokenizer SHA-256/.test(r.error || '') && ctx.genPack.bound === false
    && !stub.memfs['being-pack.nq2'],
    'tokenizer: a corrupted table is refused by SHA-256 and nothing is bound or fed to memfs');
}

/* ---- (c) honest failure at the button: manifest unreachable ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  pinFixture(app, mockFetchFor({ manifestOk: false }));
  const sel = app.el('genPackSource');
  sel.value = 'hosted-qwen2.5-1.5b-u4';
  const btn = app.el('genPackLoadBtn');
  await withFetch(ctx.fetch, async () => {
    for (const fn of btn._listeners.click) await fn();
  });
  const status = app.el('genPackStatus').textContent;
  check(ctx.genPack.bound === false && /^Pack not bound: manifest fetch failed/.test(status),
    'honest failure: an unreachable manifest answers in the status line (never silence) and binds nothing: ' + status);
}

/* ---- (e) the shard refusal is reported as what it is ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const stub = pinFixture(app, mockFetchFor({ shardRefused: true }));
  const r = await withFetch(ctx.fetch, () =>
    ctx.genLoadHosted(null, { expectedPackSha256: packSha }));
  check(r.ok === false && /hosted pack load failed/.test(r.error || '')
    && /Access-Control-Allow-Origin/.test(r.error || '')
    && /network failure/.test(r.error || '')
    && ctx.genPack.bound === false && !stub.memfs['being-pack.nq2'],
    'shard refusal: a shard fetch refused before any bytes arrive is reported as a network refusal against the CORS-clean mirror and binds nothing');
}

process.exit(check.finish() ? 0 : 1);
