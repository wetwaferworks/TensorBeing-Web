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

console.log(failures === 0
  ? 'PASS: engine bridge verification, all checks green (real engine.wasm, Stage C reflective API)'
  : 'FAIL: ' + failures + ' check(s) failed');
process.exit(failures === 0 ? 0 : 1);
