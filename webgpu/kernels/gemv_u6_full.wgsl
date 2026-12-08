// gemv_u6_full.wgsl — SECONDARY lane: packed GEMV for uniform U6 packs,
// DTC full-table form (u_dtc_sgn.c lane 0).
//
// Uniform U6: 6-bit offset-binary codes (c = q + 32, q in -31..31) in a
// little-endian bit stream, 96 bytes per 128-weight group, one binary16
// scale per group (u_pack.h). Full table TF[k][c] = x[k] * (c - 32) has
// only 64 entries per activation, so the full lane is the right shape at
// this width; the group is staged as 24 u32 words (+ 1 guard word) and
// each thread extracts its code from workgroup memory.
//
// The JS reference lanes for this math are gemvDtcFull / gemvDtcSgn in
// ../ref/upack_ref.mjs (the C harness's summation order), validated by
// ../ref/test_gemv.mjs; this kernel's tree reduction is the same fixed
// order the other kernels use.

struct Params { rows: u32, cols: u32, ngr: u32, _pad: u32 };

@group(0) @binding(0) var<storage, read> codes: array<u32>;
@group(0) @binding(1) var<storage, read> scales: array<u32>;  // binary16, two per u32
@group(0) @binding(2) var<storage, read> table: array<f32>;   // TF[k * 64 + c]
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
@group(0) @binding(4) var<uniform> P: Params;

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

var<workgroup> gw: array<u32, 25>;   // 24 words of group + guard
var<workgroup> red: array<f32, 128>;
var<workgroup> gsd: f32;

@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let r = wg.x;
  let k = lid.x;
  if (r >= P.rows) { return; }
  var acc = 0.0;
  for (var g = 0u; g < P.ngr; g++) {
    if (k < 24u) { gw[k] = codes[((r * P.ngr + g) * 24u) + k]; }
    if (k == 24u) { gw[24] = 0u; }
    if (k == 0u) {
      let sidx = r * P.ngr + g;
      gsd = h2f((scales[sidx >> 1u] >> (16u * (sidx & 1u))) & 0xffffu);
    }
    workgroupBarrier();
    let kg = g * 128u + k;
    var v = 0.0;
    if (kg < P.cols) {
      let bit = 6u * k;
      let w = bit >> 5u;
      let sh = bit & 31u;
      var cv = gw[w] >> sh;
      if (sh > 26u) { cv |= gw[w + 1u] << (32u - sh); }
      v = table[kg * 64u + (cv & 63u)];
    }
    red[k] = v;
    workgroupBarrier();
    for (var st = 64u; st > 0u; st >>= 1u) {
      if (k < st) { red[k] += red[k + st]; }
      workgroupBarrier();
    }
    if (k == 0u) { acc += gsd * red[0]; }
    workgroupBarrier();
  }
  if (k == 0u) { y[r] = acc; }
}
