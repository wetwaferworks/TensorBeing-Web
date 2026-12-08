// upack_ref.mjs — CPU reference model of the NTSE packed GEMV math, in JS.
//
// This is a from-the-spec port of the decode and DTC semantics defined by
// NTSE's u_pack.h (uniform U4/U6/U8/U12) and u_dec.h (UDEC family), and of
// the lane arithmetic in u_dtc_sgn.c / u_dtc_dec.c. It exists so the WGSL
// kernels in ../kernels can be validated on paper: the kernels implement
// exactly the data flow modelled here (see gemvU8SgnShaderSim), and this
// reference is itself pinned to the C semantics by test_gemv.mjs.
//
// Precision model: C uses IEEE binary32 (float) arithmetic throughout the
// lanes. JS numbers are binary64, so every arithmetic step that is a float
// op in C is wrapped in Math.fround here. Products of two binary32 values
// are exact in binary64, and sums of the magnitudes involved here round
// identically; the one theoretical hazard is double rounding of a binary64
// quotient back to binary32 in the quantizer's w/sd step, which is orders
// of magnitude below the 1e-6 rel L2 PASS tolerance the C harness itself
// uses. The fp64 reference below is the same control the C harness uses.
//
// No weights, no pack files: everything here runs on synthetic data.

export const UP_G = 128;
export const upQmax = (b) => (1 << (b - 1)) - 1;
export const upOff = (b) => 1 << (b - 1);
export const upGbytes = (b) => 16 * b;

const F = Math.fround;

/* ---- binary16 <-> binary32, a bit-level port of up_f2h / up_h2f ---- */
/* up_f2h takes the binary32 bit pattern of its input. Its quirks are the
 * spec: finite overflow saturates to 0x7bff (it does NOT become Inf),
 * while Inf/NaN inputs keep the Inf/NaN form. */
const _f32 = new Float32Array(1);
const _u32 = new Uint32Array(_f32.buffer);
export function f32bits(x) { _f32[0] = x; return _u32[0]; }

export function upF2h(f) {
  const x = f32bits(f);
  const s = (x >> 16) & 0x8000;
  let e = ((x >> 23) & 255) - 127 + 15;
  const m = x & 0x7fffff;
  if (((x >> 23) & 255) === 255) return (s | 0x7c00 | (m ? 0x200 : 0)) & 0xffff;
  if (e <= 0) {
    if (e < -10) return s;
    const mm = m | 0x800000;
    const sh = 14 - e;
    let hm = mm >>> sh;
    const rem = mm & ((1 << sh) - 1), half = 1 << (sh - 1);
    if (rem > half || (rem === half && (hm & 1))) hm++;
    return (s | hm) & 0xffff;
  }
  if (e >= 31) return (s | 0x7bff) & 0xffff; /* saturate finite overflow */
  let hm = m >> 13;
  const rem = m & 0x1fff;
  let h = s | (e << 10) | hm;
  if (rem > 0x1000 || (rem === 0x1000 && (hm & 1))) h++;
  return h & 0xffff;
}

export function upH2f(h) {
  const s = (h & 0x8000) << 16, e = (h >> 10) & 31, m = h & 1023;
  if (e === 0) {
    /* subnormal: ldexpf(m, -24), exact in binary64 */
    const v = m * Math.pow(2, -24);
    return (h & 0x8000) ? -v : v;
  }
  if (e === 31) {
    if (m === 0) return (h & 0x8000) ? -Infinity : Infinity;
    return NaN;
  }
  const v = (m | 1024) * Math.pow(2, e - 25);
  return (h & 0x8000) ? -v : v;
}

/* ---- code packing within one group (port of up_put / up_get) ---- */
export function upPut(b, gp, k, c) {
  if (b === 8) { gp[k] = c; return; }
  if (b === 4) { gp[k >> 1] |= (c << (4 * (k & 1))) & 0xff; return; }
  if (b === 12) {
    const bit = 12 * k, by = bit >> 3, sh = bit & 7;
    gp[by] |= (c << sh) & 0xff;
    gp[by + 1] |= (c >> (8 - sh)) & 0xff;
    if (sh > 4) gp[by + 2] |= (c >> (16 - sh)) & 0xff;
    return;
  }
  /* b == 6 */
  const bit = 6 * k, by = bit >> 3, sh = bit & 7;
  gp[by] |= (c << sh) & 0xff;
  if (sh > 2) gp[by + 1] |= (c >> (8 - sh)) & 0xff;
}

