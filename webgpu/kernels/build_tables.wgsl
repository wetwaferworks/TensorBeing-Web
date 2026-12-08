// build_tables.wgsl — per-token DTC table construction.
//
// DTC never expands the weight matrix. Instead, once per activation vector
// x (i.e. once per GEMV), it materializes a small table of x-dependent
// products; the GEMV kernels then gather from it once per weight. Tables
// are functions of x only, are rebuilt for every projection, and are the
// only "expanded" data in the system.
//
// Modes (BP.mode):
//   0 full  : TF[k * E + e] = x[k] * (e - off)
//             Uniform U4/U6/U8/U12 (E = 2^b, off = 2^(b-1)) and UDEC8
//             (E = 199, off = 99). One gather per weight in the GEMV.
//   1 sgn   : TB[k * E + e] = x[k] * (2e - off), E = 2^(b-1)
//             Uniform sign-sum lane (u_dtc_sgn.c). Half the table of the
//             full lane; the GEMV adds x[k] when the code's low bit is set.
//   2 digit : TP[(k * NP + p) * 10 + d] = (x[k] * place_p) * d
//             UDEC Split DTC (u_dtc_dec.c). NP in {2, 3, 4} for
//             UDEC8 / UDEC12 / UDEC16; 10 * NP entries per activation
//             (20 / 30 / 40) instead of 199 / 1999 / 19999.
//
// Uniform layout (std140-style, offsets in bytes):
//   places: vec4<i32> @ 0   (digit places, unused lanes = 1)
//   cols @ 16, entries @ 20, np @ 24, off @ 28, mode @ 32, _pad @ 36..48
struct BParams {
  places: vec4<i32>,
  cols: u32,
  entries: u32,
  np: u32,
  off: i32,
  mode: u32,
  _pad: u32,
};

@group(0) @binding(0) var<storage, read> xs: array<f32>;
@group(0) @binding(1) var<storage, read_write> table: array<f32>;
@group(0) @binding(2) var<uniform> BP: BParams;

@compute @workgroup_size(256)
fn build(@builtin(global_invocation_id) gid: vec3<u32>) {
  let id = gid.x;
  if (BP.mode == 2u) {
    let per = BP.np * 10u;
    if (id >= BP.cols * per) { return; }
    let k = id / per;
    let rem = id % per;
    let p = rem / 10u;
    let d = rem % 10u;
    // (x * place) * d, in the C lane's rounding order
    table[id] = (xs[k] * f32(BP.places[p])) * f32(d);
    return;
  }
  if (id >= BP.cols * BP.entries) { return; }
  let k = id / BP.entries;
  let e = id % BP.entries;
  var lvl: i32;
  if (BP.mode == 1u) { lvl = 2 * i32(e) - BP.off; }
  else { lvl = i32(e) - BP.off; }
  table[id] = xs[k] * f32(lvl);
}
