#!/usr/bin/env node
/* phase1-measure.mjs - Phase 1 measurement harness for the Tensor
 * Beings LIVE MODEL INTEGRATION campaign (Crew A, Phase 1: Establish
 * Live Inference). NOT part of web/tests/run-all.mjs: it needs the
 * real 796 MB Qwen2.5-1.5B U4 pack on local disk and runs at wasm
 * speed (minutes, not seconds).
 *
 * What it measures, all through the REAL bridge (web/engine.js) and
 * the REAL engine.wasm, against the REAL pack:
 *   - engine init time (wasm instantiate + being session open),
 *   - pack load time, local path: memfsAdd of the full pack bytes,
 *   - pack load time, hosted path: the bench shard set served over a
 *     local static HTTP server and loaded through the page's own
 *     shard loader (shards/loader.js UrlSource + ShardPack, per-shard
 *     SHA-256 verification on, assembled pack verified whole),
 *   - genInit time,
 *   - generation on a FIXED prompt set with FIXED seeds: token ids,
 *     verbatim text, wall time split into genBegin (tokenize +
 *     prefill) and the genNext loop (decode), tokens/sec for each,
 *   - memory: wasm linear memory after load, after genInit, and after
 *     generation; node process RSS at the same points.
 * It then runs the SAME prompt set through the native reference
 * (engine-wasm/test/phase1_native.c, built with the command in that
 * file's header) and requires the produced token ids to match the
 * wasm ids exactly, prompt by prompt.
 *
 * Environment honesty: this runs under Node, whose V8 is the same JS
 * engine family a Chromium browser uses, but Node is NOT a browser:
 * no DOM, no browser scheduler, no WebGPU. Numbers here are
 * browser-representative JS-engine numbers, not browser numbers.
 *
 * Usage:
 *   node engine-wasm/test/phase1-measure.mjs [--native /path/to/phase1_native]
 * Env overrides: PHASE1_PACK, PHASE1_TOK, PHASE1_SHARDS, PHASE1_OUT
 * (JSON results path; default /tmp/phase1-results.json).
 * Exit 0 = every measurement completed and the native comparison
 * matched (or was explicitly skipped with --no-native). A missing
 * pack is a printed SKIP, exit 0, matching gen_wasm_check.mjs.
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const E = require('../../web/engine.js');

const DIR = path.dirname(fileURLToPath(import.meta.url));
const HOME = process.env.HOME;
const packPath = process.env.PHASE1_PACK || HOME + '/workspace/bench-tmp/qwen3-web/qwen2.5-1.5b-u4.nq2';
const tokPath = process.env.PHASE1_TOK || path.join(DIR, 'tok-vectors', 'qwen25.qwt');
const shardsDir = process.env.PHASE1_SHARDS || HOME + '/workspace/bench-tmp/qwen3-web/shards-qwen25';
const outPath = process.env.PHASE1_OUT || '/tmp/phase1-results.json';
const args = process.argv.slice(2);
const nativeBin = args.includes('--native') ? args[args.indexOf('--native') + 1] : '/tmp/phase1_native';
const skipNative = args.includes('--no-native');
const skipHosted = args.includes('--no-hosted');

const now = () => performance.now();
const rss = () => process.memoryUsage().rss;

/* The fixed prompt set. Prompts use the Qwen2.5 chat template the
 * page builds (buildGenPrompt's shape, minus the page's system
 * context, so the native driver and the wasm bridge see byte
 * identical strings). france-greedy is the first-generation prompt;
 * its first six ids are pinned by the generation campaign's native
 * verification: 785 6722 315 9625 374 220. */
const CHAT = (u) => '<|im_start|>user\n' + u + '<|im_end|>\n<|im_start|>assistant\n';
const PROMPTS = [
  { name: 'france-greedy', prompt: CHAT('What is the capital of France?'),
    seed: 424242, maxTokens: 32, temperatureMilli: 0, topK: 0, topPMilli: 0 },
  { name: 'arithmetic-greedy', prompt: CHAT('What is 2 + 2?'),
    seed: 424243, maxTokens: 32, temperatureMilli: 0, topK: 0, topPMilli: 0 },
  { name: 'france-sampled-page-defaults', prompt: CHAT('What is the capital of France?'),
    seed: 424242, maxTokens: 32, temperatureMilli: 700, topK: 40, topPMilli: 900 },
  { name: 'story-greedy', prompt: CHAT('Write a one-sentence story about a cat.'),
    seed: 777, maxTokens: 48, temperatureMilli: 0, topK: 0, topPMilli: 0 },
];
const FRANCE_EXPECTED_FIRST6 = [785, 6722, 315, 9625, 374, 220];