export function upGet(b, gp, k) {
  if (b === 8) return gp[k];
  if (b === 4) return (gp[k >> 1] >> (4 * (k & 1))) & 15;
  if (b === 12) {
    const bit = 12 * k, by = bit >> 3, sh = bit & 7;
    let v = gp[by] >> sh;
    v |= gp[by + 1] << (8 - sh);
    if (sh > 4) v |= gp[by + 2] << (16 - sh);
    return v & 4095;
  }
  const bit = 6 * k, by = bit >> 3, sh = bit & 7;
  let v = gp[by] >> sh;
  if (sh > 2) v |= gp[by + 1] << (8 - sh);
  return v & 63;
}

/* round to nearest integer, ties to even — C rintf on a binary32 value */
export function rintEven(x) {
  const fl = Math.floor(x), d = x - fl;
  if (d > 0.5) return fl + 1;
  if (d < 0.5) return fl;
  return (fl % 2 === 0) ? fl : fl + 1;
}

/* ---- quantize / decode one row (ports of up_quant_row / up_decode_row) ---- */
export function upQuantRow(w, cols, b) {
  const NG = Math.ceil(cols / UP_G), qmax = upQmax(b), off = upOff(b), GB = upGbytes(b);
  const codes = new Uint8Array(NG * GB), scales = new Uint16Array(NG);
  for (let gi = 0; gi < NG; gi++) {
    const s0 = gi * UP_G, n = Math.min(UP_G, cols - s0);
    let m = 0;
    for (let k = 0; k < n; k++) { const a = Math.abs(w[s0 + k]); if (a > m) m = a; }
    const s = m > 0 ? F(m / qmax) : 1;
    const h = upF2h(s), sd = upH2f(h);
    const zs = !(sd > 0);
    scales[gi] = zs ? 0 : h;
    const gp = codes.subarray(gi * GB, (gi + 1) * GB);
    for (let k = 0; k < UP_G; k++) {
      let qi = 0;
      if (k < n && !zs) {
        let q = rintEven(F(w[s0 + k] / sd));
        if (q > qmax) q = qmax;
        if (q < -qmax) q = -qmax;
        qi = q;
      }
      upPut(b, gp, k, qi + off);
    }
  }
  return { codes, scales, NG };
}

export function upDecodeRow(codes, scales, cols, b) {
  const NG = Math.ceil(cols / UP_G), off = upOff(b), GB = upGbytes(b);
  const w = new Float32Array(cols);
  for (let gi = 0; gi < NG; gi++) {
    const sd = upH2f(scales[gi]);
    const gp = codes.subarray(gi * GB, (gi + 1) * GB);
    const n = Math.min(UP_G, cols - gi * UP_G);
    for (let k = 0; k < n; k++) w[gi * UP_G + k] = F((upGet(b, gp, k) - off) * sd);
  }
  return w;
}

/* ---- GEMV lanes over a quantized matrix ----
 * Matrix input shape: { rows, cols, b, codes: Uint8Array, scales: Uint16Array }
 * with row r's codes at r*NG*GB and its scales at r*NG, exactly as in a pack. */

/* fp64 reference on the decoded matrix (the C harness's Y64 control) */
export function gemvFp64(M, x) {
  const { rows, cols, b } = M, NG = Math.ceil(cols / UP_G), GB = upGbytes(b);
  const y = new Float64Array(rows);
  for (let r = 0; r < rows; r++) {
    const w = upDecodeRow(M.codes.subarray(r * NG * GB, (r + 1) * NG * GB),
                          M.scales.subarray(r * NG, (r + 1) * NG), cols, b);
    let a = 0;
    for (let k = 0; k < cols; k++) a += w[k] * x[k];
    y[r] = a;
  }
  return y;
}

/* fp32 dense control (the C harness's YD): decode, then per-group binary32
 * partial sums in k order, group sums added in group order. */
export function gemvDense(M, x) {
  const { rows, cols, b } = M, NG = Math.ceil(cols / UP_G), GB = upGbytes(b);
  const y = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    const w = upDecodeRow(M.codes.subarray(r * NG * GB, (r + 1) * NG * GB),
                          M.scales.subarray(r * NG, (r + 1) * NG), cols, b);
    let d = 0;
    for (let g = 0; g < NG; g++) {
      let s = 0;
      const k1 = Math.min(cols, (g + 1) * UP_G);
      for (let k = g * UP_G; k < k1; k++) s = F(s + F(w[k] * x[k]));
      d = F(d + s);
    }
    y[r] = d;
  }
  return y;
}

