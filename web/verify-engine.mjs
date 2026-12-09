#!/usr/bin/env node
/* verify-engine.mjs — headless verification of the Tensor Beings — Web Edition wasm
 * bridge. Loads web/engine.js, the exact file the page loads, under Node
 * (engine.js has no DOM dependency at load time and exports its factory
 * via module.exports), instantiates the real engine-wasm module through
 * the bridge, opens a being session, and drives the Stage C reflective API
 * the way the page's Being / Reflect panels do:
 *
 *   avatar state (none held) -> mirror reflects the bootstrapped body
 *   with no self-image layer (the rewire of 2026-12-08: the mirror
 *   shows the being its own body; it fails closed only with no body)
 *   -> propose the default record (PROPOSED; the mirror still reflects
 *   the body and the proposal adds no self-image layer) -> decide it
 *   (event 26) -> mirror returns both layers: the body wearing the
 *   record's garments, and the decided record itself (form, parts,
 *   garments, digest) -> meditate reports the
 *   journal length/window it saw and seals exactly one event-23 act ->
 *   contemplate lands a proposal and seals its event-24 act -> the
 *   contemplate_decide bypass is refused by the engine -> the exported
 *   engine session journal shows all four reflect seals, verifies live
 *   and by file replay, and its head matches the replay head.
 *
 * Then the rest & dream API over the same session: the state machine
 * refuses from AWAKE -> rest (27) -> sleep (28) -> a mode-2 dream seals
 * exactly one event-29 record -> a second dream in the same sleep is
 * refused -> wake seals 30 then the event-31 wake-ponder citation and
 * reports the debt as owed -> a dreamless wake seals 30 only ->
 * DREAM-00 is refused and a DREAM-01 dream replays chronologically.
 * The sealed DREAM record's payload is also parsed byte by byte against
 * the native layout (dream.h, the same layout the native test_dream
 * pins) and compared with the bridge's getter-reported values: the
 * native-vs-wasm record-shape comparison.
 *
 * Then the body schema API over the same session: the session's open
 * sealed exactly one BODY_BOOTSTRAP (33) whose 13-byte payload parses
 * against the native body.h layout; the snapshot reports the
 * bootstrapped AnimState and, the avatar having been decided above,
 * the DECIDED appearance read through the body (form, the mirror's
 * own digest, the record's garments split outfit/accessories); a
 * step seals one BODY_STATE (32) whose 25-byte payload parses
 * against the native layout; a (0,0) step and an out-of-range apply
 * are refused; a tick and an expression update seal nothing; the
 * composed Joy descriptor matches the native table.
 *
 * No DOM, no browser. Run:  node web/verify-engine.mjs
 * Exit code 0 and a final PASS line mean every check held. */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const E = require('./engine.js');

let failures = 0;
function check(ok, label) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + label);
  if (!ok) failures++;
}

const wasm = readFileSync(new URL('../engine-wasm/build/engine.wasm', import.meta.url));
const bridge = E.create({});
const load = await bridge.load(wasm);
check(load.ok, 'engine.wasm instantiated through the bridge (' +
  (load.ok ? load.exports + ' exports, ' + load.wasmBytes + ' bytes, being session open' : load.error) + ')');
check(bridge.loaded(), 'bridge reports a live session');
check(typeof bridge.wasmMemoryBytes === 'function' && bridge.wasmMemoryBytes() > 0
  && bridge.wasmMemoryBytes() % 65536 === 0,
  'wasmMemoryBytes reports the live module memory after load (' + bridge.wasmMemoryBytes() + ' bytes, a whole number of 64 KiB pages)');
check(E.create({}).wasmMemoryBytes() === 0, 'wasmMemoryBytes is 0 on an unloaded bridge, not an invented size');

/* ---- generation bridge surface (staged: exports land at integration) ---- */
check(typeof bridge.genAvailable === 'function' && typeof bridge.genInit === 'function'
  && typeof bridge.genBegin === 'function' && typeof bridge.genNext === 'function'
  && typeof bridge.genOutputText === 'function' && typeof bridge.genState === 'function'
  && typeof bridge.memfsAdd === 'function',
  'generation bridge surface exists on the JS bridge (genAvailable / genInit / genBegin / genNext / genOutputText / genState / memfsAdd)');