const results = {
  environment: {
    note: 'Node is not a browser. V8 here is the same JS engine family Chromium ships; there is no DOM, no browser scheduler, and no WebGPU in this process.',
    node: process.version,
    v8: process.versions.v8,
    platform: process.platform + ' ' + process.arch,
    cpu: os.cpus()[0] ? os.cpus()[0].model : 'unknown',
    cpuCount: os.cpus().length,
    totalMemBytes: os.totalmem(),
  },
  pack: { path: packPath, tokenizer: tokPath },
  wasm: {}, local: {}, hosted: {}, prompts: [], native: null, failures: [],
};
let failures = 0;
function fail(label) { failures++; results.failures.push(label); console.log('FAIL  ' + label); }
function ok(label) { console.log('PASS  ' + label); }

if (!existsSync(packPath)) {
  console.log('SKIP  real pack not present at ' + packPath);
  process.exit(0);
}

const wasmBytes = readFileSync(path.join(DIR, '..', 'build', 'engine.wasm'));
const tokBytes = readFileSync(tokPath);
const packFileBytes = readFileSync(packPath);
results.pack.bytes = packFileBytes.length;
results.pack.sha256 = createHash('sha256').update(packFileBytes).digest('hex');
console.log('pack: ' + results.pack.bytes + ' bytes, sha256 ' + results.pack.sha256);
console.log('environment: node ' + results.environment.node + ', V8 ' + results.environment.v8
  + ', ' + results.environment.cpu + ' x' + results.environment.cpuCount);

/* ---------- local path: instantiate, memfsAdd, genInit ---------- */
async function freshBoundBridge(packBytes, label) {
  const bridge = E.create({});
  const rssBefore = rss();
  let t = now();
  const load = await bridge.load(wasmBytes);
  const initMs = now() - t;
  if (!load.ok) { fail(label + ': bridge load failed: ' + load.error); return null; }
  const memAfterLoad = bridge.wasmMemoryBytes();
  t = now();
  const addPack = bridge.memfsAdd('being-pack.nq2', packBytes);
  const addTok = bridge.memfsAdd('being-tokenizer.txt', tokBytes);
  const loadMs = now() - t;
  if (!addPack.ok || !addTok.ok) { fail(label + ': memfsAdd failed'); return null; }
  t = now();
  const init = bridge.genInit('being-pack.nq2', 'being-tokenizer.txt');
  const genInitMs = now() - t;
  if (!init.ok) { fail(label + ': genInit failed: ' + init.error); return null; }
  return { bridge, initMs, loadMs, genInitMs, memAfterLoad,
           memAfterGenInit: bridge.wasmMemoryBytes(), rssBefore, rssAfter: rss() };
}

function runPromptSet(bridge, label) {
  const out = [];
  for (const p of PROMPTS) {
    const t0 = now();
    const begun = bridge.genBegin(p.prompt, p);
    const beginMs = now() - t0;
    if (!begun.ok) { fail(label + '/' + p.name + ': genBegin failed: ' + begun.error); continue; }
    const ids = [];
    const t1 = now();
    for (;;) {
      const step = bridge.genNext();
      if (!step.ok) { fail(label + '/' + p.name + ': genNext failed: ' + step.error); break; }
      if (step.done) break;
      ids.push(step.token);
    }
    const decodeMs = now() - t1;
    const text = bridge.genOutputText();
    const rec = {
      name: p.name, seed: p.seed, maxTokens: p.maxTokens,
      temperatureMilli: p.temperatureMilli, topK: p.topK, topPMilli: p.topPMilli,
      prompt: p.prompt, ids,
      text: text.ok ? text.text : null,
      beginMs: +beginMs.toFixed(3), decodeMs: +decodeMs.toFixed(3),
      tokens: ids.length,
      prefillTokensPerSec: null, decodeTokensPerSec: ids.length && decodeMs > 0
        ? +(ids.length / (decodeMs / 1000)).toFixed(3) : null,
      note: 'genBegin time covers tokenization plus the prompt prefill (the bridge does not expose a separate prompt-token count or a prefill/decode split inside begin); decode time covers the genNext loop only.',
    };
    out.push(rec);
    console.log(label + '/' + p.name + ': ' + ids.length + ' tokens, begin '
      + rec.beginMs + ' ms, decode ' + rec.decodeMs + ' ms, text ' + JSON.stringify(rec.text));
  }
  return out;
}