/* DTC full-table lane: TF[k][c] = x_k * (c - off); one gather per weight. */
export function gemvDtcFull(M, x) {
  const { rows, cols, b } = M, NG = Math.ceil(cols / UP_G), GB = upGbytes(b), off = upOff(b), NC = 1 << b;
  const TF = new Float32Array(cols * NC);
  for (let k = 0; k < cols; k++)
    for (let c = 0; c < NC; c++) TF[k * NC + c] = F(x[k] * (c - off));
  const y = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    for (let g = 0; g < NG; g++) {
      const sd = upH2f(M.scales[r * NG + g]);
      const gp = M.codes.subarray((r * NG + g) * GB, (r * NG + g + 1) * GB);
      const n = Math.min(UP_G, cols - g * UP_G);
      let sb = 0;
      for (let k = 0; k < n; k++) sb = F(sb + TF[(g * UP_G + k) * NC + upGet(b, gp, k)]);
      acc = F(acc + F(sd * sb));
    }
    y[r] = acc;
  }
  return y;
}

/* DTC sign-sum lane, exactly as u_dtc_sgn.c: c = 2j + s,
 * TB[k][j] = x_k * (2j - off), QN[q][m] = sum of x_{4q+i} over set bits i of m,
 * group sum = sd * (sum_k TB + sum over 8-blocks of QN nibble lookups). */
export function gemvDtcSgn(M, x) {
  const { rows, cols, b } = M, NG = Math.ceil(cols / UP_G), GB = upGbytes(b), off = upOff(b), N = 1 << (b - 1);
  const TB = new Float32Array(cols * N);
  for (let k = 0; k < cols; k++)
    for (let j = 0; j < N; j++) TB[k * N + j] = F(x[k] * (2 * j - off));
  const nq = Math.ceil(cols / 4), QN = new Float32Array(nq * 16);
  for (let q = 0; q < nq; q++) {
    const x4 = [0, 1, 2, 3].map(i => (4 * q + i < cols ? x[4 * q + i] : 0));
    for (let m = 0; m < 16; m++) {
      let s = 0;
      for (let i = 0; i < 4; i++) if ((m >> i) & 1) s = F(s + x4[i]);
      QN[q * 16 + m] = s;
    }
  }
  const y = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    for (let g = 0; g < NG; g++) {
      const sd = upH2f(M.scales[r * NG + g]);
      const gp = M.codes.subarray((r * NG + g) * GB, (r * NG + g + 1) * GB);
      const n = Math.min(UP_G, cols - g * UP_G);
      let sb = 0, sp = 0;
      for (let b8 = 0; b8 * 8 < n; b8++) {
        const nv = Math.min(8, n - b8 * 8), k0 = g * UP_G + b8 * 8;
        let m = 0;
        for (let t = 0; t < nv; t++) {
          const c = upGet(b, gp, b8 * 8 + t);
          m |= (c & 1) << t;
          sb = F(sb + TB[(k0 + t) * N + (c >> 1)]);
        }
        const q0 = k0 >> 2;
        if (nv > 4) { sp = F(sp + QN[q0 * 16 + (m & 15)]); sp = F(sp + QN[(q0 + 1) * 16 + (m >> 4)]); }
        else sp = F(sp + QN[q0 * 16 + (m & 15)]);
      }
      acc = F(acc + F(sd * F(sb + sp)));
    }
    y[r] = acc;
  }
  return y;
}

/* Shader-faithful model of kernels/gemv_u8_sgn.wgsl: same sign-sum table,
 * but the low-bit term is a predicated add (v += x_k when c is odd) instead
 * of the QN table, and each 128-wide group is summed by the workgroup tree
 * reduction (stride 64, 32, ..., 1) the kernel performs. Padding lanes of a
 * short last group contribute exactly 0, as in the kernel. */