const genPresent = bridge.genAvailable();
const missing = typeof bridge.genMissingExports === 'function' ? bridge.genMissingExports() : [];
if (!genPresent) {
  check(missing.length > 0 && missing.every((n) => n.startsWith('tpw_being_gen_')),
    'generation exports are ABSENT in this pre-integration wasm (distinct from present): missing ' + missing.join(', '));
  const gi = bridge.genInit('being-pack.nq2', 'being-tokenizer.txt');
  check(!gi.ok && gi.missing === true, 'genInit refuses cleanly while exports are missing (missing:true): "' + (gi.error || '') + '"');
  const gb = bridge.genBegin('hello', { seed: 424242 });
  check(!gb.ok && gb.missing === true, 'genBegin refuses cleanly while exports are missing (missing:true)');
  const gn = bridge.genNext();
  check(!gn.ok && gn.missing === true, 'genNext refuses cleanly while exports are missing (missing:true)');
  const go = bridge.genOutputText();
  check(!go.ok && go.missing === true, 'genOutputText refuses cleanly while exports are missing (missing:true)');
  check(bridge.genState() === -1, 'genState reports -1 (error-or-unavailable) while exports are missing, not a fabricated ready state');
} else {
  check(bridge.genState() === 0, 'generation exports present: genState is 0 (unbound) before any genInit');
  const gi2 = bridge.genInit('no-such-pack.nq2', 'no-such-tokenizer.txt');
  check(!gi2.ok && !gi2.missing, 'generation exports present: genInit with unknown memfs names refuses with the engine error, not a missing flag: "' + (gi2.error || '') + '"');
  const gb2 = bridge.genBegin('hello', { seed: 424242 });
  check(!gb2.ok, 'generation exports present but unbound: genBegin refuses cleanly: "' + (gb2.error || '') + '"');
}

check(bridge.avatarState() === -1, 'avatar state: no record held (-1) before any proposal');
const m0 = bridge.mirror();
check(m0.ok && m0.hasBody === true && m0.hasSelfImage === false && !('form' in m0) &&
  m0.body && m0.body.appearance === 'UNDECIDED' && m0.body.outfit.length === 0 &&
  m0.body.accessories.length === 0 && m0.body.postureName === 'standing' &&
  m0.body.position.x === 50 && m0.body.position.y === 55,
  'mirror with no avatar reflects the bootstrapped body (standing at home, appearance ' +
  'UNDECIDED, nothing worn recorded) and the self-image layer is absent, not invented');

const prop = bridge.avatarProposeDefault();
check(prop.ok && bridge.avatarState() === 0, 'propose default: record held as PROPOSED (state 0)');
const m1 = bridge.mirror();
check(m1.ok && m1.hasSelfImage === false && !('form' in m1),
  'mirror with only a PROPOSED record still reflects the body; a proposal is not a self-image yet');

const dec = bridge.avatarDecide();
check(dec.ok && bridge.avatarState() === 1, 'decide: record is DECIDED (state 1), event 26 sealed');
const m2 = bridge.mirror();
check(m2.ok && m2.form === 'anthropomorphic' && m2.parts >= 7 && m2.garments >= 1 &&
  /^[0-9a-f]{64}$/.test(m2.digest) && !/^0+$/.test(m2.digest),
  'mirror returns the decided record: form "' + (m2.form || '?') + '", ' + m2.parts +
  ' parts, ' + m2.garments + ' garments, digest ' + (m2.digest || '').slice(0, 16) + '…');
check(m2.hasSelfImage === true && m2.body && m2.body.appearance === 'DECIDED' &&
  JSON.stringify(m2.body.outfit) === JSON.stringify(['shirt', 'trousers', 'shoes']) &&
  m2.body.accessories.length === 0,
  'the same mirror\'s body layer wears the decided record\'s garments: ' +
  (m2.body ? m2.body.outfit.join(', ') : '?'));

const jm0 = bridge.journalExport();
bridge.mirror();
const jm1 = bridge.journalExport();
check(jm0.ok && jm1.ok && jm1.entries.length === jm0.entries.length,
  'mirror seals nothing: the journal length is unchanged across a mirror call (' +
  (jm0.ok ? jm0.entries.length : '?') + ' entries before and after)');

const j0 = bridge.journalExport();
check(j0.ok, 'engine journal exports after the avatar decision');
const med = bridge.meditate(3);
check(med.ok && med.journalWindow === 3 && typeof med.journalLength === 'number',
  'meditate: saw journal length ' + med.journalLength + ', window ' + med.journalWindow +
  ', ' + (med.ok ? med.emotions.length : '?') + ' emotion categories set in the engine pillars');