const localRun = await freshBoundBridge(packFileBytes, 'local');
if (localRun) {
  results.local = {
    engineInitMs: +localRun.initMs.toFixed(3),
    packLoadMs_memfsAdd: +localRun.loadMs.toFixed(3),
    genInitMs: +localRun.genInitMs.toFixed(3),
    wasmMemoryAfterLoadBytes: localRun.memAfterLoad,
    wasmMemoryAfterGenInitBytes: localRun.memAfterGenInit,
    rssBeforeBytes: localRun.rssBefore, rssAfterGenInitBytes: localRun.rssAfter,
  };
  console.log('local: engine init ' + results.local.engineInitMs + ' ms, memfsAdd '
    + results.local.packLoadMs_memfsAdd + ' ms, genInit ' + results.local.genInitMs + ' ms');
  results.prompts = runPromptSet(localRun.bridge, 'wasm-local');
  results.local.wasmMemoryAfterGenerationBytes = localRun.bridge.wasmMemoryBytes();
  results.local.rssAfterGenerationBytes = rss();
  results.local.rssDeltaBytes = results.local.rssAfterGenerationBytes - localRun.rssBefore;
  const fr = results.prompts.find((r) => r.name === 'france-greedy');
  if (fr && JSON.stringify(fr.ids.slice(0, 6)) === JSON.stringify(FRANCE_EXPECTED_FIRST6))
    ok('france-greedy first six ids match the generation campaign native pin ' + JSON.stringify(FRANCE_EXPECTED_FIRST6));
  else fail('france-greedy first six ids differ from the native pin: ' + JSON.stringify(fr && fr.ids.slice(0, 6)));
}

/* ---------- hosted path: local HTTP server + the page's loader ---------- */
if (!skipHosted && existsSync(shardsDir)) {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url.split('/').pop());
    const file = path.join(shardsDir, name);
    if (!name || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/';
  try {
    const L = await import(pathToFileURL(path.join(DIR, '..', '..', 'shards', 'loader.js')).href);
    const t0 = now();
    const manifest = await (await fetch(baseUrl + '5ffe91cf6e137a3d.manifest.json')).json();
    const pack = await L.ShardPack.open({ manifest, source: new L.UrlSource(baseUrl) });
    const parts = [];
    let total = 0;
    for await (const part of pack.streamPack()) { parts.push(part); total += part.length; }
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const p of parts) { bytes.set(p, at); at += p.length; }
    const digest = createHash('sha256').update(bytes).digest('hex');
    const hostedMs = now() - t0;
    results.hosted = {
      baseUrl, shards: manifest.shards.length, assembledBytes: total,
      assembledSha256: digest, manifestPackSha256: manifest.pack.pack_sha256,
      fetchVerifyAssembleMs: +hostedMs.toFixed(3),
      note: 'Served from a local static HTTP server on 127.0.0.1 (loopback, not the public internet). Every shard was SHA-256 verified by shards/loader.js before its bytes were released, and the assembled pack was verified against the manifest as a whole, the same checks web/app.js genLoadHosted performs.',
    };
    if (digest === manifest.pack.pack_sha256 && total === manifest.pack.pack_bytes)
      ok('hosted: assembled pack matches the manifest (' + total + ' bytes, sha256 verified)');
    else fail('hosted: assembled pack does not match the manifest');
    if (digest === results.pack.sha256)
      ok('hosted: assembled pack is byte-identical to the local pack file');
    else fail('hosted: assembled pack differs from the local pack file');
    const hostedRun = await freshBoundBridge(bytes, 'hosted');
    if (hostedRun) {
      results.hosted.engineInitMs = +hostedRun.initMs.toFixed(3);
      results.hosted.packLoadMs_memfsAdd = +hostedRun.loadMs.toFixed(3);
      results.hosted.genInitMs = +hostedRun.genInitMs.toFixed(3);
      const one = PROMPTS[0];
      const begun = hostedRun.bridge.genBegin(one.prompt, one);
      const ids = [];
      if (begun.ok) {
        for (;;) {
          const step = hostedRun.bridge.genNext();
          if (!step.ok || step.done) break;
          ids.push(step.token);
          if (ids.length >= 6) break;
        }
      }
      results.hosted.franceFirst6Ids = ids;
      const localFirst6 = results.prompts.length ? results.prompts[0].ids.slice(0, 6) : [];
      if (JSON.stringify(ids) === JSON.stringify(localFirst6))
        ok('hosted: the hosted-loaded pack generates the same first six France ids as the local-loaded pack');
      else fail('hosted: first six ids from the hosted-loaded pack differ: ' + JSON.stringify(ids));
    }
  } catch (e) {
    fail('hosted path threw: ' + (e && e.message ? e.message : e));
  } finally {
    server.close();
  }
} else if (!skipHosted) {
  console.log('SKIP  hosted path: shard directory not present at ' + shardsDir);
}

