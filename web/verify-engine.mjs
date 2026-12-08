#!/usr/bin/env node
/* verify-engine.mjs — headless verification of the Tensorpets-Web wasm
 * bridge. Loads web/engine.js, the exact file the page loads, under Node
 * (engine.js has no DOM dependency at load time and exports its factory
 * via module.exports), instantiates the real engine-wasm module through
 * the bridge, opens a pet session, and drives the Stage C reflective API
 * the way the page's Pet / Reflect panels do:
 *
 *   avatar state (none held) -> mirror fails closed with the engine's
 *   plain error -> propose the default record (PROPOSED; mirror still
 *   fails closed) -> decide it (event 26) -> mirror returns the decided
 *   record (form, parts, garments, digest) -> meditate reports the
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
  (load.ok ? load.exports + ' exports, ' + load.wasmBytes + ' bytes, pet session open' : load.error) + ')');
check(bridge.loaded(), 'bridge reports a live session');

check(bridge.avatarState() === -1, 'avatar state: no record held (-1) before any proposal');
const m0 = bridge.mirror();
check(!m0.ok && /no self-image has been decided/.test(m0.error || ''),
  'mirror fails closed with no avatar, engine error shown plainly: "' + (m0.error || '') + '"');

const prop = bridge.avatarProposeDefault();
check(prop.ok && bridge.avatarState() === 0, 'propose default: record held as PROPOSED (state 0)');
const m1 = bridge.mirror();
check(!m1.ok, 'mirror still fails closed while the record is only PROPOSED');

const dec = bridge.avatarDecide();
check(dec.ok && bridge.avatarState() === 1, 'decide: record is DECIDED (state 1), event 26 sealed');
const m2 = bridge.mirror();
check(m2.ok && m2.form === 'anthropomorphic' && m2.parts >= 7 && m2.garments >= 1 &&
  /^[0-9a-f]{64}$/.test(m2.digest) && !/^0+$/.test(m2.digest),
  'mirror returns the decided record: form "' + (m2.form || '?') + '", ' + m2.parts +
  ' parts, ' + m2.garments + ' garments, digest ' + (m2.digest || '').slice(0, 16) + '…');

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
  check(j2.verify.liveChain === 1, 'live chain recompute matches (tpw_pet_verify = 1)');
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

console.log(failures === 0
  ? 'PASS: engine bridge verification, all checks green (real engine.wasm, Stage C reflective API + rest & dream API)'
  : 'FAIL: ' + failures + ' check(s) failed');
process.exit(failures === 0 ? 0 : 1);