const j1 = bridge.journalExport();
check(j0.ok && j1.ok && j1.entries.length === j0.entries.length + 1,
  'meditate sealed exactly one act record (journal ' +
  (j0.ok ? j0.entries.length : '?') + ' -> ' + (j1.ok ? j1.entries.length : '?') + ')');

const con = bridge.contemplate(1, 'focus', 'proofs before speed',
  'the journal arc shows haste costing rework');
check(con.ok, 'contemplate completes and routes its proposal (Preferences/focus, PROPOSED)');
const bypass = bridge.contemplateDecide();
check(!bypass.ok && /cannot decide/.test(bypass.error || ''),
  'contemplate_decide bypass refused by the engine: "' + (bypass.error || '') + '"');
const empty = bridge.contemplate(1, 'x', 'y', '');
check(!empty.ok, 'contemplate with empty reasoning refused by the engine: "' + (empty.error || '') + '"');

const j2 = bridge.journalExport();
check(j2.ok, 'engine journal exports after the reflective acts');
if (j2.ok) {
  const names = j2.entries.map(e => e.event);
  for (const want of ['AVATAR_PROPOSE', 'AVATAR_DECIDE', 'MEDITATE', 'CONTEMPLATE']) {
    check(names.some(n => n.indexOf(want) === 0), 'engine journal contains the ' + want + ' seal');
  }
  check(j2.verify.liveChain === 1, 'live chain recompute matches (tpw_being_verify = 1)');
  check(j2.verify.fileReplay.ok && j2.verify.fileReplay.records === j2.entries.length,
    'journal file replay-verifies: ' + (j2.verify.fileReplay.records || '?') + ' records');
  const last = j2.entries[j2.entries.length - 1];
  check(j2.verify.fileReplay.ok && last && last.head === j2.verify.fileReplay.head,
    'replay head equals the last entry head (' + (last ? last.head.slice(0, 16) : '?') + '…)');
}

/* ---- the rest & dream API over the same session ---- */
check(bridge.dreamState() === 0, 'dreamer state: AWAKE (0) before any rest');
const dAwake = bridge.dream({ mode: 2, count: 4, alpha: 0.35, seed: 42 });
check(!dAwake.ok, 'dream while awake refused by the engine: "' + (dAwake.error || '') + '"');
const wAwake = bridge.wake();
check(!wAwake.ok, 'wake while awake refused by the engine: "' + (wAwake.error || '') + '"');

const rst = bridge.rest(60000);
check(rst.ok && bridge.dreamState() === 1, 'rest: act sealed (event 27), dreamer RESTING');
const slp = bridge.sleep(480000);
check(slp.ok && slp.sleepId === 1 && bridge.dreamState() === 2,
  'sleep: act sealed (event 28), sleep id ' + (slp.ok ? slp.sleepId : '?') + ', dreamer SLEEPING');

const jA = bridge.journalExport();
check(jA.ok, 'engine journal exports after rest + sleep');
const drm = bridge.dream({ mode: 2, count: 4, alpha: 0.35, seed: 424242 });
check(drm.ok && drm.dreamId === 1 && drm.sleepId === 1 && drm.fragments.length === 4 &&
  drm.generatedTokens === 0,
  'dream: sealed (event 29), dream id ' + (drm.ok ? drm.dreamId : '?') + ', ' +
  (drm.ok ? drm.fragments.length : '?') + ' fragments, ' + (drm.ok ? drm.generatedTokens : '?') +
  ' generated tokens');
check(drm.ok && drm.fragments.every(f => f >= 0 && f < jA.entries.length) &&
  new Set(drm.fragments).size === drm.fragments.length,
  'dream fragments are distinct journal indices inside the journal the snapshot described');
const drm2 = bridge.dream({ mode: 2, count: 4, alpha: 0.35, seed: 777 });
check(!drm2.ok, 'a second dream in the same sleep refused: "' + (drm2.error || '') + '"');
const jB = bridge.journalExport();
check(jA.ok && jB.ok && jB.entries.length === jA.entries.length + 1 &&
  jB.entries[jB.entries.length - 1].event.indexOf('DREAM') === 0,
  'the dream added exactly one journal record, the DREAM seal');

