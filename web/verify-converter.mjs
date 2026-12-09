#!/usr/bin/env node
/* verify-converter.mjs — headless verification of the Tensor Beings — Web Edition
   converter core. Loads web/converter.js, the exact file the page loads
   before app.js, and drives the same code path the page's converter demo
   drives (syntheticTensors -> quantizeModel -> recomputeGeneration, plus
   the decode-and-mean breed), under Node. No DOM, no browser.
 *
 * Checks:
 *   1. All six formats (UDEC8, UDEC12, UDEC16, U8, U6, U4) convert the
 *      demo synthetic model end to end, and each pack's generation,
 *      recomputed from its own written bytes, matches the generation in
 *      its header (the birthmark check) and the writer's generation.
 *   2. Every pack decodes back to finite weights of the expected count.
 *   3. A breed runs end to end (two distinct UDEC8 parents, per-weight
 *      mean, UDEC8 child) and the child's birthmark also matches.
 *   4. Decoded error vs the synthetic input shrinks with width on both
 *      ladders, as CONVERTER-DESIGN.md §8 states.
 *
 * Run:  node web/verify-converter.mjs
 * Exit code 0 and a final PASS line mean every check held. */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('./converter.js');

const FORMATS = ['UDEC8', 'UDEC12', 'UDEC16', 'U8', 'U6', 'U4'];
let failures = 0;
function check(ok, label) {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + label);
  if (!ok) failures++;
}

/* The page's no-file-picked seed (app.js runConversion), so this script
   converts the same synthetic model the demo converts by default. */
const model = C.syntheticTensors(C.strSeedHash('tensorpets-web-demo-seed'));
const totalWeights = model.reduce((s, e) => s + e.t.rows * e.t.cols, 0);
console.log('synthetic model: ' + model.length + ' tensors, ' + totalWeights + ' weights');

const packs = {};
for (const format of FORMATS) {
  const pack = C.quantizeModel(model, format);
  packs[format] = pack;
  const chk = C.recomputeGeneration(pack.bytes);
  check(!!chk, format + ': written bytes parse back (' + pack.bytes.length + ' bytes)');
  check(!!chk && chk.ok, format + ': birthmark MATCH (recomputed ' +
    (chk ? C.genHex(chk.recomputed) : '?') + ' == header ' + (chk ? C.genHex(chk.stored) : '?') + ')');
  check(!!chk && chk.stored === pack.gen, format + ': header generation == writer generation ' + C.genHex(pack.gen));
  const decoded = C.decodePack(pack);
  let finite = true, weights = 0;
  for (const t of decoded) {
    weights += t.w.length;
    for (let i = 0; i < t.w.length; i++) if (!Number.isFinite(t.w[i])) finite = false;
  }
  check(finite && weights === totalWeights,
    format + ': decode round trip yields ' + weights + ' finite weights');
}

/* Breed, the page's recipe (decode both parents, per-weight mean,
   requantize), with two distinct parents and the settled default output. */
{
  const right = C.quantizeModel(
    C.syntheticTensors(C.strSeedHash('verify-converter-second-parent')), 'UDEC8');
  const a = C.decodePack(packs.UDEC8), b = C.decodePack(right);
  const childModel = a.map((ta, i) => {
    const w = new Float32Array(ta.w.length);
    for (let k = 0; k < w.length; k++) w[k] = (ta.w[k] + b[i].w[k]) / 2;
    return { name: ta.name, t: { rows: ta.rows, cols: ta.cols, w } };
  });
  const child = C.quantizeModel(childModel, 'UDEC8');
  const chk = C.recomputeGeneration(child.bytes);
  check(!!chk && chk.ok, 'breed UDEC8 x UDEC8 -> UDEC8 child: birthmark MATCH (gen ' +
    C.genHex(child.gen) + ')');
}

function relErr(pack) {
  const decoded = C.decodePack(pack);
  let e = 0, d = 0;
  decoded.forEach((t, i) => {
    const orig = model[i].t.w;
    for (let k = 0; k < orig.length; k++) {
      const df = t.w[k] - orig[k];
      e += df * df; d += orig[k] * orig[k];
    }
  });
  return Math.sqrt(e / d);
}
const eU = ['U4', 'U6', 'U8'].map(f => relErr(packs[f]));
const eD = ['UDEC8', 'UDEC12', 'UDEC16'].map(f => relErr(packs[f]));
console.log('  decoded rel L2 vs synthetic input: U4 ' + eU[0].toExponential(3) +
  ' > U6 ' + eU[1].toExponential(3) + ' > U8 ' + eU[2].toExponential(3));
console.log('  decoded rel L2 vs synthetic input: UDEC8 ' + eD[0].toExponential(3) +
  ' > UDEC12 ' + eD[1].toExponential(3) + ' > UDEC16 ' + eD[2].toExponential(3));
check(eU[0] > eU[1] && eU[1] > eU[2], 'uniform ladder: decoded error shrinks with width');
check(eD[0] > eD[1] && eD[1] > eD[2], 'UDEC ladder: decoded error shrinks with width');

console.log(failures === 0
  ? 'PASS: converter verification, all checks green (' + FORMATS.length + ' formats, birthmark MATCH on every pack)'
  : 'FAIL: ' + failures + ' check(s) failed');
process.exit(failures === 0 ? 0 : 1);
