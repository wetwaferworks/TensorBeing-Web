/* Tensor Beings — Web Edition converter.js — the genuine .nq2 converter core, shared by
   the page (loaded before web/app.js) and the headless verification script
   (web/verify-converter.mjs, which loads this same file under Node).
   Dependency-free; no DOM, no window: pure functions only.
   The writer, quantizers and generation hash below are faithful JavaScript
   ports of the NTSE recipes in u_pack.h (uniform family, flags 8) and
   u_dec.h (UDEC family, flags 32): group-128 rows, binary16 scales,
   offset-binary codes, FNV-1a generation chain. What is demo in the page
   is the INPUT: synthetic tensors seeded from the picked file's name and
   size, until the real checkpoint readers land (see CONVERTER-DESIGN.md). */
'use strict';

/* ================= Pack converter (demo flow, genuine .nq2 code) =================
   The writer, quantizers and generation hash below are faithful JavaScript
   ports of the NTSE recipes in u_pack.h (uniform family, flags 8) and
   u_dec.h (UDEC family, flags 32): group-128 rows, binary16 scales,
   offset-binary codes, FNV-1a generation chain. What is demo here is the
   INPUT: synthetic tensors seeded from the picked file's name and size,
   until the real checkpoint readers land (see CONVERTER-DESIGN.md). */