/* The native-vs-wasm record-shape comparison: parse the sealed DREAM
 * payload against dream.h's layout (the layout the native test_dream
 * pins byte for byte) and compare with the getter-reported values. */
if (jB.ok && drm.ok) {
  const hexStr = jB.entries[jB.entries.length - 1].payloadHex;
  const bytes = [];
  for (let i = 0; i + 1 < hexStr.length; i += 2) bytes.push(parseInt(hexStr.slice(i, i + 2), 16));
  let pos = 0;
  const u8 = () => bytes[pos++];
  const u32be = () => { const v = (bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]; pos += 4; return v >>> 0; };
  const u64be = () => { let v = 0n; for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(bytes[pos++]); return v; };
  const code = u8();
  const dreamId = u64be();
  const sleepId = u64be();
  const mode = u8();
  const rngLen = u32be();
  let rngName = '';
  for (let i = 0; i < rngLen; i++) rngName += String.fromCharCode(bytes[pos++]);
  const seed = u64be();
  pos += 8 + 8; /* window, snapshot length */
  pos += 32;    /* snapshot head */
  const alphaMilli = u32be();
  pos += 1;     /* excitation version */
  const nModels = u8();
  for (let m = 0; m < nModels; m++) { const nl = u32be(); pos += nl + 32; }
  const nf = (bytes[pos] << 8) | bytes[pos + 1]; pos += 2;
  const fragIds = [];
  for (let i = 0; i < nf; i++) fragIds.push(Number(u64be()));
  check(code === 29 && Number(dreamId) === drm.dreamId && Number(sleepId) === drm.sleepId &&
    mode === 2 && rngName === 'mulberry32' && Number(seed) === 424242 && alphaMilli === 350 &&
    fragIds.length === drm.fragments.length && fragIds.every((f, i) => f === drm.fragments[i]),
    'the sealed DREAM payload parses to the native layout (dream.h): ids, mode, rng, seed, ' +
    'alpha and fragment identifiers all match the bridge getters');
}

const wak = bridge.wake();
check(wak.ok && wak.dreamt && wak.ponderOwed && wak.dreamId === 1 && bridge.dreamState() === 0,
  'wake: dreamt sleep, the wake-ponder citation is reported OWED (dream ' +
  (wak.ok ? wak.dreamId : '?') + '), dreamer AWAKE');
const jC = bridge.journalExport();
check(jB.ok && jC.ok && jC.entries.length === jB.entries.length + 2 &&
  jC.entries[jC.entries.length - 2].event.indexOf('WAKE') === 0 &&
  jC.entries[jC.entries.length - 1].event.indexOf('PONDER_OWED') === 0,
  'the wake sealed WAKE (30) then PONDER_OWED (31), in that order');

check(bridge.rest(60000).ok && bridge.sleep(480000).ok, 'a second sleep begins');
const wak2 = bridge.wake();
const owedCount = jC.ok
  ? bridge.journalExport().entries.filter(e => e.event.indexOf('PONDER_OWED') === 0).length : -1;
check(wak2.ok && !wak2.dreamt && !wak2.ponderOwed && owedCount === 1,
  'waking from a dreamless sleep owes no ponder: no new citation sealed');

check(bridge.rest(60000).ok && bridge.sleep(480000).ok, 'a third sleep begins');
const d00 = bridge.dream({ mode: 0, count: 4, alpha: 0.35, seed: 42 });
check(!d00.ok, 'DREAM-00 refused by the engine (rest without dream inference): "' + (d00.error || '') + '"');
const d01 = bridge.dream({ mode: 1, count: 3, seed: 1 });
check(d01.ok && d01.fragments.length === 3 &&
  d01.fragments[0] < d01.fragments[1] && d01.fragments[1] < d01.fragments[2],
  'DREAM-01 replays the most recent fragments chronologically: [' +
  (d01.ok ? d01.fragments.join(', ') : '?') + ']');
const wak3 = bridge.wake();
check(wak3.ok && wak3.ponderOwed, 'the chronological dream\'s wake owes its ponder too');

const jD = bridge.journalExport();
check(jD.ok && jD.verify.liveChain === 1 &&
  jD.verify.fileReplay.ok && jD.verify.fileReplay.records === jD.entries.length,
  'engine journal verifies live and by file replay after the dream battery (' +
  (jD.ok ? jD.entries.length : '?') + ' records)');

