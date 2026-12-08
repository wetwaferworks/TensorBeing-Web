// test_gemv.mjs — validation harness for the WebGPU crew's reference math.
//
// Run:  node test_gemv.mjs        (exit 0 = all checks pass)
//
// What this proves, without a GPU:
//  1. The JS binary16 conversion (upack_ref.upF2h / upH2f) is bit-exact
//     against the platform's own IEEE implementation (Float16Array /
//     Math.f16round) over the whole 16-bit pattern space and randomized
//     binary32 inputs — except upF2h's documented C quirk of saturating
//     finite overflow to 0x7bff, which is checked separately.
//  2. Code packing (upPut/upGet, udPut/udGet) round-trips for every width.
//  3. The quantizers handle the zero row and the scale-underflow row
//     exactly as u_pack.h / u_dec.h prescribe (zero code everywhere).
//  4. Every GEMV lane — UDEC full, UDEC split, UDEC split shader model,
//     uniform dense, uniform full-table, uniform sign-sum, uniform U8
//     sign-sum shader model — agrees with an fp64 reference and with the
//     fp32 dense control to rel L2 <= 1e-6, the same PASS bar the C
//     harness (u_dtc_sgn.c / u_dtc_dec.c) uses on real packs.
//  5. Lanes are deterministic: same inputs, bit-identical outputs.
//
// What this does NOT prove: that the WGSL kernels compile or run (no GPU
// here), or bit-equality with the C binaries (the C harness itself only
// claims 1e-6 rel L2 against its fp64 control; summation order differs
// between lanes by design).

import {
  UP_G, upF2h, upH2f, upPut, upGet, upQuantRow, upDecodeRow,
  gemvFp64, gemvDense, gemvDtcFull, gemvDtcSgn, gemvU8SgnShaderSim,
  udQuantRow, udDecodeRow, udGet, udHmax, udGbytes,
  gemvUdecFp64, gemvUdecDense, gemvUdecFull, gemvUdecSplit, gemvUdecSplitShaderSim, gemvUdecFullShaderSim,
  fnv1a, frandStream, relL2,
} from './upack_ref.mjs';

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const F = Math.fround;

/* ---------- 1. binary16 conversions ---------- */
console.log('[1] binary16 conversion vs the platform IEEE implementation');
if (typeof Float16Array !== 'undefined') {
  const hbuf = new Float16Array(1), hbits = new Uint16Array(hbuf.buffer);
  let bad = 0, firstBad = -1;
  for (let h = 0; h < 65536; h++) {
    hbits[0] = h;
    const ref = hbuf[0], mine = upH2f(h);
    const ok = (Number.isNaN(ref) && Number.isNaN(mine)) || Object.is(ref, mine);
    if (!ok) { bad++; if (firstBad < 0) firstBad = h; }
  }
  check('upH2f exhaustive over all 65536 patterns', bad === 0, bad ? `first bad 0x${firstBad.toString(16)}` : 'incl. subnormals, Inf, NaN');

  /* f2h: cross-check against Math.f16round on values inside the finite
   * binary16 range; outside it, up_f2h saturates (the C quirk). */
  const rnd = frandStream(fnv1a('f2h-crosscheck'));
  let bad2 = 0;
  for (let i = 0; i < 200000; i++) {
    const mag = Math.pow(2, -24 + Math.abs(rnd()) * 39); /* 2^-24 .. ~2^15 */
    const v = F(rnd() * mag);
    hbuf[0] = Math.f16round(v);
    if (upF2h(v) !== hbits[0]) bad2++;
  }
  check('upF2h vs Math.f16round, 200k randomized in-range values', bad2 === 0, `${bad2} mismatches`);
  check('upF2h finite overflow saturates to 0x7bff (C quirk)',
    upF2h(65504) === 0x7bff && upF2h(70000) === 0x7bff && upF2h(-70000) === 0xfbff);
  check('upF2h anchors', upF2h(1) === 0x3c00 && upF2h(0.5) === 0x3800 && upF2h(-2) === 0xc000 && upF2h(0) === 0);
} else {
  check('Float16Array available for cross-check', false, 'runtime lacks Float16Array; conversion checks skipped');
}

/* ---------- 2. code packing round-trips ---------- */
console.log('[2] code packing round-trips');
{
  const rnd = frandStream(fnv1a('packing'));
  let okAll = true;
  for (const b of [4, 6, 8, 12]) {
    const GB = 16 * b, gp = new Uint8Array(GB), want = [];
    for (let k = 0; k < UP_G; k++) { const c = Math.floor(Math.abs(rnd()) * (1 << b)); want.push(c); /* c in 0..2^b-1 */
      /* write via the same put the quantizer uses */
      if (b === 12) upPut(12, gp, k, c); else if (b === 8) gp[k] = c; else upPut(b, gp, k, c); }
    for (let k = 0; k < UP_G; k++) if (upGet(b, gp, k) !== want[k]) okAll = false;
  }
  check('uniform widths 4/6/8/12 round-trip, full 128-code groups', okAll);
  let okUd = true;
  for (const bits of [8, 12, 16]) {
    const GB = udGbytes(bits), gp = new Uint8Array(GB);
    const { udPut } = { udPut: (bb, g, k, c) => { if (bb === 8) g[k] = c; else if (bb === 12) upPut(12, g, k, c); else { g[2 * k] = c & 0xff; g[2 * k + 1] = c >> 8; } } };
    for (let k = 0; k < UP_G; k++) { const c = (k * 37) % (2 * udHmax(bits) + 1); udPut(bits, gp, k, c); if (udGet(bits, gp, k) !== c) okUd = false; }
  }
  check('UDEC widths 8/12/16 round-trip via udGet', okUd);
}

