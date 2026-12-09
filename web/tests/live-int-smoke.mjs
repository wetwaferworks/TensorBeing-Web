/* Live integration smoke battery (Phase 2, Crew B): hemisphere
 * seating bridge, the real .nq2 reader, the genuine recombinant, and
 * the page's real-pack flow.
 *
 * Fast sections always run: the seat bridge surface on the real
 * engine, the reader and breed over real .nq2 bytes (small packs
 * written by the genuine writer from two quantizations of one model),
 * and the page wiring (step 5 panel, honest labels).
 *
 * Heavy sections are gated on TPW_LIVE_PACKS=1 because they seat and
 * generate with gigabyte bench packs at wasm scalar speed (minutes):
 *   TPW_LIVE_PACKS=1 node web/tests/live-int-smoke.mjs
 * They read the bench packs named in BENCH below, print SKIP with the
 * reason when a pack is absent, and record the measured first-token
 * table to live-int-results.json beside this file when they run.
 * The recipe under test, labelled exactly: web recombinant recipe:
 * per-weight mean of the two decoded parents, requantized; validated
 * by birthmark and first-token battery. It is not the native NTSE
 * breed operator and does not reproduce the native children.
 *
 * Run: node web/tests/live-int-smoke.mjs
 */
import { createRequire } from 'node:module';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { loadApp, makeChecker, WEB_DIR } from './harness.mjs';

const require = createRequire(import.meta.url);
const C = require('../converter.js');
const E = require('../engine.js');
const check = makeChecker('live-int smoke');

const BENCH = process.env.HOME + '/workspace/bench-tmp/qwen3-web';
const PACK_U4 = BENCH + '/qwen2.5-1.5b-u4.nq2';            /* gen 5ffe91cf6e137a3d */
const PACK_UDEC8 = BENCH + '/qwen2.5-1.5b-udec8.nq2';      /* gen 9d2c61c530e5ed87 */
const PACK_NEMO = BENCH + '/nemotron-flash-1b-udec8.nq2';  /* gen 6f44f14867f37eff */
const PACK_CHILD = BENCH + '/qwen2.5-child-udec8.nq2';    /* bred by breed-real-stream.mjs */
const TOK = path.join(WEB_DIR, '..', 'engine-wasm', 'test', 'tok-vectors', 'qwen25.qwt');
const LIVE = process.env.TPW_LIVE_PACKS === '1';

/* ---- (a) seat bridge surface on the real engine ---- */
{
  const wasm = readFileSync(path.join(WEB_DIR, '..', 'engine-wasm', 'build', 'engine.wasm'));
  const bridge = E.create({});
  const load = await bridge.load(wasm);
  check(load.ok, 'engine loads for the seat bridge checks');
  check(typeof bridge.seat === 'function' && typeof bridge.seatUdec === 'function'
    && typeof bridge.beingVerify === 'function' && bridge.seatAvailable() === true,
    'seat bridge surface exists: seat (native, journal-sealed), seatUdec (adapter bind, NOT journal-sealed), beingVerify');
  const bad = bridge.seat('no-such-pack.nq2');
  check(!bad.ok, 'native seat of an unknown memfs pack refuses with the engine error: "' + (bad.error || '') + '"');
  const badU = bridge.seatUdec('no-such-pack.nq2');
  check(!badU.ok, 'adapter bind of an unknown memfs pack refuses with the engine error: "' + (badU.error || '') + '"');
  check(bridge.beingVerify() === 1, 'journal still verifies after the refused seats (nothing sealed)');
}