/* ---- the body schema API over the same session ---- */
function payloadBytes(entry) {
  const bytes = [];
  const hexStr = entry.payloadHex || '';
  for (let i = 0; i + 1 < hexStr.length; i += 2) bytes.push(parseInt(hexStr.slice(i, i + 2), 16));
  return bytes;
}
function i32beAt(bytes, pos) {
  return (bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3];
}
function u64beAt(bytes, pos) {
  let v = 0n;
  for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(bytes[pos + i]);
  return v;
}

const boots = jD.ok ? jD.entries.filter(e => e.event.indexOf('BODY_BOOTSTRAP') === 0) : [];
check(boots.length === 1, 'the session sealed exactly one BODY_BOOTSTRAP (event 33)');
if (boots.length === 1) {
  const b = payloadBytes(boots[0]);
  check(b.length === 13 && b[0] === 33 && i32beAt(b, 1) === 50 && i32beAt(b, 5) === 55 &&
    b[9] === 0 && b[10] === 0 && b[11] === 0 && b[12] === 0,
    'the sealed BODY_BOOTSTRAP payload parses to the native layout (body.h): ' +
    'home (50, 55), facing down, standing, idle activity, idle clip');
}
check(jD.ok && !jD.entries.some(e => e.event.indexOf('BODY_STATE') === 0),
  'no BODY_STATE exists before the first body verb runs');

const bs0 = bridge.bodySnapshot();
check(bs0.ok && bs0.isOpen && bs0.position.x === 50 && bs0.position.y === 55 &&
  bs0.facingName === 'down' && bs0.postureName === 'standing' && bs0.activityName === 'idle' &&
  bs0.clipName === 'idle' && bs0.frame === 0 && bs0.tick === 0,
  'body snapshot: the bootstrapped AnimState (home, standing idle, tick 0)');
check(bs0.ok && bs0.components.length === 6 &&
  bs0.components.map(c => c.part).join(',') === 'head,body,arm_left,arm_right,leg_left,leg_right' &&
  bs0.components.every(c => c.present) &&
  bs0.components[0].anchorX === 16 && bs0.components[0].anchorY === 8 &&
  bs0.components[5].anchorX === 20 && bs0.components[5].anchorY === 38,
  'body snapshot: the six components, present, anchored, named for their record parts');
check(bs0.ok && bs0.appearance === 'DECIDED' && bs0.form === 'anthropomorphic' &&
  bs0.digest === m2.digest && bs0.outfit.join(',') === 'shirt,trousers,shoes' &&
  bs0.accessories.length === 0,
  'body snapshot: the DECIDED appearance reads through the body (form, the mirror\'s ' +
  'digest, outfit shirt/trousers/shoes, no accessories)');

const stp = bridge.bodyStep(3, 0);
check(stp.ok, 'body step (3, 0): the native step verb accepts');
const jE = bridge.journalExport();
check(jD.ok && jE.ok && jE.entries.length === jD.entries.length + 1 &&
  jE.entries[jE.entries.length - 1].event.indexOf('BODY_STATE') === 0,
  'the step added exactly one journal record, the BODY_STATE seal');
if (jE.ok) {
  const b = payloadBytes(jE.entries[jE.entries.length - 1]);
  check(b.length === 25 && b[0] === 32 && i32beAt(b, 1) === 0x1f &&
    i32beAt(b, 5) === 53 && i32beAt(b, 9) === 55 && b[13] === 2 && b[14] === 0 &&
    b[15] === 1 && b[16] === 1 && u64beAt(b, 17) === 1n,
    'the sealed BODY_STATE payload parses to the native layout (body.h): mask, ' +
    'resulting position (53, 55), facing right, standing, walking, walk clip, tick 1');
}
const bs1 = bridge.bodySnapshot();
check(bs1.ok && bs1.position.x === 53 && bs1.position.y === 55 && bs1.facingName === 'right' &&
  bs1.activityName === 'walking' && bs1.clipName === 'walk' && bs1.tick === 1,
  'body snapshot after the step agrees with the sealed payload');

const stp0 = bridge.bodyStep(0, 0);
check(!stp0.ok, 'body step (0, 0) refused by the engine: "' + (stp0.error || '') + '"');
const tk = bridge.bodyTick();
const jF = bridge.journalExport();
check(tk.ok && jE.ok && jF.ok && jF.entries.length === jE.entries.length,
  'a body tick seals nothing (journal unchanged)');