export function gemvU8SgnShaderSim(M, x) {
  const { rows, cols } = M, b = 8, NG = Math.ceil(cols / UP_G), GB = upGbytes(b), off = upOff(b), N = 128;
  const TB = new Float32Array(cols * N);
  for (let k = 0; k < cols; k++)
    for (let j = 0; j < N; j++) TB[k * N + j] = F(x[k] * (2 * j - off));
  const y = new Float32Array(rows);
  const red = new Float32Array(UP_G);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    for (let g = 0; g < NG; g++) {
      const sd = upH2f(M.scales[r * NG + g]);
      const gp = M.codes.subarray((r * NG + g) * GB, (r * NG + g + 1) * GB);
      for (let k = 0; k < UP_G; k++) {
        const kg = g * UP_G + k;
        let v = 0;
        if (kg < cols) {
          const c = gp[k];
          v = TB[kg * N + (c >> 1)];
          if (c & 1) v = F(v + x[kg]);
        }
        red[k] = v;
      }
      for (let stride = 64; stride > 0; stride >>= 1)
        for (let i = 0; i < stride; i++) red[i] = F(red[i] + red[i + stride]);
      acc = F(acc + F(sd * red[0]));
    }
    y[r] = acc;
  }
  return y;
}

/* ---- UDEC family (u_dec.h): UDEC8 / UDEC12 / UDEC16 ----
 * A code is a signed decimal count in offset binary: value = (code - hmax)
 * / step * sd per group, sd = max|w| / vmax stored as binary16. Places:
 * UDEC8 {10, 1} (20 split entries), UDEC12 {100, 10, 1} (30), UDEC16
 * {1000, 100, 10, 1} (40). Full tables would be 199 / 1999 / 19999. */
export const udHmax = (bits) => bits === 8 ? 99 : bits === 12 ? 999 : 9999;
export const udStep = (bits) => bits === 8 ? 10 : 100;
export const udVmax = (bits) => bits === 8 ? 9.9 : bits === 12 ? 9.99 : 99.99;
export const udGbytes = (bits) => 16 * bits; /* 128 / 192 / 256 per group */
export const udPlaces = (bits) => bits === 8 ? [10, 1] : bits === 12 ? [100, 10, 1] : [1000, 100, 10, 1];

export function udPut(bits, gp, k, c) {
  if (bits === 8) { gp[k] = c; return; }
  if (bits === 12) { upPut(12, gp, k, c); return; }
  gp[2 * k] = c & 0xff; gp[2 * k + 1] = (c >> 8) & 0xff; /* UDEC16: uint16 LE stream */
}
export function udGet(bits, gp, k) {
  if (bits === 8) return gp[k];
  if (bits === 12) return upGet(12, gp, k);
  return gp[2 * k] | (gp[2 * k + 1] << 8);
}

export function udQuantRow(w, cols, bits) {
  const NG = Math.ceil(cols / UP_G), GB = udGbytes(bits), hmax = udHmax(bits), step = udStep(bits), vmax = udVmax(bits);
  const codes = new Uint8Array(NG * GB), scales = new Uint16Array(NG);
  for (let gi = 0; gi < NG; gi++) {
    const s0 = gi * UP_G, n = Math.min(UP_G, cols - s0);
    let m = 0;
    for (let k = 0; k < n; k++) { const a = Math.abs(w[s0 + k]); if (a > m) m = a; }
    const s = m > 0 ? F(m / vmax) : 1;
    const h = upF2h(s), sd = upH2f(h), zs = !(sd > 0);
    scales[gi] = zs ? 0 : h;
    const gp = codes.subarray(gi * GB, (gi + 1) * GB);
    for (let k = 0; k < UP_G; k++) {
      let hv = 0;
      if (k < n && !zs) {
        hv = rintEven(F(F(w[s0 + k] / sd) * step));
        hv = Math.max(-hmax, Math.min(hmax, hv));
      }
      udPut(bits, gp, k, hv + hmax);
    }
  }
  return { codes, scales, NG };
}

export function udDecodeRow(codes, scales, cols, bits) {
  const NG = Math.ceil(cols / UP_G), GB = udGbytes(bits), hmax = udHmax(bits), step = udStep(bits);
  const out = new Float32Array(cols);
  for (let gi = 0; gi < NG; gi++) {
    const sd = scales[gi] ? upH2f(scales[gi]) : 0;
    const gm = F(sd / step); /* the step folds into the group multiplier */
    const gp = codes.subarray(gi * GB, (gi + 1) * GB);
    const n = Math.min(UP_G, cols - gi * UP_G);
    for (let k = 0; k < n; k++) out[gi * UP_G + k] = F((udGet(bits, gp, k) - hmax) * gm);
  }
  return out;
}

