#!/usr/bin/env node
/* gen_wasm_check.mjs — coordinator's real-pack end-to-end check of the
 * generation campaign, through the page's own bridge (web/engine.js)
 * and the real engine.wasm. NOT part of the smoke batteries: it needs
 * the 796 MB Qwen2.5-1.5B U4 pack on local disk and runs at wasm
 * scalar speed (minutes, not seconds).
 *
 * What it proves, in order:
 *   1. the pack and the QWT1 tokenizer table load through memfsAdd and
 *      tpw_being_gen_init binds them (state ready);
 *   2. a greedy generation over the France chat prompt (the same prompt
 *      the native fwd_test verified against an independent same-pack
 *      reference) produces token ids through genBegin/genNext;
 *   3. the ids are compared with the native forward's verified ids
 *      (785 6722 315 9625 374 220 for the first six);
 *   4. the act sealed: the exported session journal grew and verifies;
 *   5. determinism: a second begin with the same seed and prompt
 *      produces byte-identical ids.
 *
 * Usage: node engine-wasm/test/gen_wasm_check.mjs [pack] [table]
 * Defaults: the bench pack and this repo's qwen25.qwt test table.
 * Exit 0 = every check held; a missing pack is a printed SKIP, exit 0.
 */
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const E = require('../../web/engine.js');

const DIR = path.dirname(fileURLToPath(import.meta.url));
const packPath = process.argv[2] || process.env.HOME + '/workspace/bench-tmp/qwen3-web/qwen2.5-1.5b-u4.nq2';
const tokPath = process.argv[3] || path.join(DIR, 'tok-vectors', 'qwen25.qwt');

let failures = 0;
function check(ok, label) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + label);
  if (!ok) failures++;
}

if (!existsSync(packPath)) {
  console.log('SKIP  real pack not present at ' + packPath);
  process.exit(0);
}

const wasm = readFileSync(path.join(DIR, '..', 'build', 'engine.wasm'));
const bridge = E.create({});
const load = await bridge.load(wasm);
check(load.ok, 'engine.wasm instantiated through the bridge (' + (load.ok ? load.exports + ' exports' : load.error) + ')');
check(bridge.genAvailable(), 'generation exports present in engine.wasm');
check(bridge.genState() === 0, 'gen state is unbound before init (got ' + bridge.genState() + ')');

const journalBefore = bridge.journalExport();
check(journalBefore.ok, 'journal exports before generation');

console.log('loading pack into memfs (796 MB, this takes a moment)...');
const packBytes = readFileSync(packPath);
const addPack = bridge.memfsAdd('being-pack.nq2', packBytes);
check(addPack.ok, 'pack registered in memfs (' + packBytes.length + ' bytes)');
const tokBytes = readFileSync(tokPath);
const addTok = bridge.memfsAdd('being-tokenizer.txt', tokBytes);
check(addTok.ok, 'tokenizer table registered in memfs (' + tokBytes.length + ' bytes)');

const init = bridge.genInit('being-pack.nq2', 'being-tokenizer.txt');
check(init.ok, 'genInit bound the pack and table' + (init.ok ? '' : ': ' + init.error));
check(bridge.genState() === 1, 'gen state is ready after init (got ' + bridge.genState() + ')');

const PROMPT = '<|im_start|>user\nWhat is the capital of France?<|im_end|>\n<|im_start|>assistant\n';
const EXPECTED = [785, 6722, 315, 9625, 374, 220]; /* native fwd_test, verified vs independent reference */

async function runOnce(label) {
  const begun = bridge.genBegin(PROMPT, { seed: 424242, maxTokens: 6, temperatureMilli: 0, topK: 0, topPMilli: 0 });
  check(begun.ok, label + ': genBegin accepted the prompt' + (begun.ok ? '' : ': ' + begun.error));
  const ids = [];
  for (;;) {
    const step = bridge.genNext();
    if (!step.ok) { check(false, label + ': genNext failed: ' + step.error); break; }
    if (step.done) break;
    ids.push(step.token);
  }
  const out = bridge.genOutputText();
  check(out.ok, label + ': output text readable' + (out.ok ? '' : ': ' + out.error));
  console.log(label + ': ids ' + JSON.stringify(ids));
  console.log(label + ': text ' + JSON.stringify(out.ok ? out.text : ''));
  check(bridge.genState() === 3, label + ': gen state is done after the run (got ' + bridge.genState() + ')');
  return ids;
}

const ids1 = await runOnce('run A');
check(JSON.stringify(ids1.slice(0, EXPECTED.length)) === JSON.stringify(EXPECTED),
  'run A ids match the native forward\'s verified ids ' + JSON.stringify(EXPECTED));

const ids2 = await runOnce('run B');
check(JSON.stringify(ids2) === JSON.stringify(ids1), 'determinism: run B ids are byte-identical to run A');

const journalAfter = bridge.journalExport();
check(journalAfter.ok, 'journal exports after generation');
if (journalBefore.ok && journalAfter.ok) {
  const before = journalBefore.entries.length;
  const after = journalAfter.entries.length;
  console.log('journal records: before ' + before + ', after ' + after);
  check(after > before, 'the journal grew: the GENERATE acts sealed');
  const genRecords = journalAfter.entries.filter(
    (e) => e.kind === 255 && typeof e.payloadHex === 'string' && e.payloadHex.slice(0, 2) === '22');
  console.log('GENERATE (event 34) records in journal: ' + genRecords.length);
  check(genRecords.length === 2, 'exactly two GENERATE records sealed, one per run');
  if (genRecords.length === 2) {
    check(genRecords[0].payloadHex === genRecords[1].payloadHex,
      'the two sealed GENERATE payloads are byte-identical (same seed, prompt, pack)');
  }
  check(journalAfter.verify && journalAfter.verify.liveChain === 1,
    'the live chain recompute matches with GENERATE records in the journal');
  check(journalAfter.verify && journalAfter.verify.fileReplay && journalAfter.verify.fileReplay.ok === true,
    'the exported journal file replay-verifies with GENERATE records in it');
}

console.log(failures ? 'GEN WASM CHECK: FAIL (' + failures + ' failures)' : 'GEN WASM CHECK: ALL PASS');
process.exit(failures ? 1 : 0);