const bs2 = bridge.bodySnapshot();
check(bs2.ok && bs2.tick === 2, 'the tick advanced the deterministic tick to 2');

const apl = bridge.bodyApply({ posture: 1, activity: 2, animation: 2 });
const bs3 = bridge.bodySnapshot();
check(apl.ok && bs3.ok && bs3.postureName === 'sitting' && bs3.activityName === 'sitting' &&
  bs3.clipName === 'sit',
  'body apply: the transition sits the body (sitting / sitting / sit)');
const aplBad = bridge.bodyApply({ posture: 99 });
check(!aplBad.ok, 'body apply with an out-of-range posture refused: "' + (aplBad.error || '') + '"');

const jG = bridge.journalExport();
const upd = bridge.bodyUpdateExpression({ Joy: 200 });
const bs4 = bridge.bodySnapshot();
check(upd.ok && bs4.ok && bs4.expression.topEmotionName === 'Joy' && bs4.expression.topValue === 200 &&
  bs4.expression.eyeName === 'happy_closed' && bs4.expression.mouthName === 'grin' &&
  bs4.expression.headName === 'level' && bs4.expression.postureModifierName === 'upright' &&
  bs4.expression.armPositionName === 'raised' && bs4.expression.indicatorName === 'hearts',
  'the expression update composes the native Joy descriptor (parameters, not a model)');
const jH = bridge.journalExport();
check(jG.ok && jH.ok && jH.entries.length === jG.entries.length,
  'the expression update seals nothing (derived representation)');
check(jH.ok && jH.verify.liveChain === 1 &&
  jH.verify.fileReplay.ok && jH.verify.fileReplay.records === jH.entries.length,
  'engine journal verifies live and by file replay after the body battery (' +
  (jH.ok ? jH.entries.length : '?') + ' records)');


/* ---- the art studio API over the same session ---- */
const ac = bridge.artCreate(32, 32);
check(ac.ok && ac.width === 32 && ac.height === 32, 'art: a 32x32 canvas is created through the bridge (event 48)');
check(!bridge.artCreate(65, 32).ok, 'art: a 65-wide canvas refused by the engine (bounded dimensions)');
const aOps = bridge.artSelect(2);
check(aOps.ok && bridge.artPixel(3, 3).ok && bridge.artLine(0, 0, 10, 0).ok &&
  bridge.artRect(5, 5, 12, 9, true).ok && bridge.artCircle(20, 20, 4, false).ok &&
  bridge.artOpCount() === 5,
  'art: select, pixel, line, rect and circle ops apply in order (event 49)');
check(bridge.artPixelAt(3, 3) === 2 && bridge.artPixelAt(10, 0) === 2 && bridge.artPixelAt(31, 31) === 0,
  'art: pixels land where the ops put them');
const aHash = bridge.artHash();
check(aHash.ok && aHash.hash === '9bbdfbbbbd6decd81149335633806da9ff561c8dd7706aeb1b1aa4e51ae757ea',
  'art: the canvas hash equals the golden hash the JS mirror produces for the same ops (native/wasm/JS determinism)');
check(bridge.artErase(3, 3).ok && bridge.artPixelAt(3, 3) === 0 && bridge.artUndo().ok &&
  bridge.artPixelAt(3, 3) === 2 && bridge.artHash().hash === aHash.hash,
  'art: erase then undo restores the pixel and the hash (events 49, 50)');
check(bridge.artRedo().ok && bridge.artPixelAt(3, 3) === 0 && bridge.artUndo().ok,
  'art: redo reapplies the erase (event 51)');
const aInsp = bridge.artInspect();
check(aInsp.ok && aInsp.text.indexOf('INSPECT SYMBOLIC 1') === 0 && aInsp.text.includes('SHAPE line') &&
  aInsp.text.includes('SHAPE circle'),
  'art: inspect returns the symbolic structured form (runs and named shapes)');
const aSave = bridge.artSave('qweno', 'First Study', '', E.ART_ORIGINS.engineOp, 1000);
check(aSave.ok && aSave.id === 1, 'art: save seals the artwork record (event 52), id 1');
const aRec = bridge.artRecord(1);
check(aRec.ok && aRec.title === 'First Study' && aRec.originName === 'engine-op' &&
  aRec.revision === 1 && aRec.hash === aHash.hash,
  'art: the record reads back (title, origin engine-op, revision, content hash)');
