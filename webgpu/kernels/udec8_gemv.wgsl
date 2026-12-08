// udec8_gemv.wgsl — THE HOT PATH: packed GEMV for UDEC8, full-table DTC.
//
// UDEC8 is the default Tensor Beings format (JD ruling, 2026-12-08): both
// hemispheres seat as UDEC8 converts and the recombinant output defaults
// to UDEC8. A UDEC8 code is a byte, c in 0..198, value (c - 99) / 10 * sd
// per 128-weight group with one binary16 scale sd (u_dec.h).
//
// DTC form: TF[k][c] = x[k] * (c - 99), 199 entries per activation, built
// by build_tables.wgsl mode 0. Per group the kernel sums 128 gathers and
// applies the group multiplier gm = sd / 10 exactly once, mirroring
// u_dec.h's decode (the step folds into the group multiplier).
//
// Data flow per workgroup: one workgroup computes one output row. Its 128
// threads stage the group's 32 code words into workgroup memory, each
// thread gathers one table entry, and a tree reduction (stride 64..1)
// sums the group. Padding lanes of a short last group contribute exactly
// 0 (the pack stores the zero code there, and the guard below also keeps
// table reads in bounds). The summation order is fixed, so a given input
// produces bit-identical output on a given device.
//
// The JS model of this exact data flow is gemvUdecFullShaderSim in
// ../ref/upack_ref.mjs, validated by ../ref/test_gemv.mjs.

struct Params { rows: u32, cols: u32, ngr: u32, _pad: u32 };

@group(0) @binding(0) var<storage, read> codes: array<u32>;   // tensor chunk, u32 view of code bytes
@group(0) @binding(1) var<storage, read> scales: array<u32>;  // binary16 scales, two per u32
@group(0) @binding(2) var<storage, read> table: array<f32>;   // TF[k * 199 + c]
@group(0) @binding(3) var<storage, read_write> y: array<f32>;
@group(0) @binding(4) var<uniform> P: Params;

// binary16 -> binary32, a bit-level port of up_h2f (u_pack.h)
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

var<workgroup> gw: array<u32, 32>;   // one staged group of codes (128 bytes)
var<workgroup> red: array<f32, 128>;
var<workgroup> ggm: f32;

@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let r = wg.x;
  let k = lid.x;
  if (r >= P.rows) { return; }
  var acc = 0.0;
  for (var g = 0u; g < P.ngr; g++) {
    if (k < 32u) { gw[k] = codes[((r * P.ngr + g) * 32u) + k]; }
    if (k == 0u) {
      let sidx = r * P.ngr + g;
      let half = (scales[sidx >> 1u] >> (16u * (sidx & 1u))) & 0xffffu;
      ggm = h2f(half) / 10.0;
    }
    workgroupBarrier();
    let kg = g * 128u + k;
    var v = 0.0;
    if (kg < P.cols) {
      let c = (gw[k >> 2u] >> (8u * (k & 3u))) & 0xffu;
      v = table[kg * 199u + c];
    }
    red[k] = v;
    workgroupBarrier();
    for (var stride = 64u; stride > 0u; stride >>= 1u) {
      if (k < stride) { red[k] += red[k + stride]; }
      workgroupBarrier();
    }
    if (k == 0u) { acc += ggm * red[0]; }
    workgroupBarrier();
  }
  if (k == 0u) { y[r] = acc; }
}