var FNV0 = 1469598103934665603n, FNV_PRIME = 1099511628211n, MASK64 = (1n << 64n) - 1n;
function fnvUpdate(h, bytes){
  for (var i = 0; i < bytes.length; i++) { h ^= BigInt(bytes[i]); h = (h * FNV_PRIME) & MASK64; }
  return h;
}
function u32leBytes(v){ return new Uint8Array([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]); }
function fnvU32(h, v){ return fnvUpdate(h, u32leBytes(v)); }
function strSeedHash(s){
  var h = FNV0;
  return fnvUpdate(h, new TextEncoder().encode(s));
}
function mulberry32(seed){
  var a = seed >>> 0;
  return function(){
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/* binary16 <-> fp32, matching up_f2h / up_h2f (round to nearest even) */
var _f32view = new DataView(new ArrayBuffer(4));
function f2h(f){
  _f32view.setFloat32(0, f);
  var x = _f32view.getUint32(0);
  var s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 127 + 15, m = x & 0x7fffff;
  if (((x >>> 23) & 255) === 255) return s | 0x7c00 | (m ? 0x200 : 0);
  if (e <= 0) {
    if (e < -10) return s;
    m |= 0x800000;
    var sh = 14 - e, hm = m >>> sh, rem = m & ((1 << sh) - 1), half = 1 << (sh - 1);
    if (rem > half || (rem === half && (hm & 1))) hm++;
    return s | hm;
  }
  if (e >= 31) return s | 0x7bff;
  var hm2 = m >>> 13, rem2 = m & 0x1fff, h = s | (e << 10) | hm2;
  if (rem2 > 0x1000 || (rem2 === 0x1000 && (hm2 & 1))) h++;
  return h;
}
function h2f(h){
  var e = (h >>> 10) & 31, m = h & 1023, v;
  if (e === 0) v = m * Math.pow(2, -24);
  else if (e === 31) v = m ? NaN : Infinity;
  else v = (m | 1024) * Math.pow(2, e - 25);
  return (h & 0x8000) ? -v : v;
}
function rintEven(x){
  var f = Math.floor(x), d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return (Math.abs(f % 2) === 1) ? f + 1 : f;
}
/* Bit-stream writer with the u_pack.h layout: code k at bits width*k, little-endian. */
function packCodes(codes, width){
  if (width === 8) return Uint8Array.from(codes);
  if (width === 16) {
    var out16 = new Uint8Array(codes.length * 2);
    for (var i = 0; i < codes.length; i++) { out16[2*i] = codes[i] & 255; out16[2*i+1] = (codes[i] >>> 8) & 255; }
    return out16;
  }
  var out = new Uint8Array(Math.ceil(codes.length * width / 8));
  for (var k = 0; k < codes.length; k++) {
    var bit = width * k, by = bit >> 3, sh = bit & 7, c = codes[k];
    out[by] |= (c << sh) & 255;
    if (sh + width > 8) out[by+1] |= (c >>> (8 - sh)) & 255;
    if (sh + width > 16) out[by+2] |= (c >>> (16 - sh)) & 255;
  }
  return out;
}
function unpackCode(packed, width, k){
  if (width === 8) return packed[k];
  if (width === 16) return packed[2*k] | (packed[2*k+1] << 8);
  var bit = width * k, by = bit >> 3, sh = bit & 7;
  var v = packed[by] >>> sh;
  if (sh + width > 8) v |= packed[by+1] << (8 - sh);
  if (sh + width > 16) v |= packed[by+2] << (16 - sh);
  return v & ((1 << width) - 1);
}
var UP_G = 128;
function upQmax(bits){ return (1 << (bits - 1)) - 1; }
/* One row, uniform family. Returns {codes: Uint8Array (packed), scales: Uint16Array}. */
function quantRowUniform(w, cols, bits){
  var ngr = Math.ceil(cols / UP_G), qmax = upQmax(bits), off = 1 << (bits - 1);
  var codes = new Uint32Array(ngr * UP_G), scales = new Uint16Array(ngr);
  for (var gi = 0; gi < ngr; gi++) {
    var base = gi * UP_G, n = Math.min(UP_G, cols - base), m = 0;
    for (var k = 0; k < n; k++) { var a = Math.abs(w[base + k]); if (a > m) m = a; }
    var s = m > 0 ? m / qmax : 1.0, hh = f2h(s), sd = h2f(hh), zs = !(sd > 0);
    scales[gi] = zs ? 0 : hh;
    for (var k2 = 0; k2 < UP_G; k2++) {
      var qi = 0;
      if (k2 < n && !zs) {
        var q = rintEven(w[base + k2] / sd);
        if (q > qmax) q = qmax; if (q < -qmax) q = -qmax;
        qi = q;
      }
      codes[gi * UP_G + k2] = qi + off;
    }
  }
  return { codes: packCodes(codes, bits), scales: scales };
}
function decodeRowUniform(packed, scales, cols, bits){
  var ngr = Math.ceil(cols / UP_G), off = 1 << (bits - 1), w = new Float32Array(cols);
  for (var gi = 0; gi < ngr; gi++) {
    var sd = h2f(scales[gi]), base = gi * UP_G, n = Math.min(UP_G, cols - base);
    for (var k = 0; k < n; k++) w[base + k] = (unpackCode(packed, bits, gi * UP_G + k) - off) * sd;
  }
  return w;
}
function udHmax(bits){ return bits === 8 ? 99 : bits === 12 ? 999 : 9999; }
function udStep(bits){ return bits === 8 ? 10 : 100; }
function udVmax(bits){ return bits === 8 ? 9.9 : bits === 12 ? 9.99 : 99.99; }
/* One row, UDEC family. Same group/scale discipline; codes are decimal counts. */
function quantRowUdec(w, cols, bits){
  var ngr = Math.ceil(cols / UP_G), hmax = udHmax(bits), step = udStep(bits), vmax = udVmax(bits);
  var codes = new Uint32Array(ngr * UP_G), scales = new Uint16Array(ngr);
  for (var gi = 0; gi < ngr; gi++) {
    var base = gi * UP_G, n = Math.min(UP_G, cols - base), m = 0;
    for (var k = 0; k < n; k++) { var a = Math.abs(w[base + k]); if (a > m) m = a; }
    var sd = h2f(f2h(m / vmax)), zs = !(sd > 0);
    scales[gi] = zs ? 0 : f2h(m / vmax);
    for (var k2 = 0; k2 < UP_G; k2++) {
      var cnt = 0;
      if (k2 < n && !zs) {
        cnt = rintEven((w[base + k2] / sd) * step);
        if (cnt > hmax) cnt = hmax; if (cnt < -hmax) cnt = -hmax;
      }
      codes[gi * UP_G + k2] = cnt + hmax;
    }
  }
  return { codes: packCodes(codes, bits), scales: scales };
}
function decodeRowUdec(packed, scales, cols, bits){
  var ngr = Math.ceil(cols / UP_G), hmax = udHmax(bits), step = udStep(bits), w = new Float32Array(cols);
  for (var gi = 0; gi < ngr; gi++) {
    var sd = h2f(scales[gi]), base = gi * UP_G, n = Math.min(UP_G, cols - base);
    for (var k = 0; k < n; k++) w[base + k] = (unpackCode(packed, bits, gi * UP_G + k) - hmax) / step * sd;
  }
  return w;
}
function scalesToBytes(scales){
  var out = new Uint8Array(scales.length * 2);
  for (var i = 0; i < scales.length; i++) { out[2*i] = scales[i] & 255; out[2*i+1] = (scales[i] >>> 8) & 255; }
  return out;
}
function align256(x){ return Math.ceil(x / 256) * 256; }
/* Build a complete .nq2 v3 pack. tensors: [{name, rows, cols, codes, scalesBytes, ngr}].
   Returns {bytes, gen (BigInt), tensorBytes}. */
function buildPack(tensors, family, bits){
  var n = tensors.length, enc = new TextEncoder();
  var names = tensors.map(function(t){ return enc.encode(t.name); });
  var totalW = 0n, totalG = 0n;
  tensors.forEach(function(t){ totalW += BigInt(t.rows) * BigInt(t.cols); totalG += BigInt(t.rows) * BigInt(t.ngr); });
  /* generation: FNV-1a over tag, bits, count, table, then codes and scales */
  var g = FNV0;
  g = fnvUpdate(g, enc.encode(family === 'UDEC' ? 'NQ2D' : 'NQ2U'));
  g = fnvU32(g, bits); g = fnvU32(g, n);
  tensors.forEach(function(t, i){
    g = fnvUpdate(g, names[i]); g = fnvU32(g, t.rows); g = fnvU32(g, t.cols);
  });
  tensors.forEach(function(t){
    g = fnvUpdate(g, t.codes); g = fnvUpdate(g, t.scalesBytes);
  });
  var headerSize = 80 + 8 * n;
  names.forEach(function(nm){ headerSize += 46 + nm.length; });
  var body = align256(headerSize);
  var offs = [], cur = body;
  tensors.forEach(function(t){
    var coff = align256(cur), soff = align256(coff + t.codes.length);
    offs.push({coff: coff, soff: soff});
    cur = soff + t.scalesBytes.length;
  });
  var bytes = new Uint8Array(cur);
  var dv = new DataView(bytes.buffer);
  bytes.set([0x4E, 0x51, 0x32, 0x00], 0); /* "NQ2\0" */
  var p = 4;
  dv.setUint32(p, 3, true); p += 4;            /* version */
  dv.setUint32(p, UP_G, true); p += 4;         /* block 128 */
  dv.setUint32(p, 1 << bits, true); p += 4;    /* entries */
  dv.setBigUint64(p, totalW, true); p += 8;
  dv.setBigUint64(p, totalG, true); p += 8;
  dv.setUint32(p, n, true); p += 4;
  tensors.forEach(function(t){ dv.setBigUint64(p, BigInt(t.rows) * BigInt(t.ngr), true); p += 8; });
  dv.setBigUint64(p, g, true); p += 8;         /* generation */
  dv.setUint32(p, family === 'UDEC' ? 32 : 8, true); p += 4;  /* flags */
  dv.setUint32(p, bits, true); p += 4;
  if (family === 'UDEC') { dv.setUint32(p, udHmax(bits), true); dv.setUint32(p + 4, udHmax(bits), true); }
  else { dv.setUint32(p, upQmax(bits), true); dv.setUint32(p + 4, 1 << (bits - 1), true); }
  p += 8;
  dv.setUint32(p, 1, true); p += 4;            /* scale format: binary16 */
  dv.setUint32(p, 256, true); p += 4;          /* alignment */
  dv.setUint32(p, 0, true); p += 4;            /* reserved */
  dv.setBigUint64(p, BigInt(body), true); p += 8;
  tensors.forEach(function(t, i){
    dv.setUint16(p, names[i].length, true); p += 2;
    bytes.set(names[i], p); p += names[i].length;
    dv.setUint32(p, t.rows, true); dv.setUint32(p + 4, t.cols, true); dv.setUint32(p + 8, t.ngr, true); p += 12;
    dv.setBigUint64(p, BigInt(offs[i].coff), true);
    dv.setBigUint64(p + 8, BigInt(t.codes.length), true);
    dv.setBigUint64(p + 16, BigInt(offs[i].soff), true);
    dv.setBigUint64(p + 24, BigInt(t.scalesBytes.length), true);
    p += 32;
  });
  var tensorBytes = 0;
  tensors.forEach(function(t, i){
    bytes.set(t.codes, offs[i].coff);
    bytes.set(t.scalesBytes, offs[i].soff);
    tensorBytes += t.codes.length + t.scalesBytes.length;
  });
  return { bytes: bytes, gen: g, tensorBytes: tensorBytes };
}
/* Birthmark check: re-read a built pack's own bytes, recompute its generation
   from the parsed table and payload slices, compare with the stored header. */
function recomputeGeneration(bytes){
  var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 0x4E || bytes[1] !== 0x51 || bytes[2] !== 0x32) return null;
  var p = 4 + 12 + 16;
  var n = dv.getUint32(p, true); p += 4 + 8 * n;
  var storedGen = dv.getBigUint64(p, true); p += 8;
  var flags = dv.getUint32(p, true); p += 4;
  var bits = dv.getUint32(p, true); p += 4 + 20 + 8; /* bits slot + remaining five slots + body offset */
  var dec = new TextDecoder();
  var table = [];
  for (var i = 0; i < n; i++) {
    var L = dv.getUint16(p, true); p += 2;
    var name = dec.decode(bytes.subarray(p, p + L)); p += L;
    var rows = dv.getUint32(p, true), cols = dv.getUint32(p + 4, true), ngr = dv.getUint32(p + 8, true); p += 12;
    var coff = Number(dv.getBigUint64(p, true)), cbytes = Number(dv.getBigUint64(p + 8, true));
    var soff = Number(dv.getBigUint64(p + 16, true)), sbytes = Number(dv.getBigUint64(p + 24, true)); p += 32;
    table.push({name: name, rows: rows, cols: cols, ngr: ngr, coff: coff, cbytes: cbytes, soff: soff, sbytes: sbytes});
  }
  var enc = new TextEncoder(), g = FNV0;
  g = fnvUpdate(g, enc.encode(flags === 32 ? 'NQ2D' : 'NQ2U'));
  g = fnvU32(g, bits); g = fnvU32(g, n);
  table.forEach(function(t){ g = fnvUpdate(g, enc.encode(t.name)); g = fnvU32(g, t.rows); g = fnvU32(g, t.cols); });
  table.forEach(function(t){
    g = fnvUpdate(g, bytes.subarray(t.coff, t.coff + t.cbytes));
    g = fnvUpdate(g, bytes.subarray(t.soff, t.soff + t.sbytes));
  });
  return { recomputed: g, stored: storedGen, ok: g === storedGen, tensors: table.length };
}
function genHex(g){ return g.toString(16).padStart(16, '0'); }

/* ---- synthetic demo model: small tensors with the real architecture shape ---- */
function syntheticTensors(seedBig){
  var rand = mulberry32(Number(seedBig & 0xffffffffn));
  function gauss(){ return (rand() + rand() + rand() + rand() - 2) * 0.9; }
  function make(rows, cols, scale){
    var w = new Float32Array(rows * cols);
    for (var i = 0; i < w.length; i++) w[i] = gauss() * scale;
    return { rows: rows, cols: cols, w: w };
  }
  return [
    { name: 'demo.embed',        t: make(48, 128, 0.35) },
    { name: 'demo.layer0.attn_q', t: make(128, 128, 0.22) },
    { name: 'demo.layer0.mlp_up', t: make(128, 128, 0.22) },
    { name: 'demo.layer0.norm',   t: make(1, 128, 0.05) }
  ];
}
function quantizeModel(model, format){
  var family = format.indexOf('UDEC') === 0 ? 'UDEC' : 'U';
  var bits = parseInt(format.replace('UDEC', '').replace('U', ''), 10);
  var tensors = model.map(function(entry){
    var rows = [];
    for (var r = 0; r < entry.t.rows; r++) {
      var rowW = entry.t.w.subarray(r * entry.t.cols, (r + 1) * entry.t.cols);
      rows.push(family === 'UDEC' ? quantRowUdec(rowW, entry.t.cols, bits) : quantRowUniform(rowW, entry.t.cols, bits));
    }
    var codesLen = rows.reduce(function(s, x){ return s + x.codes.length; }, 0);
    var codes = new Uint8Array(codesLen), scales = new Uint16Array(entry.t.rows * rows[0].scales.length);
    var co = 0, so = 0;
    rows.forEach(function(x){ codes.set(x.codes, co); co += x.codes.length; scales.set(x.scales, so); so += x.scales.length; });
    return { name: entry.name, rows: entry.t.rows, cols: entry.t.cols,
             ngr: Math.ceil(entry.t.cols / UP_G), codes: codes, scalesBytes: scalesToBytes(scales),
             scales: scales };
  });
  var built = buildPack(tensors, family, bits);
  return { family: family, bits: bits, format: format, bytes: built.bytes, gen: built.gen,
           tensorBytes: built.tensorBytes, tensors: tensors };
}
function decodePack(pack){
  return pack.tensors.map(function(t){
    var w = new Float32Array(t.rows * t.cols);
    var rowCodesLen = t.codes.length / t.rows, rowScalesLen = t.scales.length / t.rows;
    for (var r = 0; r < t.rows; r++) {
      var codesSlice = t.codes.subarray(r * rowCodesLen, (r + 1) * rowCodesLen);
      var scalesSlice = t.scales.subarray(r * rowScalesLen, (r + 1) * rowScalesLen);
      var row = pack.family === 'UDEC'
        ? decodeRowUdec(codesSlice, scalesSlice, t.cols, pack.bits)
        : decodeRowUniform(codesSlice, scalesSlice, t.cols, pack.bits);
      w.set(row, r * t.cols);
    }
    return { name: t.name, rows: t.rows, cols: t.cols, w: w };
  });
}

/* ================= Real .nq2 reader + genuine recombinant (Phase 2) =================
   The reader below parses a REAL .nq2 pack (header, tensor table,
   per-tensor code/scale sections) written by any conforming writer
   (the NTSE native converters, this file's writer, or the streaming
   breeder in web/tests/breed-real-stream.mjs). Decoding goes through
   the same genuine recipes above (decodeRowUniform / decodeRowUdec).

   RECOMBINANT_LABEL is the exact honesty label for the breed below,
   used in code, in the page converter panel copy, and in reports:
   the web recombinant recipe: per-weight mean of the two decoded
   parents, requantized; validated by birthmark and first-token
   battery. It is not the native NTSE breed operator and does not
   reproduce the native children. */
var RECOMBINANT_LABEL = 'web recombinant recipe: per-weight mean of the two decoded parents, requantized; validated by birthmark and first-token battery. It is not the native NTSE breed operator and does not reproduce the native children.';

function parsePack(bytes){
  if (!bytes || bytes.length < 80) return { ok: false, error: 'pack too small for an .nq2 v3 header' };
  var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 0x4E || bytes[1] !== 0x51 || bytes[2] !== 0x32 || bytes[3] !== 0) return { ok: false, error: 'not an .nq2 pack (bad magic)' };
  var version = dv.getUint32(4, true), block = dv.getUint32(8, true);
  if (version !== 3) return { ok: false, error: 'unsupported .nq2 version ' + version };
  var p = 4 + 12 + 16;
  var n = dv.getUint32(p, true); p += 4 + 8 * n;
  var storedGen = dv.getBigUint64(p, true); p += 8;
  var flags = dv.getUint32(p, true); p += 4;
  var bits = dv.getUint32(p, true); p += 4 + 20 + 8;
  var family = flags === 32 ? 'UDEC' : flags === 8 ? 'U' : null;
  if (!family) return { ok: false, error: 'unknown pack family flags ' + flags };
  var dec = new TextDecoder(), table = [];
  for (var i = 0; i < n; i++) {
    var L = dv.getUint16(p, true); p += 2;
    var name = dec.decode(bytes.subarray(p, p + L)); p += L;
    var rows = dv.getUint32(p, true), cols = dv.getUint32(p + 4, true), ngr = dv.getUint32(p + 8, true); p += 12;
    var coff = Number(dv.getBigUint64(p, true)), cbytes = Number(dv.getBigUint64(p + 8, true));
    var soff = Number(dv.getBigUint64(p + 16, true)), sbytes = Number(dv.getBigUint64(p + 24, true)); p += 32;
    if (coff + cbytes > bytes.length || soff + sbytes > bytes.length) return { ok: false, error: 'tensor ' + name + ' extends past end of pack' };
    table.push({ name: name, rows: rows, cols: cols, ngr: ngr, coff: coff, cbytes: cbytes, soff: soff, sbytes: sbytes });
  }
  return { ok: true, family: family, bits: bits, flags: flags, block: block,
           generation: storedGen, genHex: genHex(storedGen), tensors: table, bytes: bytes.length };
}
function scalesOf(bytes, t){
  var out = new Uint16Array(t.sbytes / 2);
  for (var i = 0; i < out.length; i++) out[i] = bytes[t.soff + 2 * i] | (bytes[t.soff + 2 * i + 1] << 8);
  return out;
}
/* Decode rows [r0, r1) of one tensor from a parsed real pack. */
function decodeTensorRows(bytes, parsed, t, r0, r1){
  var rowCodes = t.cbytes / t.rows, rowScales = (t.sbytes / 2) / t.rows;
  var scales = scalesOf(bytes, t);
  var w = new Float32Array((r1 - r0) * t.cols);
  for (var r = r0; r < r1; r++) {
    var codesSlice = bytes.subarray(t.coff + r * rowCodes, t.coff + (r + 1) * rowCodes);
    var scalesSlice = scales.subarray(r * rowScales, (r + 1) * rowScales);
    var row = parsed.family === 'UDEC'
      ? decodeRowUdec(codesSlice, scalesSlice, t.cols, parsed.bits)
      : decodeRowUniform(codesSlice, scalesSlice, t.cols, parsed.bits);
    w.set(row, (r - r0) * t.cols);
  }
  return w;
}
function decodeTensorFromPack(bytes, parsed, idx){
  var t = parsed.tensors[idx];
  return { name: t.name, rows: t.rows, cols: t.cols, w: decodeTensorRows(bytes, parsed, t, 0, t.rows) };
}
/* Genuine recombinant over two real same-architecture packs.
 * Decodes tensor by tensor (never both models fully decoded at once),
 * recombines per weight by the mean, requantizes at outFormat, and
 * writes a genuine child .nq2 whose generation is recomputed from its
 * written bytes before it is returned (the birthmark check). See
 * RECOMBINANT_LABEL for the exact recipe label. For bench-scale packs
 * (gigabyte class) use the streaming breeder in
 * web/tests/breed-real-stream.mjs, which applies the same recipe and
 * the same primitives row-block by row-block to a file on disk. */
