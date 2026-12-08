// udec_split_gemv.wgsl — UDEC Split DTC GEMV: the step-up path
// (UDEC12 preferred output; UDEC16 supported; UDEC8's split form too).
//
// A UDEC count factors by decimal digit place: h = sum_p digit_p * place_p
// (h = 100*D + 10*T + U for UDEC12). Split DTC (u_dtc_dec.c) therefore
// needs only 10 * nplaces table entries per activation — 30 for UDEC12,
// 40 for UDEC16, 20 for UDEC8 — instead of the full table's 1999 / 19999 /
// 199. For UDEC16 the full table is not a fallback: at 19999 entries per
// activation it would be ~0.5 GB per activation vector at C = 6656.
//
// Tables TP[(k * NP + p) * 10 + d] = (x[k] * place_p) * d are built by
// build_tables.wgsl mode 2. Per weight this kernel extracts the code,
// recovers the digits arithmetically (the GPU has cheap integer div/mod;
// the C lane's per-code digit LUT is a CPU device and is not transplanted),
// gathers NP table entries, applies the sign, and the group multiplier
// gm = sd / step is applied once per group, exactly as in u_dec.h.
//
// codeMode: 0 = UDEC8 (byte codes), 1 = UDEC12 (12-bit LE stream),
//           2 = UDEC16 (uint16 LE stream).
// The JS model of this data flow is gemvUdecSplitShaderSim in
// ../ref/upack_ref.mjs, validated by ../ref/test_gemv.mjs.

struct Params {
  rows: u32, cols: u32, ngr: u32, group_words: u32,
  hmax: i32, step: f32, np: u32, code_mode: u32,
  places: vec4<i32>,
};

@group(0) @binding(0) var<storage, read> codes: array<u32>;
@group(0) @binding(1) var<storage, read> scales: array<u32>;  // binary16, two per u32
@group(0) @binding(2) var<storage, read> table: array<f32>;   // TP, stride NP * 10 per activation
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

var<workgroup> gw: array<u32, 65>;   // one staged group (up to 256 bytes) + guard word
var<workgroup> red: array<f32, 128>;
var<workgroup> ggm: f32;

fn get_code(k: u32) -> u32 {
  switch P.code_mode {
    case 0u: { return (gw[k >> 2u] >> (8u * (k & 3u))) & 0xffu; }
    case 1u: {
      let bit = 12u * k;
      let w = bit >> 5u;
      let sh = bit & 31u;
      var v = gw[w] >> sh;
      if (sh > 20u) { v |= gw[w + 1u] << (32u - sh); }
      return v & 4095u;
    }
    default: { return (gw[k >> 1u] >> (16u * (k & 1u))) & 0xffffu; }
  }
}

@compute @workgroup_size(128)
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let r = wg.x;
  let k = lid.x;
  if (r >= P.rows) { return; }
  let stride = P.np * 10u;
  var acc = 0.0;
  for (var g = 0u; g < P.ngr; g++) {
    if (k < P.group_words) { gw[k] = codes[((r * P.ngr + g) * P.group_words) + k]; }
    if (k == 64u) { gw[64] = 0u; }   // guard word for the 12-bit extractor
    if (k == 0u) {
      let sidx = r * P.ngr + g;
      let half = (scales[sidx >> 1u] >> (16u * (sidx & 1u))) & 0xffffu;
      ggm = h2f(half) / P.step;
    }
    workgroupBarrier();
    let kg = g * 128u + k;
    var v = 0.0;
    if (kg < P.cols) {
      let h = i32(get_code(k)) - P.hmax;
      let a = abs(h);
      var s = 0.0;
      for (var p = 0u; p < P.np; p++) {
        let d = u32((a / P.places[p]) % 10);
        s += table[(kg * P.np + p) * 10u + d];
      }
      v = select(s, -s, h < 0);
    }
    red[k] = v;
    workgroupBarrier();
    for (var st = 64u; st > 0u; st >>= 1u) {
      if (k < st) { red[k] += red[k + st]; }
      workgroupBarrier();
    }
    if (k == 0u) { acc += ggm * red[0]; }
    workgroupBarrier();
  }
  if (k == 0u) { y[r] = acc; }
}