/* fp64 + fp32-dense controls over a UDEC matrix (same controls as uniform). */
export function gemvUdecFp64(M, x) {
  const { rows, cols, bits } = M, NG = Math.ceil(cols / UP_G), GB = udGbytes(bits);
  const y = new Float64Array(rows);
  for (let r = 0; r < rows; r++) {
    const w = udDecodeRow(M.codes.subarray(r * NG * GB, (r + 1) * NG * GB),
                          M.scales.subarray(r * NG, (r + 1) * NG), cols, bits);
    let a = 0;
    for (let k = 0; k < cols; k++) a += w[k] * x[k];
    y[r] = a;
  }
  return y;
}
export function gemvUdecDense(M, x) {
  const { rows, cols, bits } = M, NG = Math.ceil(cols / UP_G), GB = udGbytes(bits);
  const y = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    const w = udDecodeRow(M.codes.subarray(r * NG * GB, (r + 1) * NG * GB),
                          M.scales.subarray(r * NG, (r + 1) * NG), cols, bits);
    let d = 0;
    for (let g = 0; g < NG; g++) {
      let s = 0;
      const k1 = Math.min(cols, (g + 1) * UP_G);
      for (let k = g * UP_G; k < k1; k++) s = F(s + F(w[k] * x[k]));
      d = F(d + s);
    }
    y[r] = d;
  }
  return y;
}

/* UDEC full-table lane: TF[k][c] = x_k * (c - hmax). Only sane for UDEC8
 * (199 entries); UDEC12 needs 1999 and UDEC16 19999 entries per activation. */
export function gemvUdecFull(M, x) {
  const { rows, cols, bits } = M, NG = Math.ceil(cols / UP_G), GB = udGbytes(bits);
  const hmax = udHmax(bits), step = udStep(bits), NC = 2 * hmax + 1;
  const TF = new Float32Array(cols * NC);
  for (let k = 0; k < cols; k++)
    for (let c = 0; c < NC; c++) TF[k * NC + c] = F(x[k] * (c - hmax));
  const y = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    for (let g = 0; g < NG; g++) {
      const gm = F(upH2f(M.scales[r * NG + g]) / step);
      const gp = M.codes.subarray((r * NG + g) * GB, (r * NG + g + 1) * GB);
      const n = Math.min(UP_G, cols - g * UP_G);
      let sb = 0;
      for (let kk = 0; kk < n; kk++) sb = F(sb + TF[(g * UP_G + kk) * NC + udGet(bits, gp, kk)]);
      acc = F(acc + F(gm * sb));
    }
    y[r] = acc;
  }
  return y;
}

/* UDEC Split DTC lane (u_dtc_dec.c lane 1): TP[(k*NP + p)*10 + d] =
 * x_k * place_p * d; per weight, sign(h) * sum_p TP[digit_p(|h|)], digits
 * recovered arithmetically; group multiplier gm = sd / step applied once. */
export function gemvUdecSplit(M, x) {
  const { rows, cols, bits } = M, NG = Math.ceil(cols / UP_G), GB = udGbytes(bits);
  const hmax = udHmax(bits), step = udStep(bits), places = udPlaces(bits), NP = places.length, NE = 10 * NP;
  const TP = new Float32Array(cols * NE);
  for (let k = 0; k < cols; k++)
    for (let p = 0; p < NP; p++) {
      const base = F(x[k] * places[p]);
      for (let d = 0; d < 10; d++) TP[(k * NP + p) * 10 + d] = F(base * d);
    }
  const y = new Float32Array(rows);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    for (let g = 0; g < NG; g++) {
      const gm = F(upH2f(M.scales[r * NG + g]) / step);
      const gp = M.codes.subarray((r * NG + g) * GB, (r * NG + g + 1) * GB);
      const n = Math.min(UP_G, cols - g * UP_G);
      let sb = 0;
      for (let kk = 0; kk < n; kk++) {
        const c = udGet(bits, gp, kk), h = c - hmax, a = Math.abs(h), k = g * UP_G + kk;
        let s = 0;
        for (let p = 0; p < NP; p++) s = F(s + TP[(k * NP + p) * 10 + (Math.floor(a / places[p]) % 10)]);
        sb = F(sb + F((h < 0 ? -1 : 1) * s));
      }
      acc = F(acc + F(gm * sb));
    }
    y[r] = acc;
  }
  return y;
}