const aSlots = bridge.artSlots();
check(aSlots.ok && aSlots.slots.length === 15 &&
  aSlots.slots.filter(x => x.room === 'studio').length === 4 &&
  aSlots.slots.filter(x => x.kind === 'display-easel').length === 2 &&
  aSlots.slots.every(x => x.name && typeof x.x === 'number'),
  'art: the slot registry is data: 15 placement records, studio 4 with 2 display easels');
check(bridge.artDisplay(1, 10).ok && bridge.artSlotArtwork(10) === 1,
  'art: the work displays on studio-easel-1 (slot 10, event 53)');
check(bridge.artRemoveDisplay(10).ok && bridge.artSlotArtwork(10) === 0,
  'art: remove takes the work down (event 54)');
const aReplay = bridge.artReplay(1);
check(aReplay.ok && aReplay.hashMatches, 'art: replay of the saved ops reproduces the identical hash');
check(bridge.artArchive(1).ok && bridge.artRecord(1).archived && !bridge.artDisplay(1, 2).ok,
  'art: archive seals (event 55); an archived work cannot be displayed');
const jArt = bridge.journalExport();
check(jArt.ok && ['ART_CREATE', 'ART_OP', 'ART_SAVE', 'ART_DISPLAY', 'ART_ARCHIVE'].every(w =>
  jArt.entries.some(e => e.event.indexOf(w) === 0)),
  'art: the engine journal carries the ART seals, named from their provisional codes');
check(jArt.ok && jArt.verify.liveChain === 1 && jArt.verify.fileReplay.ok,
  'art: the journal still verifies live and by file replay after the art battery (' +
  (jArt.ok ? jArt.entries.length : '?') + ' records)');

/* ---- the wardrobe path (Crew A, 2026-12-08), on a fresh session ---- */
const bridge2 = E.create({});
const load2 = await bridge2.load(wasm);
check(load2.ok, 'wardrobe: a fresh engine session opens for the wardrobe checks');
const vocab = bridge2.avatarGarmentVocab();
check(vocab.ok && JSON.stringify(vocab.garments) === JSON.stringify(
  ['shirt', 'tunic', 'trousers', 'dress', 'robe', 'shoes', 'boots', 'gloves', 'hat', 'cloak']),
  'wardrobe: the bridge reads the engine garment vocabulary from the engine itself: ' +
  (vocab.ok ? vocab.garments.join(', ') : vocab.error));
const wProp = bridge2.avatarProposeGarments(['robe', 'trousers', 'boots', 'cloak']);
check(wProp.ok && bridge2.avatarState() === 0,
  'wardrobe: a chosen outfit is PROPOSED through the bridge (event 25)');
const wSnap0 = bridge2.bodySnapshot();
check(wSnap0.ok && wSnap0.appearance === 'UNDECIDED' && wSnap0.outfit.length === 0,
  'wardrobe: the proposal alone dresses nobody; the body record stays UNDECIDED');
check(!bridge2.avatarProposeGarments(['sweater']).ok,
  'wardrobe: a garment word the engine does not hold is refused at the bridge');
const wDec = bridge2.avatarDecide();
const wSnap = bridge2.bodySnapshot();
check(wDec.ok && bridge2.avatarState() === 1 && wSnap.ok && wSnap.appearance === 'DECIDED' &&
  JSON.stringify(wSnap.outfit) === JSON.stringify(['robe', 'trousers', 'boots', 'cloak']),
  'wardrobe: Decide seals it (event 26) and the body record wears exactly the proposed garments: ' +
  (wSnap.ok ? wSnap.outfit.join(', ') : wSnap.error));
const wMir = bridge2.mirror();
check(wMir.ok && wMir.hasSelfImage === true && wMir.garments === 4 &&
  JSON.stringify(wMir.body.outfit) === JSON.stringify(['robe', 'trousers', 'boots', 'cloak']),
  'wardrobe: the mirror reflects the decided outfit, body layer and self-image layer agreeing');

console.log(failures === 0
  ? 'PASS: engine bridge verification, all checks green (real engine.wasm, Stage C reflective API + rest & dream API + body schema API + art studio API + wardrobe API)'
  : 'FAIL: ' + failures + ' check(s) failed');
process.exit(failures === 0 ? 0 : 1);
