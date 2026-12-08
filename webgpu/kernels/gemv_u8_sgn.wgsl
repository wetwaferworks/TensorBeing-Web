// gemv_u8_sgn.wgsl — SECONDARY lane: packed GEMV for uniform U8 packs,
// DTC sign-sum form (u_dtc_sgn.c lane 1).
//
// The uniform ladder (U4/U6/U8) is a secondary option behind the UDEC
// family (JD ruling, 2026-12-08); this kernel exists so existing U8 packs
// still run. A uniform code is offset binary, c = q + 128, q in -127..127
// (u_pack.h). Splitting c = 2j + s gives q = (2j - 128) + s, so with
// TB[k][j] = x[k] * (2j - 128) (128 entries per activation, built by
// build_tables.wgsl mode 1):
//   y[r] = sum_g sd_g * sum_k ( TB[k][c_k >> 1] + (c_k odd ? x[k] : 0) )
//
// Transplant note: the C lane reads the low-bit term from a QN table
// (nibble sums of x). That is a CPU device for turning 8 sequential adds
// into 2 lookups; on the GPU each thread owns exactly one weight, so the
// term is a single predicated add and QN is not built. The half-size TB
// table is kept: table size drives cache residency, which is the real
// DTC economy on this hardware.
//
// The JS model of this data flow is gemvU8SgnShaderSim in
// ../ref/upack_ref.mjs, validated by ../ref/test_gemv.mjs.

struct Params { rows: u32, cols: u32, ngr: u32, _pad: u32 };

@group(0) @binding(0) var<storage, read> codes: array<u32>;
@group(0) @binding(1) var<storage, read> scales: array<u32>;  // binary16, two per u32
@group(0) @binding(2) var<storage, read> table: array<f32>;   // TB[k * 128 + j]
@group(0) @binding(3) var<storage, read> xs: array<f32>;      // activation vector (low-bit term)
@group(0) @binding(4) var<storage, read_write> y: array<f32>;
@group(0) @binding(5) var<uniform> P: Params;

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

var<workgroup> gw: array<u32, 32>;
var<workgroup> red: array<f32, 128>;
var<workgroup> gsd: f32;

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
      gsd = h2f((scales[sidx >> 1u] >> (16u * (sidx & 1u))) & 0xffffu);
    }
    workgroupBarrier();
    let kg = g * 128u + k;
    var v = 0.0;
    if (kg < P.cols) {
      let c = (gw[k >> 2u] >> (8u * (k & 3u))) & 0xffu;
      v = table[kg * 128u + (c >> 1u)];
      if ((c & 1u) == 1u) { v += xs[kg]; }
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