function breedRealPacks(bytesA, bytesB, outFormat){
  var pa = parsePack(bytesA), pb = parsePack(bytesB);
  if (!pa.ok) return { ok: false, error: 'parent A: ' + pa.error };
  if (!pb.ok) return { ok: false, error: 'parent B: ' + pb.error };
  if (pa.tensors.length !== pb.tensors.length) return { ok: false, error: 'parents have different tensor counts (' + pa.tensors.length + ' vs ' + pb.tensors.length + '); breeding requires the same architecture and tensor table' };
  for (var i = 0; i < pa.tensors.length; i++) {
    var ta = pa.tensors[i], tb = pb.tensors[i];
    if (ta.name !== tb.name || ta.rows !== tb.rows || ta.cols !== tb.cols)
      return { ok: false, error: 'tensor table mismatch at index ' + i + ' (' + ta.name + ' ' + ta.rows + 'x' + ta.cols + ' vs ' + tb.name + ' ' + tb.rows + 'x' + tb.cols + ')' };
  }
  var childModel = [];
  for (var j = 0; j < pa.tensors.length; j++) {
    var da = decodeTensorFromPack(bytesA, pa, j), db = decodeTensorFromPack(bytesB, pb, j);
    var w = new Float32Array(da.w.length);
    for (var k = 0; k < w.length; k++) w[k] = (da.w[k] + db.w[k]) / 2;
    childModel.push({ name: da.name, t: { rows: da.rows, cols: da.cols, w: w } });
  }
  var child = quantizeModel(childModel, outFormat);
  var check = recomputeGeneration(child.bytes);
  if (!check || !check.ok) return { ok: false, error: 'child birthmark check failed: generation recomputed from the written bytes does not equal the header' };
  return { ok: true, bytes: child.bytes, gen: child.gen, genHex: genHex(child.gen),
           family: child.family, bits: child.bits, format: outFormat, tensorBytes: child.tensorBytes,
           tensors: child.tensors, birthmark: 'MATCH', recipe: RECOMBINANT_LABEL,
           parents: [{ genHex: pa.genHex, format: (pa.family === 'UDEC' ? 'UDEC' : 'U') + pa.bits },
                     { genHex: pb.genHex, format: (pb.family === 'UDEC' ? 'UDEC' : 'U') + pb.bits }] };
}