/* Shader-faithful model of kernels/udec8_gemv.wgsl (the hot path): the
 * 199-entry full table, each group summed by the workgroup tree reduction. */
export function gemvUdecFullShaderSim(M, x) {
  const { rows, cols, bits } = M, NG = Math.ceil(cols / UP_G), GB = udGbytes(bits);
  const hmax = udHmax(bits), step = udStep(bits), NC = 2 * hmax + 1;
  const TF = new Float32Array(cols * NC);
  for (let k = 0; k < cols; k++)
    for (let c = 0; c < NC; c++) TF[k * NC + c] = F(x[k] * (c - hmax));
  const y = new Float32Array(rows);
  const red = new Float32Array(UP_G);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    for (let g = 0; g < NG; g++) {
      const gm = F(upH2f(M.scales[r * NG + g]) / step);
      const gp = M.codes.subarray((r * NG + g) * GB, (r * NG + g + 1) * GB);
      for (let k = 0; k < UP_G; k++) {
        const kg = g * UP_G + k;
        red[k] = kg < cols ? TF[kg * NC + udGet(bits, gp, k)] : 0;
      }
      for (let stride = 64; stride > 0; stride >>= 1)
        for (let i = 0; i < stride; i++) red[i] = F(red[i] + red[i + stride]);
      acc = F(acc + F(gm * red[0]));
    }
    y[r] = acc;
  }
  return y;
}

/* Shader-faithful model of kernels/udec_split_gemv.wgsl: same digit tables
 * and arithmetic digit extraction, but each group is summed by the
 * workgroup tree reduction (stride 64..1); padding lanes contribute 0. */
export function gemvUdecSplitShaderSim(M, x) {
  const { rows, cols, bits } = M, NG = Math.ceil(cols / UP_G), GB = udGbytes(bits);
  const hmax = udHmax(bits), step = udStep(bits), places = udPlaces(bits), NP = places.length, NE = 10 * NP;
  const TP = new Float32Array(cols * NE);
  for (let k = 0; k < cols; k++)
    for (let p = 0; p < NP; p++) {
      const base = F(x[k] * places[p]);
      for (let d = 0; d < 10; d++) TP[(k * NP + p) * 10 + d] = F(base * d);
    }
  const y = new Float32Array(rows);
  const red = new Float32Array(UP_G);
  for (let r = 0; r < rows; r++) {
    let acc = 0;
    for (let g = 0; g < NG; g++) {
      const gm = F(upH2f(M.scales[r * NG + g]) / step);
      const gp = M.codes.subarray((r * NG + g) * GB, (r * NG + g + 1) * GB);
      for (let k = 0; k < UP_G; k++) {
        const kg = g * UP_G + k;
        let v = 0;
        if (kg < cols) {
          const c = udGet(bits, gp, k), h = c - hmax, a = Math.abs(h);
          let s = 0;
          for (let p = 0; p < NP; p++) s = F(s + TP[(kg * NP + p) * 10 + (Math.floor(a / places[p]) % 10)]);
          v = F((h < 0 ? -1 : 1) * s);
        }
        red[k] = v;
      }
      for (let stride = 64; stride > 0; stride >>= 1)
        for (let i = 0; i < stride; i++) red[i] = F(red[i] + red[i + stride]);
      acc = F(acc + F(gm * red[0]));
    }
    y[r] = acc;
  }
  return y;
}

/* ---- deterministic synthetic data: the C harness's own generator ----
 * splitmix64 frand in [-1, 1), seeded by FNV-1a of a name (u_dtc_sgn.c). */
export function fnv1a(str) {
  let h = 1469598103934665603n;
  for (let i = 0; i < str.length; i++) { h ^= BigInt(str.charCodeAt(i)); h = (h * 1099511628211n) & 0xffffffffffffffffn; }
  return h;
}
export function frandStream(seedBig) {
  let s = seedBig;
  return () => {
    s = (s + 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn;
    let z = s;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
    z = z ^ (z >> 31n);
    return F(Number(z >> 11n) * (1 / 9007199254740992) * 2 - 1);
  };
}

export function relL2(a, ref) {
  let e = 0, d = 0;
  for (let i = 0; i < ref.length; i++) { const t = a[i] - ref[i]; e += t * t; d += ref[i] * ref[i]; }
  return Math.sqrt(e / (d > 0 ? d : 1));
}