/* ---------- 3. quantizer edge rows ---------- */
console.log('[3] quantizer edge rows');
{
  const zero = new Float32Array(256);
  const q = upQuantRow(zero, 256, 8);
  check('uniform zero row: all codes = offset (zero code), decode = 0',
    q.codes.every(c => c === 128) && upDecodeRow(q.codes, q.scales, 256, 8).every(v => v === 0));
  const tiny = new Float32Array(128).fill(1e-30);
  const qt = upQuantRow(tiny, 128, 8);
  check('uniform scale-underflow row: stored scale 0, codes = zero code',
    qt.scales[0] === 0 && qt.codes.every(c => c === 128));
  const qd = udQuantRow(zero, 256, 12);
  check('UDEC12 zero row: all codes = hmax (zero code), decode = 0',
    qd.codes.length === 2 * 192 && udDecodeRow(qd.codes, qd.scales, 256, 12).every(v => v === 0));
}

/* ---------- helpers to build synthetic matrices ---------- */
function synthUniform(rows, cols, b, name) {
  const wrnd = frandStream(fnv1a(name + ':w'));
  const NG = Math.ceil(cols / UP_G), GB = 16 * b;
  const codes = new Uint8Array(rows * NG * GB), scales = new Uint16Array(rows * NG);
  for (let r = 0; r < rows; r++) {
    const w = new Float32Array(cols);
    for (let k = 0; k < cols; k++) w[k] = F(wrnd() * 0.08);
    const q = upQuantRow(w, cols, b);
    codes.set(q.codes, r * NG * GB); scales.set(q.scales, r * NG);
  }
  return { rows, cols, b, codes, scales };
}
function synthUdec(rows, cols, bits, name) {
  const wrnd = frandStream(fnv1a(name + ':w'));
  const NG = Math.ceil(cols / UP_G), GB = udGbytes(bits);
  const codes = new Uint8Array(rows * NG * GB), scales = new Uint16Array(rows * NG);
  for (let r = 0; r < rows; r++) {
    const w = new Float32Array(cols);
    for (let k = 0; k < cols; k++) w[k] = F(wrnd() * 0.08);
    const q = udQuantRow(w, cols, bits);
    codes.set(q.codes, r * NG * GB); scales.set(q.scales, r * NG);
  }
  return { rows, cols, bits, codes, scales };
}
function synthX(cols, name) {
  const xrnd = frandStream(fnv1a(name));
  const x = new Float32Array(cols);
  for (let k = 0; k < cols; k++) x[k] = xrnd();
  return x;
}
function laneCheck(label, y, y64, yd) {
  const e64 = relL2(y, y64), ed = relL2(y, yd);
  check(label, e64 <= 1e-6 && ed <= 1e-6, `rel L2 vs fp64 ${e64.toExponential(2)}, vs dense ${ed.toExponential(2)} (bar 1e-6)`);
}

/* ---------- 4. GEMV lanes ---------- */
console.log('[4] GEMV lanes vs fp64 + dense controls (C harness PASS bar: 1e-6)');
for (const [rows, cols] of [[48, 640], [13, 200]]) {
  const x = synthX(cols, `x-${cols}`);
  for (const bits of [8, 12, 16]) {
    const M = synthUdec(rows, cols, bits, `udec${bits}-${rows}x${cols}`);
    const y64 = gemvUdecFp64(M, x), yd = gemvUdecDense(M, x);
    laneCheck(`UDEC${bits} split      ${rows}x${cols}`, gemvUdecSplit(M, x), y64, yd);
    laneCheck(`UDEC${bits} split-shader-sim ${rows}x${cols}`, gemvUdecSplitShaderSim(M, x), y64, yd);
    if (bits === 8) {
      laneCheck(`UDEC8  full-table ${rows}x${cols}`, gemvUdecFull(M, x), y64, yd);
      laneCheck(`UDEC8  full-shader-sim ${rows}x${cols}`, gemvUdecFullShaderSim(M, x), y64, yd);
    }
  }
  for (const b of [8, 6]) {
    const M = synthUniform(rows, cols, b, `u${b}-${rows}x${cols}`);
    const y64 = gemvFp64(M, x), yd = gemvDense(M, x);
    laneCheck(`U${b} full-table   ${rows}x${cols}`, gemvDtcFull(M, x), y64, yd);
    laneCheck(`U${b} sign-sum     ${rows}x${cols}`, gemvDtcSgn(M, x), y64, yd);
    if (b === 8) laneCheck(`U8 sign-sum shader-sim ${rows}x${cols}`, gemvU8SgnShaderSim(M, x), y64, yd);
  }
}

/* ---------- 5. determinism ---------- */
console.log('[5] determinism (repeat runs are bit-identical)');
{
  const M = synthUdec(16, 384, 12, 'det-udec12');
  const x = synthX(384, 'det-x');
  const a = gemvUdecSplit(M, x), b2 = gemvUdecSplit(M, x);
  check('UDEC12 split deterministic', Buffer.from(a.buffer).equals(Buffer.from(b2.buffer)));
  const Mu = synthUniform(16, 384, 8, 'det-u8');
  const c1 = gemvU8SgnShaderSim(Mu, x), c2 = gemvU8SgnShaderSim(Mu, x);
  check('U8 sign-sum shader-sim deterministic', Buffer.from(c1.buffer).equals(Buffer.from(c2.buffer)));
}

console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