/* Node export, for web/verify-converter.mjs. In the browser this file is a
   classic script and this guard is inert (no `module` exists there); the
   declarations above are the globals app.js uses. */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    FNV0: FNV0, fnvUpdate: fnvUpdate, fnvU32: fnvU32, strSeedHash: strSeedHash,
    mulberry32: mulberry32, f2h: f2h, h2f: h2f, rintEven: rintEven,
    packCodes: packCodes, unpackCode: unpackCode, UP_G: UP_G, upQmax: upQmax,
    quantRowUniform: quantRowUniform, decodeRowUniform: decodeRowUniform,
    udHmax: udHmax, udStep: udStep, udVmax: udVmax,
    quantRowUdec: quantRowUdec, decodeRowUdec: decodeRowUdec,
    scalesToBytes: scalesToBytes, align256: align256, buildPack: buildPack,
    recomputeGeneration: recomputeGeneration, genHex: genHex,
    syntheticTensors: syntheticTensors, quantizeModel: quantizeModel,
    decodePack: decodePack,
    RECOMBINANT_LABEL: RECOMBINANT_LABEL, parsePack: parsePack, scalesOf: scalesOf,
    decodeTensorRows: decodeTensorRows, decodeTensorFromPack: decodeTensorFromPack,
    breedRealPacks: breedRealPacks
  };
}
