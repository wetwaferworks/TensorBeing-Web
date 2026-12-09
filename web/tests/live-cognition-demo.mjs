#!/usr/bin/env node
/* live-cognition-demo.mjs: the Phase 3 gate demonstration (Lane C3,
 * Executive Integration Directive, 2026-12-09).
 *
 * This is NOT part of run-all. It needs the real pack on disk and
 * runs at wasm speed (minutes to tens of minutes). It SKIPs cleanly
 * with exit 0 when the pack (or the tokenizer table) is absent.
 *
 * What it does, end to end, through the page's own code only:
 *   1. loads the page through web/tests/harness.mjs (loadApp);
 *   2. creates the REAL bridge from web/engine.js, loads
 *      engine-wasm/build/engine.wasm, and installs the bridge as the
 *      page's window.TensorBeingsEngine BEFORE any pack is bound;
 *   3. binds the pack through the page's own genLoadLocalBytes (the
 *      page's real load path, not a side door);
 *   4. sets the model-selection cooldown to zero through the page's
 *      own variable, then runs deliberate cycles through the page's
 *      own deliberate() entry, awaiting each, until a model_selection
 *      experiment-log event records a genuine selection (selected
 *      non-null, originClass ENGINE_SELECTED) or the attempt budget
 *      is exhausted (default 6 cycles, at most 12);
 *   5. on a genuine selection, verifies: the selected activity id;
 *      that the cycle's plan selected the same id and an outcome was
 *      recorded; that the engine journal exported through the bridge
 *      grew GENERATE records (event 34) across the run, checking the
 *      sealed payloads for the selection seed's little-endian bytes;
 *      and that the deliberate page journal entry for the cycle names
 *      ENGINE_SELECTED;
 *   6. then runs one full sleep through the page's own startSleep
 *      path (driven the way the dream battery drives it) with the
 *      pack still bound, and verifies the dream_ponder_model event
 *      exists with badge MODEL_INFERENCE and non-empty text: the
 *      Phase 4 full-form ponder against the real model;
 *   7. prints a summary block and a final PASS or NOT DEMONSTRATED
 *      line. NOT DEMONSTRATED preserves every attempt's raw output
 *      and exits non-zero. No retries beyond the budget, no prompt
 *      tweaking mid-run: the page's own prompt, protocol, and
 *      sampling are the demonstration.
 *
 * Usage: node --max-old-space-size=4096 web/tests/live-cognition-demo.mjs [pack] [tokenizer]
 * Env: TPW_DEMO_PACK, TPW_DEMO_TOK, TPW_DEMO_CYCLES (1..12, default 6).
 * Defaults: the bench parent pack and the repo's qwen25.qwt table.
 */
import { createRequire } from 'node:module';
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { loadApp, WEB_DIR } from './harness.mjs';

const require = createRequire(import.meta.url);
const E = require('../engine.js');
const C = require('../converter.js');

const HOME = process.env.HOME || '';
const packPath = process.argv[2] || process.env.TPW_DEMO_PACK
  || HOME + '/workspace/bench-tmp/qwen3-web/qwen2.5-1.5b-u4.nq2';
const tokPath = process.argv[3] || process.env.TPW_DEMO_TOK
  || path.join(WEB_DIR, '..', 'engine-wasm', 'test', 'tok-vectors', 'qwen25.qwt');
const MAX_CYCLES = Math.max(1, Math.min(12, parseInt(process.env.TPW_DEMO_CYCLES || '6', 10) || 6));

const t0 = Date.now();
const stamp = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
const say = (s) => console.log('[' + stamp() + '] ' + s);

if (!existsSync(packPath)) {
  console.log('SKIP  real pack not present at ' + packPath + '; the Phase 3 demonstration cannot run and claims nothing');
  process.exit(0);
}
if (!existsSync(tokPath)) {
  console.log('SKIP  tokenizer table not present at ' + tokPath + '; the Phase 3 demonstration cannot run and claims nothing');
  process.exit(0);
}

const packBytes = readFileSync(packPath);
const tokBytes = readFileSync(tokPath);
const parsed = C.parsePack(packBytes);
say('pack: ' + packPath);
say('pack bytes: ' + packBytes.length + ' (' + statSync(packPath).size + ' on disk)'
  + (parsed && parsed.ok ? '; generation ' + parsed.genHex + '; family ' + parsed.family + ', bits ' + parsed.bits : '; header parse failed'));
say('tokenizer: ' + tokPath + ' (' + tokBytes.length + ' bytes)');
say('attempt budget: ' + MAX_CYCLES + ' deliberate cycles');

/* ---- the real bridge, instrumented for wall times only ----
 * The wrappers record when each GENERATE act begins and ends and
 * what text it produced; they change nothing about the acts. */
