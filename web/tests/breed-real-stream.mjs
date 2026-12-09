#!/usr/bin/env node
/* breed-real-stream.mjs — streaming genuine recombinant breeder for
 * bench-scale real .nq2 packs (Phase 2, live integration).
 *
 * Applies the web recombinant recipe (see converter.js
 * RECOMBINANT_LABEL): per-weight mean of the two decoded parents,
 * requantized at the requested output format. It is not the native
 * NTSE breed operator and does not reproduce the native children.
 *
 * The two parents must share the same architecture and tensor table.
 * Processing is row-block by row-block over file slices: neither
 * parent is ever fully resident, and the child is written directly
 * at its final section offsets (header last, once the FNV-1a
 * generation chain over the produced codes and scales is complete).
 * After writing, the child is verified by a streaming birthmark
 * recompute over the finished file bytes.
 *
 * Usage:
 *   node web/tests/breed-real-stream.mjs <parentA.nq2> <parentB.nq2> <child.nq2> [UDEC8|UDEC12|UDEC16|U8|U6|U4]
 * Exit 0 and a final PASS line mean the child was written and its
 * birthmark recomputed to a match from its own bytes.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const C = require('../converter.js');

const [pathA, pathB, pathOut, fmtArg] = process.argv.slice(2);
if (!pathA || !pathB || !pathOut) { console.error('usage: breed-real-stream.mjs <A.nq2> <B.nq2> <child.nq2> [format]'); process.exit(2); }
const format = fmtArg || 'UDEC8';
const family = format.startsWith('UDEC') ? 'UDEC' : 'U';
const bits = parseInt(format.replace('UDEC', '').replace('U', ''), 10);
if (![4, 6, 8, 12, 16].includes(bits)) { console.error('unsupported format ' + format); process.exit(2); }

function parseHeader(fd, fileSize) {
  const head = Buffer.alloc(Math.min(fileSize, 1 << 20));
  fs.readSync(fd, head, 0, head.length, 0);
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (head[0] !== 0x4e || head[1] !== 0x51 || head[2] !== 0x32) throw new Error('bad magic');
  let p = 4 + 12 + 16;
  const n = dv.getUint32(p, true); p += 4 + 8 * n;
  const gen = dv.getBigUint64(p, true); p += 8;
  const flags = dv.getUint32(p, true); p += 4;
  const b = dv.getUint32(p, true); p += 4 + 20 + 8;
  const dec = new TextDecoder(), tensors = [];
  for (let i = 0; i < n; i++) {
    const L = dv.getUint16(p, true); p += 2;
    const name = dec.decode(head.subarray(p, p + L)); p += L;
    const rows = dv.getUint32(p, true), cols = dv.getUint32(p + 4, true), ngr = dv.getUint32(p + 8, true); p += 12;
    const coff = Number(dv.getBigUint64(p, true)), cbytes = Number(dv.getBigUint64(p + 8, true));
    const soff = Number(dv.getBigUint64(p + 16, true)), sbytes = Number(dv.getBigUint64(p + 24, true)); p += 32;
    tensors.push({ name, rows, cols, ngr, coff, cbytes, soff, sbytes });
  }
  return { family: flags === 32 ? 'UDEC' : 'U', bits: b, gen, tensors, headerEnd: p };
}

const fdA = fs.openSync(pathA, 'r'), fdB = fs.openSync(pathB, 'r');
const sizeA = fs.fstatSync(fdA).size, sizeB = fs.fstatSync(fdB).size;
const A = parseHeader(fdA, sizeA), B = parseHeader(fdB, sizeB);
console.log('parent A: ' + A.family + A.bits + ' gen ' + C.genHex(A.gen) + ', ' + A.tensors.length + ' tensors, ' + sizeA + ' bytes');
console.log('parent B: ' + B.family + B.bits + ' gen ' + C.genHex(B.gen) + ', ' + B.tensors.length + ' tensors, ' + sizeB + ' bytes');
if (A.tensors.length !== B.tensors.length) { console.error('tensor count mismatch'); process.exit(1); }
for (let i = 0; i < A.tensors.length; i++) {
  const a = A.tensors[i], b = B.tensors[i];
  if (a.name !== b.name || a.rows !== b.rows || a.cols !== b.cols) { console.error('tensor table mismatch at ' + i + ': ' + a.name + ' vs ' + b.name); process.exit(1); }
}

/* Output layout, identical to converter.js buildPack. */
const enc = new TextEncoder();
const names = A.tensors.map((t) => enc.encode(t.name));
let headerSize = 80 + 8 * A.tensors.length;
names.forEach((nm) => { headerSize += 46 + nm.length; });
const body = C.align256(headerSize);
const outTensors = A.tensors.map((t) => {
  const ngr = Math.ceil(t.cols / C.UP_G);
  const rowCodes = Math.ceil(ngr * C.UP_G * bits / 8);
  return { name: t.name, rows: t.rows, cols: t.cols, ngr, codesLen: rowCodes * t.rows, scalesLen: t.rows * ngr * 2 };
});
let cur = body;
outTensors.forEach((t) => { t.coff = C.align256(cur); t.soff = C.align256(t.coff + t.codesLen); cur = t.soff + t.scalesLen; });
const totalBytes = cur;
console.log('child: ' + format + ', ' + totalBytes + ' bytes planned');
console.log('recipe: ' + C.RECOMBINANT_LABEL);

