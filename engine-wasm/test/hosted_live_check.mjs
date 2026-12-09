#!/usr/bin/env node
/* hosted_live_check.mjs — LIVE end-to-end proof of the hosted pack
 * path, against the real GitHub release. NOT part of the smoke
 * batteries: it needs the network and downloads ~800 MB.
 *
 * Stage A (the page's own loader code, live network): the smoke
 * harness loads web/app.js; genLoadHosted(null) runs with Node's
 * real fetch and the real shards/loader.js. The route is the one
 * the page ships after the 2026-12-09 browser CORS diagnosis
 * (shards/HOSTING.md): the manifest and the tokenizer table are the
 * same-origin copies committed in this repository, served here by
 * a tiny local static server standing in for the Pages origin
 * (Node has no page origin, so their URLs are the only values
 * pinned, to that server); the release's asset index and every
 * shard come from the LIVE weights-qwen2.5-1.5b-u4-v1 release
 * through the GitHub API, held to the values recorded in the page
 * (pack generation, pack SHA-256, tokenizer length and SHA-256).
 * The assembled pack must hash to the recorded pack SHA-256, and
 * the bench pack the converter built
 * (~/workspace/bench-tmp/qwen3-web/qwen2.5-1.5b-u4.nq2, when
 * present) must hash to the same value; the tokenizer bytes must
 * equal the repo's engine-wasm/test/tok-vectors/qwen25.qwt byte
 * for byte.
 *
 * What this check does NOT prove: browser fetchability. Node's
 * fetch does not enforce CORS, which is exactly how the original
 * github.com download route passed here while every browser
 * refused it. The browser evidence lives in hosted_browser_check.mjs.
 *
 * Stage B (the page's own dispatch, real engine): the captured
 * bytes bind through the real bridge (web/engine.js + the real
 * engine.wasm) via genLoadLocalBytes, the same call genLoadHosted
 * ends in; then sendChat asks one question and the page's dispatch
 * must answer with provenance 'model'. GEN_OPTS.maxTokens is
 * bounded to 6 for this check so the act completes in minutes at
 * wasm sampled speed; the reply is whatever the U4 pack says (its
 * known coarseness is a pack property, on record since the
 * generation campaign, not a loader property).
 *
 * Timings are printed per stage. This bench is shared and
 * contended; the numbers evidence completion, not throughput.
 *
 * Usage: node engine-wasm/test/hosted_live_check.mjs
 * Exit 0 = every check held.
 */
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadApp } from '../../web/tests/harness.mjs';
import * as Loader from '../../shards/loader.js';

const require = createRequire(import.meta.url);
const DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(DIR, '..', '..');
const BENCH_PACK = process.env.HOME + '/workspace/bench-tmp/qwen3-web/qwen2.5-1.5b-u4.nq2';
const REPO_TOK = path.join(DIR, 'tok-vectors', 'qwen25.qwt');
const EXPECTED_PACK_SHA = 'c057dfd7c81ebd794a7ecd43fc267cb63819172b69d26ce99d4f80720bb95239';
const EXPECTED_TOK_SHA = '1af4fd6101d914bc1344eef98d1bcd0436418f9eae5bec919d36d6db0186bdbc';

let failures = 0;
function check(ok, label) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + label);
  if (!ok) failures++;
}
const sha256Hex = (b) => createHash('sha256').update(b).digest('hex');
async function sha256File(p) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(p)) h.update(chunk);
  return h.digest('hex');
}
const now = () => (Date.now() / 1000).toFixed(1);

/* ---------------- Stage A: genLoadHosted against the live release ---------------- */
console.log('--- Stage A: the page\u2019s genLoadHosted(null) against the live release ---');
/* The same-origin stage, served from this repository exactly as
 * the Pages origin serves it. Only the two same-origin URLs are
 * pinned to this server; the API index and the shards are live. */