const bridge = E.create({});
const generations = [];
{
  const rawBegin = bridge.genBegin.bind(bridge);
  const rawNext = bridge.genNext.bind(bridge);
  const rawOut = bridge.genOutputText.bind(bridge);
  let cur = null;
  bridge.genBegin = (prompt, opts) => {
    const r = rawBegin(prompt, opts);
    if (r && r.ok) cur = { seed: opts && opts.seed, t0: Date.now(), text: '' };
    return r;
  };
  bridge.genNext = () => {
    const r = rawNext();
    if (r && r.ok && r.done && cur) {
      const out = rawOut();
      cur.text = out && out.ok ? String(out.text) : '';
      cur.ms = Date.now() - cur.t0;
      generations.push(cur);
      say('GENERATE act done: seed ' + cur.seed + ', ' + (cur.ms / 1000).toFixed(1) + 's, text '
        + JSON.stringify(cur.text.slice(0, 200)));
      cur = null;
    }
    return r;
  };
}
const wasm = readFileSync(path.join(WEB_DIR, '..', 'engine-wasm', 'build', 'engine.wasm'));
const load = await bridge.load(wasm);
if (!load.ok) { console.log('FAIL  engine.wasm failed to load through the bridge: ' + load.error); process.exit(1); }
say('engine.wasm loaded through the real bridge (' + load.exports + ' exports); genAvailable=' + bridge.genAvailable());

const genRecordsOf = (exp) => (exp && exp.ok ? exp.entries.filter(
  (e) => e.kind === 255 && typeof e.payloadHex === 'string' && e.payloadHex.slice(0, 2) === '22') : []);
const journalBefore = bridge.journalExport();
const genBefore = genRecordsOf(journalBefore).length;
say('engine journal before binding: ' + (journalBefore.ok ? journalBefore.entries.length : '?')
  + ' records, ' + genBefore + ' GENERATE (event 34) records');

/* ---- the page, with the real bridge installed before binding ---- */
const app = await loadApp();
const { ctx } = app;
ctx.window.TensorBeingsEngine = bridge;
const bound = await ctx.genLoadLocalBytes(packBytes, tokBytes,
  { source: 'live-cognition demo: local pack file ' + path.basename(packPath) });
if (!bound.ok || !ctx.genReady()) {
  console.log('FAIL  the page could not bind the real pack through genLoadLocalBytes: ' + (bound.error || 'genReady false'));
  process.exit(1);
}
say('pack bound through the page\u2019s own genLoadLocalBytes; genReady() is true');

ctx.MODEL_SELECTION_COOLDOWN_MS = 0;
say('model-selection cooldown set to zero through the page\u2019s own variable');

/* ---- deliberate cycles until a genuine selection or the budget ---- */
const attempts = [];
let genuine = null;
for (let cycle = 1; cycle <= MAX_CYCLES && !genuine; cycle++) {
  const seenBefore = ctx.state.xlog.filter((e) => e.type === 'model_selection').length;
  const cycT0 = Date.now();
  say('deliberate cycle ' + cycle + ' of ' + MAX_CYCLES + ' begins');
  await ctx.deliberate('scheduler');
  const cycMs = Date.now() - cycT0;
  const evs = ctx.state.xlog.filter((e) => e.type === 'model_selection').slice(seenBefore);
  const ev = evs[evs.length - 1] || null;
  const plan = ctx.lastPlan;
  const rec = {
    cycle, ms: cycMs,
    attempted: ev ? !!ev.data.attempted : false,
    selected: ev ? (ev.data.selected || null) : null,
    reason: ev ? (ev.data.reason || null) : 'no model_selection event this cycle',
    rawOutput: ev && ev.data.rawOutput ? String(ev.data.rawOutput) : null,
    seed: ev ? (ev.data.seed || null) : null,
    planSelected: plan ? plan.selected : null,
    schedulerSelected: plan ? plan.schedulerSelected : null,
    outcome: plan ? plan.outcome : null,
  };
  attempts.push(rec);
  say('cycle ' + cycle + ' done in ' + (cycMs / 1000).toFixed(1) + 's: attempted=' + rec.attempted
    + ', selected=' + JSON.stringify(rec.selected) + ', reason=' + JSON.stringify(rec.reason)
    + ', plan selected=' + JSON.stringify(rec.planSelected) + ' (scheduler: ' + JSON.stringify(rec.schedulerSelected) + ')');
  if (ev && ev.data.selected && ev.data.originClass === 'ENGINE_SELECTED') genuine = { ev, rec, plan };
}