/* ---- (b) real reader + genuine recombinant over real .nq2 bytes ---- */
{
  check(C.RECOMBINANT_LABEL.includes('not the native NTSE breed operator'),
    'the recombinant recipe label states plainly that it is not the native breed operator');
  const model = C.syntheticTensors(C.strSeedHash('live-int-battery'));
  const pA = C.quantizeModel(model, 'U4');
  const pB = C.quantizeModel(model, 'UDEC8');
  const parsedA = C.parsePack(pA.bytes);
  check(parsedA.ok && parsedA.genHex === C.genHex(pA.gen) && parsedA.tensors.length === model.length,
    'real reader parses a genuine pack: family ' + parsedA.family + ', bits ' + parsedA.bits + ', generation ' + parsedA.genHex + ' from the header');
  const dec = C.decodeTensorFromPack(pA.bytes, parsedA, 1);
  check(dec.name === model[1].name && dec.w.length === model[1].t.rows * model[1].t.cols,
    'real reader decodes a tensor through the genuine recipe: ' + dec.name + ' (' + dec.w.length + ' weights)');
  const child = C.breedRealPacks(pA.bytes, pB.bytes, 'UDEC8');
  check(child.ok && child.birthmark === 'MATCH', 'genuine recombinant over two real packs: child born, birthmark MATCH (gen ' + (child.genHex || '?') + ')');
  if (child.ok) {
    const pc = C.parsePack(child.bytes);
    check(pc.ok && pc.genHex === child.genHex && pc.family === 'UDEC' && pc.bits === 8,
      'child re-parses as a genuine UDEC8 pack with its own generation ' + pc.genHex);
    check(child.recipe === C.RECOMBINANT_LABEL, 'child carries the exact recombinant recipe label');
  }
  const mismatched = C.quantizeModel(C.syntheticTensors(C.strSeedHash('other-model')), 'UDEC8');
  /* same shapes by construction, so exercise the count guard with a truncated table instead */
  const refused = C.breedRealPacks(pA.bytes, pA.bytes.slice(0, 64), 'UDEC8');
  check(!refused.ok, 'breeding refuses a truncated parent plainly: "' + (refused.error || '') + '"');
  check(!!mismatched, 'second synthetic quantization produced for the refusal checks');
}