const originServer = createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(REPO, rel);
  if (!file.startsWith(REPO) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': rel.endsWith('.json') ? 'application/json' : 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((r) => originServer.listen(0, '127.0.0.1', r));
const ORIGIN = 'http://127.0.0.1:' + originServer.address().port;
const appA = await loadApp();
appA.pinEmotions();
appA.ctx.fetch = globalThis.fetch;
appA.ctx.genLoaderModule = Loader;
{
  const src = appA.ctx.GEN_PACK_SOURCES.filter((s) => s.id === 'hosted-qwen2.5-1.5b-u4')[0];
  src.manifestUrl = ORIGIN + '/shards/manifests/5ffe91cf6e137a3d.manifest.json';
  src.tokenizerUrl = ORIGIN + '/engine-wasm/test/tok-vectors/qwen25.qwt';
}
const captured = { memfs: {} };
appA.ctx.window.TensorBeingsEngine = {
  genAvailable() { return true; },
  genMissingExports() { return []; },
  genState() { return captured.memfs['being-pack.nq2'] ? 1 : 0; },
  memfsAdd(name, bytes) { captured.memfs[name] = bytes; return { ok: true, name, bytes: bytes.length }; },
  genInit() { return { ok: true, state: 1 }; },
};
const tA0 = Date.now();
let lastStage = '';
const rA = await appA.ctx.genLoadHosted(null, {
  onProgress(stage, info) {
    if (stage === 'shard') {
      if (info.done === 1 || info.done === info.total || info.done % 5 === 0)
        console.log('  [' + now() + 's] shard ' + info.done + '/' + info.total
          + ' (' + (info.bytes / 1048576).toFixed(0) + ' MB verified so far)');
    } else if (stage !== lastStage) {
      console.log('  [' + now() + 's] stage: ' + stage);
    }
    lastStage = stage;
  },
});
const tA = ((Date.now() - tA0) / 1000).toFixed(1);
check(rA.ok === true, 'Stage A: genLoadHosted(null) bound the hosted pack (' + tA + 's)'
  + (rA.ok ? '' : ': ' + rA.error));
const packBytes = captured.memfs['being-pack.nq2'];
const tokBytes = captured.memfs['being-tokenizer.txt'];
check(!!packBytes && packBytes.length === 796049688,
  'Stage A: assembled pack is 796,049,688 bytes (got ' + (packBytes && packBytes.length) + ')');
check(!!packBytes && sha256Hex(packBytes) === EXPECTED_PACK_SHA,
  'Stage A: assembled pack SHA-256 equals the recorded release pack SHA-256');
if (existsSync(BENCH_PACK)) {
  const benchSha = await sha256File(BENCH_PACK);
  check(benchSha === EXPECTED_PACK_SHA,
    'Stage A: the converter-built bench pack hashes to the same SHA-256 (byte identity via the hash the whole system verifies)');
} else {
  console.log('SKIP  bench pack not present at ' + BENCH_PACK + '; hash-vs-record check above stands');
}
check(!!tokBytes && tokBytes.length === 3170792 && sha256Hex(tokBytes) === EXPECTED_TOK_SHA,
  'Stage A: downloaded tokenizer is 3,170,792 bytes with the recorded SHA-256');
check(!!tokBytes && Buffer.from(tokBytes).equals(readFileSync(REPO_TOK)),
  'Stage A: downloaded tokenizer equals the repo\u2019s qwen25.qwt byte for byte');
const tokEv = appA.xlogOf('gen_hosted_tokenizer');
check(tokEv.length === 1 && tokEv[0].data.sha256 === EXPECTED_TOK_SHA,
  'Stage A: the page journaled the tokenizer fetch with its verified SHA-256');

if (!rA.ok || !packBytes || !tokBytes) {
  console.log('FAIL: Stage A did not produce bindable bytes; Stage B not attempted');
  originServer.close();
  process.exit(1);
}

/* ---------------- Stage B: real bridge, real wasm, the page's own chat dispatch ---------------- */
console.log('--- Stage B: real engine.wasm through the page\u2019s own chat dispatch ---');
const E = require('../../web/engine.js');
const bridge = E.create({});
const wasm = readFileSync(path.join(REPO, 'engine-wasm', 'build', 'engine.wasm'));
const load = await bridge.load(wasm);
check(load.ok && bridge.genAvailable(), 'Stage B: engine.wasm instantiated through the page bridge, generation exports present');
const appB = await loadApp();
appB.pinEmotions();
appB.ctx.window.TensorBeingsEngine = bridge;
appB.ctx.GEN_OPTS.maxTokens = 6; /* bounded act: completion in minutes, not a throughput run */
const tB0 = Date.now();
const rB = await appB.ctx.genLoadLocalBytes(packBytes, tokBytes, { source: 'hosted live check (release bytes)' });
check(rB.ok === true && appB.ctx.genReady() === true,
  'Stage B: genInit bound the release pack and tokenizer in the real engine (' + ((Date.now() - tB0) / 1000).toFixed(1) + 's)'
  + (rB.ok ? '' : ': ' + rB.error));
const tC0 = Date.now();
const reply = await appB.ctx.sendChat('What is the capital of France?');
const tC = ((Date.now() - tC0) / 1000).toFixed(1);
check(!!reply && reply.provenance === 'model',
  'Stage B: the page\u2019s chat dispatch answered with provenance model (badged model output), in ' + tC + 's for the bounded act');
check(!!reply && typeof reply.text === 'string' && reply.text.trim().length > 0,
  'Stage B: the model reply text is non-empty: ' + JSON.stringify(reply && reply.text));
const done = appB.xlogOf('gen_chat_done');
check(done.length === 1 && done[0].data.provenance === 'model',
  'Stage B: gen_chat_done journaled with provenance model, tokens: ' + (done[0] && done[0].data.tokens));
const journal = bridge.journalExport();
check(!!journal && journal.ok && journal.verify && journal.verify.liveChain === 1,
  'Stage B: the engine session journal exports and its live chain verifies after the GENERATE act');

console.log(failures === 0 ? 'PASS: hosted live check, all stages' : 'FAIL: hosted live check, ' + failures + ' failed');
originServer.close();
process.exit(failures === 0 ? 0 : 1);