const fdO = fs.openSync(pathOut, 'w');
fs.ftruncateSync(fdO, totalBytes);

/* Generation chain: table first, then per tensor codes then scales,
 * folded as the bytes are produced. */
let g = C.FNV0;
g = C.fnvUpdate(g, enc.encode(family === 'UDEC' ? 'NQ2D' : 'NQ2U'));
g = C.fnvU32(g, bits); g = C.fnvU32(g, A.tensors.length);
A.tensors.forEach((t) => { g = C.fnvUpdate(g, enc.encode(t.name)); g = C.fnvU32(g, t.rows); g = C.fnvU32(g, t.cols); });

function readExact(fd, buf, pos) { let got = 0; while (got < buf.length) { const n = fs.readSync(fd, buf, got, buf.length - got, pos + got); if (!n) throw new Error('short read'); got += n; } }
function decodeRows(fd, P, t, r0, r1, scalesAll) {
  const rowCodes = t.cbytes / t.rows, rowScales = (t.sbytes / 2) / t.rows;
  const w = new Float32Array((r1 - r0) * t.cols);
  const codesBuf = Buffer.alloc(rowCodes * (r1 - r0));
  readExact(fd, codesBuf, t.coff + r0 * rowCodes);
  for (let r = r0; r < r1; r++) {
    const slice = codesBuf.subarray((r - r0) * rowCodes, (r - r0 + 1) * rowCodes);
    const ss = scalesAll.subarray(r * rowScales, (r + 1) * rowScales);
    const row = P.family === 'UDEC' ? C.decodeRowUdec(slice, ss, t.cols, P.bits) : C.decodeRowUniform(slice, ss, t.cols, P.bits);
    w.set(row, (r - r0) * t.cols);
  }
  return w;
}
function scalesAllOf(fd, t) {
  const buf = Buffer.alloc(t.sbytes);
  readExact(fd, buf, t.soff);
  const out = new Uint16Array(t.sbytes / 2);
  for (let i = 0; i < out.length; i++) out[i] = buf[2 * i] | (buf[2 * i + 1] << 8);
  return out;
}