/* ---- (c) page wiring: step 5 real flow, honest labels ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'converter.js'), 'utf8'), ctx, { filename: 'converter.js' });
  for (const id of ['realParentA', 'realParentB', 'realBreedRun', 'dlRealChild', 'realChildSeat', 'realChildSeatUdec', 'realChildBind', 'realPackSeatFile', 'realPackSeat', 'realPackSeatUdec']) {
    check(!!app.el(id), 'page: real-flow control #' + id + ' exists in the converter panel');
  }
  const html = readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8');
  check(html.includes('not the native NTSE breed') && html.includes('NOT journal-sealed') && html.includes('never presented as runnable'),
    'page: the panel copy carries the recombinant label, the adapter bind NOT journal-sealed label, and the no-forward-pass honesty note');
  check(typeof ctx.breedRealPacks === 'function' && typeof ctx.parsePack === 'function' && typeof ctx.runRealBreed === 'function',
    'page: the real breed, reader and panel flow functions are loaded in the page context');
  check(app.el('breedRun').textContent.includes('demo'), 'page: the demo breed button stays labelled demo');
}

/* ---- (d) heavy: real seating, isolation evidence, first tokens ---- */
if (!LIVE) {
  console.log('SKIP  heavy real-pack sections: set TPW_LIVE_PACKS=1 to seat the bench packs and run the first-token table (minutes at wasm speed)');
  check(true, 'heavy real-pack sections skipped by gate (printed reason above); the coordinator evidence run sets TPW_LIVE_PACKS=1');
} else {
  const wasm = readFileSync(path.join(WEB_DIR, '..', 'engine-wasm', 'build', 'engine.wasm'));
  const results = { parents: {}, child: null, firstTokens: [] };
  async function firstToken(bridge, packPath, packName, prompt) {
    const bytes = readFileSync(packPath);
    const a = bridge.memfsAdd(packName, bytes); if (!a.ok) return { error: a.error };
    const t = bridge.memfsAdd('tok.qwt', readFileSync(TOK)); if (!t.ok) return { error: t.error };
    const init = bridge.genInit(packName, 'tok.qwt'); if (!init.ok) return { error: init.error };
    const begun = bridge.genBegin(prompt, { seed: 424242, maxTokens: 1, temperatureMilli: 0, topK: 0, topPMilli: 0 });
    if (!begun.ok) return { error: begun.error };
    const step = bridge.genNext();
    if (!step.ok) return { error: step.error };
    return { token: step.token };
  }
  const PROMPTS = [
    '<|im_start|>user\nWhat is the capital of France?<|im_end|>\n<|im_start|>assistant\n',
    '<|im_start|>user\nWhat is two plus two?<|im_end|>\n<|im_start|>assistant\n'
  ];
  /* (d1) native seat of the U4 pack, journal evidence */
  {
    const bridge = E.create({});
    check((await bridge.load(wasm)).ok, 'heavy: engine loads for native seat of the U4 pack');
    const before = bridge.journalExport();
    const bytes = readFileSync(PACK_U4);
    check(bridge.memfsAdd('u4.nq2', bytes).ok, 'heavy: U4 pack registered in memfs (' + bytes.length + ' bytes)');
    const seated = bridge.seat('u4.nq2');
    check(seated.ok && seated.sealed === true && seated.path === 'native',
      'heavy: qwen2.5-1.5b-u4.nq2 seats through the native seat path (journal-sealed)' + (seated.ok ? '' : ': ' + seated.error));
    check(bridge.beingVerify() === 1, 'heavy: tpw_being_verify passes after the native seat');
    const after = bridge.journalExport();
    check(after.ok && before.ok && after.entries.length > before.entries.length,
      'heavy: the journal gained seat records (' + (before.ok ? before.entries.length : '?') + ' -> ' + (after.ok ? after.entries.length : '?') + ' entries)');
    const payloadText = after.entries.map((e) => e.payloadHex).join(' ');
    check(after.verify && after.verify.liveChain === 1 && after.verify.fileReplay && after.verify.fileReplay.ok,
      'heavy: journal verifies live and by file replay after seating');
    results.parents.u4 = { generation: '5ffe91cf6e137a3d', seated: seated.ok, journalEntriesBefore: before.entries.length, journalEntriesAfter: after.entries.length, payloadSeen: payloadText.length > 0 };
    /* first tokens for parent U4 in the same session */
    for (const prompt of PROMPTS) {
      const r = await firstToken(bridge, PACK_U4, 'u4.nq2', prompt);
      results.firstTokens.push({ pack: 'qwen2.5-1.5b-u4', prompt, token: r.token, error: r.error || null });
      check(r.token !== undefined, 'heavy: U4 first token on a standard prompt: ' + JSON.stringify(r));
    }
  }
  /* (d2) Nemotron UDEC8: native seat per the tpw_api comments (the
   * port's seat route accepts flag 32); its architecture has NO
   * forward pass in this engine, so no generation is attempted or
   * claimed for it. */
  if (existsSync(PACK_NEMO)) {
    const bridge = E.create({});
    check((await bridge.load(wasm)).ok, 'heavy: engine loads for Nemotron seating');
    const bytes = readFileSync(PACK_NEMO);
    check(bridge.memfsAdd('nemo.nq2', bytes).ok, 'heavy: Nemotron pack registered in memfs (' + bytes.length + ' bytes)');
    const seated = bridge.seat('nemo.nq2');
    if (seated.ok) {
      check(seated.sealed === true && bridge.beingVerify() === 1,
        'heavy: nemotron-flash-1b-udec8.nq2 seats through the native seat path (flag 32) and the journal verifies; its architecture has no forward pass in this engine and none is claimed');
      results.parents.nemotron = { generation: '6f44f14867f37eff', seatedVia: 'native', sealed: true };
    } else {
      const bound = bridge.seatUdec('nemo.nq2');
      check(bound.ok && bound.sealed === false,
        'heavy: native seat refused the Nemotron pack ("' + seated.error + '"); the adapter bind (NOT journal-sealed) accepted it' + (bound.ok ? '' : ': ' + bound.error));
      results.parents.nemotron = { generation: '6f44f14867f37eff', seatedVia: 'adapter-bind', sealed: false, nativeSeatError: seated.error };
    }
  } else {
    console.log('SKIP  Nemotron pack not present at ' + PACK_NEMO);
    check(true, 'heavy: Nemotron seating skipped, pack absent (printed reason above)');
  }
  /* (d3) UDEC8 parent + child: first tokens, child seat */
  for (const [label, packPath] of [['qwen2.5-1.5b-udec8', PACK_UDEC8], ['child-udec8', PACK_CHILD]]) {
    if (!existsSync(packPath)) { console.log('SKIP  pack not present: ' + packPath); check(true, 'heavy: first-token run skipped for absent pack ' + label); continue; }
    const bridge = E.create({});
    check((await bridge.load(wasm)).ok, 'heavy: engine loads for ' + label);
    for (const prompt of PROMPTS) {
      const r = await firstToken(bridge, packPath, 'p.nq2', prompt);
      results.firstTokens.push({ pack: label, prompt, token: r.token, error: r.error || null });
      check(r.token !== undefined, 'heavy: ' + label + ' first token on a standard prompt: ' + JSON.stringify(r));
    }
    if (label === 'child-udec8') {
      const bytes = readFileSync(packPath);
      check(bridge.memfsAdd('child.nq2', bytes).ok, 'heavy: child pack registered in memfs');
      const seated = bridge.seat('child.nq2');
      check(seated.ok && bridge.beingVerify() === 1,
        'heavy: the recombinant child seats through the native seat path and the journal verifies' + (seated.ok ? '' : ': ' + seated.error));
      results.child = { seated: seated.ok, verified: bridge.beingVerify() === 1 };
    }
  }
  writeFileSync(path.join(WEB_DIR, 'tests', 'live-int-results.json'), JSON.stringify(results, null, 2));
  console.log('first-token table: ' + JSON.stringify(results.firstTokens));
}

process.exit(check.finish() ? 0 : 1);