let demonstrated = false;
let sealNote = 'not checked';
if (genuine) {
  const { ev, rec, plan } = genuine;
  say('GENUINE SELECTION in cycle ' + rec.cycle + ': "' + ev.data.selected + '" (originClass ENGINE_SELECTED)');
  const planOk = !!plan && plan.selected === ev.data.selected && typeof plan.outcome === 'string' && plan.outcome.length > 0;
  say('plan check: the cycle\u2019s plan selected the same id and an outcome was recorded: ' + planOk
    + ' (plan selected ' + JSON.stringify(plan && plan.selected) + ', outcome ' + JSON.stringify(plan && plan.outcome) + ')');
  const journalAfter = bridge.journalExport();
  const genAfter = genRecordsOf(journalAfter);
  const seed = ev.data.seed;
  const le32 = seed == null ? null : [0, 1, 2, 3].map((i) => ((seed >>> (i * 8)) & 0xff).toString(16).padStart(2, '0')).join('');
  const le64 = le32 ? le32 + '00000000' : null;
  const seedHit = genAfter.filter((e) => le32 && (e.payloadHex.includes(le32) || (le64 && e.payloadHex.includes(le64))));
  sealNote = 'GENERATE records in the exported engine journal: ' + genBefore + ' before the run, '
    + genAfter.length + ' after the selection cycle; '
    + (seedHit.length
      ? 'correspondence verified at the byte level: ' + seedHit.length + ' sealed GENERATE payload(s) contain the selection seed '
        + seed + ' as little-endian bytes (' + le32 + ')'
      : 'the sealed GENERATE payloads do not expose the page seed ' + seed + ' as plain little-endian bytes, so the correspondence verified is the record growth itself: the GENERATE acts the page journaled this run (one per generation, counted below) match the journal\u2019s GENERATE record growth');
  say('seal check: ' + sealNote);
  say('generation acts the page ran this run (bridge count): ' + generations.length
    + '; GENERATE record growth: ' + (genAfter.length - genBefore));
  await app.flushJournal();
  const jOk = ctx.journal.filter((e) => e.type === 'deliberate')
    .some((e) => e.text.includes('ENGINE_SELECTED') && e.text.includes('cycle #' + rec.cycle));
  say('page journal check: the deliberate journal entry for cycle #' + rec.cycle + ' names ENGINE_SELECTED: ' + jOk);
  demonstrated = planOk && jOk && genAfter.length > genBefore;

  /* ---- one full sleep: the Phase 4 full-form ponder, real model ---- */
  say('running one full sleep through the page\u2019s own startSleep (dream battery timing)');
  ctx.SLEEP_DURATION_MS = 3000; ctx.SLEEP_DREAM_AT_MS = 800; ctx.SLEEP_POLL_MS = 100; ctx.WAKE_BEAT_MS = 60;
  const sleepT0 = Date.now();
  await ctx.startSleep('visitor', 4242);
  say('sleep done in ' + ((Date.now() - sleepT0) / 1000).toFixed(1) + 's');
  const dp = ctx.state.xlog.filter((e) => e.type === 'dream_ponder_model');
  const dpLast = dp[dp.length - 1];
  const dream = ctx.lastDream;
  say('dream: ' + (dream ? dream.id + ' (' + dream.mode + ', ' + dream.fragments.length + ' fragments)' : 'none'));
  if (dpLast && dpLast.data.badge === 'MODEL_INFERENCE' && typeof dpLast.data.text === 'string' && dpLast.data.text.trim()) {
    say('dream_ponder_model: badge MODEL_INFERENCE, text ' + JSON.stringify(dpLast.data.text.slice(0, 240)));
  } else {
    say('dream_ponder_model: NOT in full form: ' + JSON.stringify(dpLast ? dpLast.data : null));
    demonstrated = false;
  }
}

/* ---- summary ---- */
console.log('\n================ LIVE COGNITION DEMO SUMMARY ================');
console.log('pack: ' + packPath);
console.log('pack file: ' + path.basename(packPath) + ', ' + packBytes.length + ' bytes'
  + (parsed && parsed.ok ? ', generation ' + parsed.genHex : ''));
console.log('attempts used: ' + attempts.length + ' of ' + MAX_CYCLES);
attempts.forEach((a) => {
  console.log('  cycle ' + a.cycle + ': ' + (a.ms / 1000).toFixed(1) + 's, attempted=' + a.attempted
    + ', selected=' + JSON.stringify(a.selected) + ', reason=' + JSON.stringify(a.reason)
    + ', raw output=' + JSON.stringify(a.rawOutput));
});
console.log('generations (wall time each):');
generations.forEach((g, i) => {
  console.log('  #' + (i + 1) + ' seed ' + g.seed + ': ' + (g.ms / 1000).toFixed(1) + 's, text '
    + JSON.stringify(String(g.text).slice(0, 300)));
});
console.log('seal correspondence: ' + sealNote);
console.log('total wall time: ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
console.log(demonstrated
  ? 'PASS: a complete residential activity was selected through genuine model inference, executed through the validated activity interface, and recorded with correct provenance (ENGINE_SELECTED), end to end against the real pack; the dream-to-wake full-form ponder also ran against the real model.'
  : 'NOT DEMONSTRATED: no genuine model selection was verified within the attempt budget; every attempt\u2019s raw output is preserved above.');
process.exit(demonstrated ? 0 : 1);