const BLOCK = 32;
const t0 = Date.now();
for (let ti = 0; ti < A.tensors.length; ti++) {
  const ta = A.tensors[ti], tb = B.tensors[ti], to = outTensors[ti];
  const sa = scalesAllOf(fdA, ta), sb = scalesAllOf(fdB, tb);
  let codePos = 0, scalePos = 0;
  const scalesOut = new Uint16Array(to.rows * to.ngr);
  for (let r0 = 0; r0 < ta.rows; r0 += BLOCK) {
    const r1 = Math.min(ta.rows, r0 + BLOCK);
    const wa = decodeRows(fdA, A, ta, r0, r1, sa);
    const wb = decodeRows(fdB, B, tb, r0, r1, sb);
    const mean = new Float32Array(wa.length);
    for (let k = 0; k < wa.length; k++) mean[k] = (wa[k] + wb[k]) / 2;
    const blockCodes = [];
    let blockCodesLen = 0;
    for (let r = r0; r < r1; r++) {
      const rowW = mean.subarray((r - r0) * ta.cols, (r - r0 + 1) * ta.cols);
      const q = family === 'UDEC' ? C.quantRowUdec(rowW, ta.cols, bits) : C.quantRowUniform(rowW, ta.cols, bits);
      blockCodes.push(q.codes); blockCodesLen += q.codes.length;
      scalesOut.set(q.scales, (scalePos / 2)); scalePos += q.scales.length * 2;
    }
    const joined = new Uint8Array(blockCodesLen);
    let at = 0; blockCodes.forEach((c) => { joined.set(c, at); at += c.length; });
    fs.writeSync(fdO, joined, 0, joined.length, to.coff + codePos); codePos += joined.length;
    g = C.fnvUpdate(g, joined);
  }
  const scalesBytes = C.scalesToBytes(scalesOut);
  fs.writeSync(fdO, scalesBytes, 0, scalesBytes.length, to.soff);
  g = C.fnvUpdate(g, scalesBytes);
  if (ti % 40 === 0 || ti === A.tensors.length - 1) console.log('  tensor ' + (ti + 1) + '/' + A.tensors.length + ' ' + ta.name + ' (' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
}

/* Header, written last (the native streaming writer's discipline). */
const hdr = Buffer.alloc(body);
const dv = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
hdr.set([0x4e, 0x51, 0x32, 0x00], 0);
let p = 4;
dv.setUint32(p, 3, true); p += 4;
dv.setUint32(p, C.UP_G, true); p += 4;
dv.setUint32(p, 1 << bits, true); p += 4;
let totalW = 0n, totalG = 0n;
outTensors.forEach((t) => { totalW += BigInt(t.rows) * BigInt(t.cols); totalG += BigInt(t.rows) * BigInt(t.ngr); });
dv.setBigUint64(p, totalW, true); p += 8;
dv.setBigUint64(p, totalG, true); p += 8;
dv.setUint32(p, outTensors.length, true); p += 4;
outTensors.forEach((t) => { dv.setBigUint64(p, BigInt(t.rows) * BigInt(t.ngr), true); p += 8; });
dv.setBigUint64(p, g, true); p += 8;
dv.setUint32(p, family === 'UDEC' ? 32 : 8, true); p += 4;
dv.setUint32(p, bits, true); p += 4;
if (family === 'UDEC') { dv.setUint32(p, C.udHmax(bits), true); dv.setUint32(p + 4, C.udHmax(bits), true); }
else { dv.setUint32(p, C.upQmax(bits), true); dv.setUint32(p + 4, 1 << (bits - 1), true); }
p += 8;
dv.setUint32(p, 1, true); p += 4;
dv.setUint32(p, 256, true); p += 4;
dv.setUint32(p, 0, true); p += 4;
dv.setBigUint64(p, BigInt(body), true); p += 8;
outTensors.forEach((t, i) => {
  dv.setUint16(p, names[i].length, true); p += 2;
  hdr.set(names[i], p); p += names[i].length;
  dv.setUint32(p, t.rows, true); dv.setUint32(p + 4, t.cols, true); dv.setUint32(p + 8, t.ngr, true); p += 12;
  dv.setBigUint64(p, BigInt(t.coff), true);
  dv.setBigUint64(p + 8, BigInt(t.codesLen), true);
  dv.setBigUint64(p + 16, BigInt(t.soff), true);
  dv.setBigUint64(p + 24, BigInt(t.scalesLen), true);
  p += 32;
});
fs.writeSync(fdO, hdr, 0, body, 0);
fs.closeSync(fdO);

/* Streaming birthmark recompute over the finished file. */
const fdV = fs.openSync(pathOut, 'r');
const V = parseHeader(fdV, totalBytes);
let gv = C.FNV0;
gv = C.fnvUpdate(gv, enc.encode(V.family === 'UDEC' ? 'NQ2D' : 'NQ2U'));
gv = C.fnvU32(gv, V.bits); gv = C.fnvU32(gv, V.tensors.length);
V.tensors.forEach((t) => { gv = C.fnvUpdate(gv, enc.encode(t.name)); gv = C.fnvU32(gv, t.rows); gv = C.fnvU32(gv, t.cols); });
const chunk = Buffer.alloc(1 << 20);
for (const t of V.tensors) {
  for (const [off, len] of [[t.coff, t.cbytes], [t.soff, t.sbytes]]) {
    let done = 0;
    while (done < len) { const want = Math.min(chunk.length, len - done); readExact(fdV, chunk.subarray(0, want), off + done); gv = C.fnvUpdate(gv, chunk.subarray(0, want)); done += want; }
  }
}
fs.closeSync(fdV); fs.closeSync(fdA); fs.closeSync(fdB);
const ok = gv === V.gen && V.gen === g;
console.log('child generation ' + C.genHex(g) + ' · birthmark recompute from written bytes: ' + (ok ? 'MATCH' : 'MISMATCH'));
console.log('elapsed ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
