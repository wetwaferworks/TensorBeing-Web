// quantize_udec.wgsl — in-browser pack conversion to the UDEC family.
//
// This is the conversion half of the Tensor Beings web pipeline: a visitor
// picks a local model, its fp32 (or dequantized) weights land in a GPU
// buffer, and this kernel writes a .nq2 UDEC payload — codes + binary16
// scales — without the weights ever leaving the machine. The recombinant
// output of a breeding run goes through the same kernel.
//
// Target formats (JD ruling, 2026-12-08): UDEC8 is the PRIMARY target
// (mode 0; both hemisphere seats and the default recombinant output are
// UDEC8); UDEC12 output is supported (mode 1) as the preferred step-up.
// UDEC16 shares this code path arithmetically; its 16-bit stream writer
// is a follow-up, not a redesign.
//
// Semantics are a line-level port of u_dec.h's quantizers:
//   per 128-weight group: m = max|w|; s = m / vmax (or 1 if m == 0);
//   h = binary16(s) with up_f2h's exact rounding (finite overflow
//   saturates to 0x7bff); sd = binary32(h); if sd underflows to 0 the
//   group stores scale 0 and every code is the zero code (hmax);
//   otherwise code = clamp(rint((w / sd) * step), -hmax, +hmax) + hmax,
//   rint rounding ties to even.
//
// One workgroup handles one (row, group): workgroup_id = (group, row).
// The scales buffer must be ZERO-INITIALIZED: two groups share each u32
// and each workgroup atomicOr's its half in.
//
// The JS model of this math is udQuantRow in ../ref/upack_ref.mjs,
// validated by ../ref/test_gemv.mjs (quantizer edge rows included).

struct Params {
  rows: u32, cols: u32, ngr: u32, mode: u32,
  hmax: i32, vmax: f32, _p0: u32, _p1: u32,
};

@group(0) @binding(0) var<storage, read> ws: array<f32>;              // source weights, row-major
@group(0) @binding(1) var<storage, read_write> codes: array<u32>;     // packed codes out
@group(0) @binding(2) var<storage, read_write> scales: array<atomic<u32>>; // binary16 pairs out
@group(0) @binding(3) var<uniform> P: Params;

// binary32 -> binary16, a bit-level port of up_f2h (u_pack.h)
fn f2h(x: f32) -> u32 {
  let xb = bitcast<u32>(x);
  let s = (xb >> 16u) & 0x8000u;
  let e = i32((xb >> 23u) & 255u) - 127 + 15;
  let m = xb & 0x7fffffu;
  if (((xb >> 23u) & 255u) == 255u) { return s | 0x7c00u | select(0u, 0x200u, m != 0u); }
  if (e <= 0) {
    if (e < -10) { return s; }
    let mm = m | 0x800000u;
    let sh = u32(14 - e);
    var hm = mm >> sh;
    let rem = mm & ((1u << sh) - 1u);
    let half = 1u << (sh - 1u);
    if (rem > half || (rem == half && (hm & 1u) == 1u)) { hm += 1u; }
    return s | hm;
  }
  if (e >= 31) { return s | 0x7bffu; }   // saturate finite overflow, as the C does
  let hm = m >> 13u;
  let rem = m & 0x1fffu;
  var h = s | (u32(e) << 10u) | hm;
  if (rem > 0x1000u || (rem == 0x1000u && (hm & 1u) == 1u)) { h += 1u; }
  return h;
}

fn h2f(h: u32) -> f32 {
  let sign = (h & 0x8000u) << 16u;
  let e = (h >> 10u) & 31u;
  let m = h & 1023u;
  if (e == 0u) {
    if (m == 0u) { return bitcast<f32>(sign); }
    var mm = m;
    var adj = 0u;
    while (mm < 1024u) { mm <<= 1u; adj += 1u; }
    return bitcast<f32>(sign | ((113u - adj) << 23u) | ((mm & 1023u) << 13u));
  }
  if (e == 31u) { return bitcast<f32>(sign | 0x7f800000u | (m << 13u)); }
  return bitcast<f32>(sign | ((e + 112u) << 23u) | (m << 13u));
}

// round to nearest, ties to even (WGSL's round() is half-away-from-zero)
fn rint_even(x: f32) -> f32 {
  let f = floor(x);
  let d = x - f;
  if (d > 0.5) { return f + 1.0; }
  if (d < 0.5) { return f; }
  return select(f + 1.0, f, (i32(f) % 2) == 0);
}

var<workgroup> red: array<f32, 128>;
var<workgroup> qc: array<u32, 128>;

@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let g = wg.x;
  let r = wg.y;
  let k = lid.x;
  let n = min(128u, P.cols - g * 128u);
  var wv = 0.0;
  if (k < n) { wv = ws[r * P.cols + g * 128u + k]; }

  red[k] = abs(wv);
  workgroupBarrier();
  for (var st = 64u; st > 0u; st >>= 1u) {
    if (k < st) { red[k] = max(red[k], red[k + st]); }
    workgroupBarrier();
  }
  let m = red[0];
  let step = select(100.0, 10.0, P.mode == 0u);
  let s = select(1.0, m / P.vmax, m > 0.0);
  let h = f2h(s);
  let sd = h2f(h);
  let zs = !(sd > 0.0);

  var code = u32(P.hmax);   // the zero code
  if (k < n && !zs) {
    var q = rint_even((wv / sd) * step);
    q = clamp(q, f32(-P.hmax), f32(P.hmax));
    code = u32(i32(q) + P.hmax);
  }
  qc[k] = code;
  workgroupBarrier();

  let gout = (r * P.ngr + g);
  if (P.mode == 0u) {
    // UDEC8: 128 bytes = 32 words
    if (k < 32u) {
      codes[gout * 32u + k] = qc[4u * k] | (qc[4u * k + 1u] << 8u) | (qc[4u * k + 2u] << 16u) | (qc[4u * k + 3u] << 24u);
    }
  } else {
    // UDEC12: 192 bytes = 48 words, little-endian 12-bit stream
    if (k < 48u) {
      var word = 0u;
      let base = i32(32u * k);
      for (var j = 0u; j < 128u; j++) {
        let sh = i32(12u * j) - base;
        if (sh >= 0 && sh < 32) { word |= qc[j] << u32(sh); }
        else if (sh < 0 && sh > -12) { word |= qc[j] >> u32(-sh); }
      }
      codes[gout * 48u + k] = word;
    }
  }
  if (k == 0u) {
    let stored = select(h, 0u, zs);
    atomicOr(&scales[gout >> 1u], stored << (16u * (gout & 1u)));
  }
}