/* ---------- native comparison ---------- */
function writePromptsBin() {
  const chunks = [];
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };
  const i32 = (v) => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
  const u64 = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
  for (const p of PROMPTS) {
    const name = Buffer.from(p.name, 'utf8');
    const prompt = Buffer.from(p.prompt, 'utf8');
    chunks.push(u32(name.length), name, u32(prompt.length), prompt,
      u64(p.seed), i32(p.maxTokens), i32(p.temperatureMilli), i32(p.topK), i32(p.topPMilli));
  }
  const file = '/tmp/phase1-prompts.bin';
  writeFileSync(file, Buffer.concat(chunks));
  return file;
}

if (!skipNative && localRun) {
  if (!existsSync(nativeBin)) {
    fail('native comparison: native binary not found at ' + nativeBin
      + ' (build it with the command in engine-wasm/test/phase1_native.c)');
  } else {
    const binFile = writePromptsBin();
    const t0 = now();
    const run = spawnSync(nativeBin, [packPath, tokPath, binFile], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const wallMs = now() - t0;
    if (run.status !== 0) {
      fail('native comparison: native driver exited ' + run.status + ': ' + (run.stderr || '').slice(0, 400));
    } else {
      const nativePrompts = {};
      let cur = null;
      for (const line of run.stdout.split('\n')) {
        if (line.startsWith('OPEN_MS ')) results.nativeOpenMs = +line.slice(8);
        else if (line.startsWith('PROMPT ')) { cur = line.slice(7); nativePrompts[cur] = {}; }
        else if (cur && line.startsWith('IDS ')) nativePrompts[cur].ids = line.slice(4) ? line.slice(4).split(',').map(Number) : [];
        else if (cur && line.startsWith('TEXT ')) nativePrompts[cur].textEscaped = line.slice(5);
        else if (cur && line.startsWith('BEGIN_MS ')) {
          const m = line.match(/BEGIN_MS ([\d.]+) DECODE_MS ([\d.]+) STOP (-?\d+) TOKENS (\d+)/);
          if (m) { nativePrompts[cur].beginMs = +m[1]; nativePrompts[cur].decodeMs = +m[2]; nativePrompts[cur].stop = +m[3]; }
        } else if (cur && line.startsWith('ERROR ')) { nativePrompts[cur].error = line; }
      }
      results.native = { binary: nativeBin, wallMs: +wallMs.toFixed(3), prompts: nativePrompts, comparison: {} };
      for (const wp of results.prompts) {
        const np = nativePrompts[wp.name];
        const match = !!np && JSON.stringify(np.ids) === JSON.stringify(wp.ids);
        results.native.comparison[wp.name] = match ? 'MATCH' : 'DIVERGE';
        if (match) ok('native comparison ' + wp.name + ': token ids match exactly (' + wp.ids.length + ' ids)');
        else fail('native comparison ' + wp.name + ': token ids DIVERGE. wasm=' + JSON.stringify(wp.ids) + ' native=' + JSON.stringify(np && np.ids));
      }
    }
  }
} else if (skipNative) {
  console.log('SKIP  native comparison (--no-native)');
}

writeFileSync(outPath, JSON.stringify(results, null, 2));
console.log('results written to ' + outPath);
if (process.env.PHASE1_STDOUT_JSON) {
  console.log('RESULTS_JSON_BEGIN');
  console.log(JSON.stringify(results, null, 2));
  console.log('RESULTS_JSON_END');
}
console.log(failures ? 'PHASE1 MEASURE: FAIL (' + failures + ' failures)' : 'PHASE1 MEASURE: ALL CHECKS PASS');
process.exit(failures ? 1 : 0);
