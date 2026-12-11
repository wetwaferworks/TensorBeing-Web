/* Tensor Beings artstudio.js , the Art Studio's web surface (Phase 2,
 * Crew D). The web wears the native shape: this module mirrors the
 * engine's art module (engine-wasm/src/pchie/art.c) op for op, so a
 * canvas built here from an ordered op list replays to the same pixels
 * and the same SHA-256 content hash as the native canvas.
 *
 * HONESTY, up front: the painting surface in this module is a VISITOR
 * demonstration surface. Works a visitor paints here are saved with
 * origin "visitor" and badged visitor-authored everywhere they show.
 * The seeded procedural easel painter in app.js is a separate class of
 * artwork (origin "procedural") and is untouched by this module.
 * Nothing here presents procedural or visitor art as model-authored.
 * Works built through the wasm engine's own ops carry origin
 * "engine-op" and are handled through web/engine.js, not stored here.
 *
 * Inspection is SYMBOLIC: dimensions, palette, per-row color runs and
 * the named shapes the ops imply. No surface here claims visual
 * perception.
 *
 * Storage: localStorage key "tensorbeing-artstudio-v1" (versioned,
 * studio data only; no existing key is touched). Under Node the module
 * exports its pure logic for the smoke battery and touches no DOM. */
'use strict';

/* ---- SHA-256 (sync, FIPS 180-4), the repo's content-hash function ---- */
var SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];
function sha256Hex(text) {
  var bytes = new TextEncoder().encode(text);
  var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var bitLen = bytes.length * 8;
  var padded = new Uint8Array((((bytes.length + 9 + 63) >> 6) << 6));
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;
  var dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 4, bitLen >>> 0);
  dv.setUint32(padded.length - 8, Math.floor(bitLen / 4294967296));
  var w = new Uint32Array(64);
  function rr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }
  for (var off = 0; off < padded.length; off += 64) {
    for (var i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (i = 16; i < 64; i++) {
      var s0 = (rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      var s1 = (rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (i = 0; i < 64; i++) {
      var S1 = (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) >>> 0;
      var ch = ((e & f) ^ (~e & g)) >>> 0;
      var t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      var S0 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) >>> 0;
      var maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      var t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map(function (x) { return x.toString(16).padStart(8, '0'); }).join('');
}

/* ---- shared constants, mirroring art.h ---- */
var MAX_DIM = 64, DEFAULT_DIM = 32, MAX_OPS = 1024, MAX_RECORDS = 16;
var DEFAULT_PALETTE = [0x000000, 0xFFFFFF, 0xE23B3B, 0xF28C28, 0xF2D13B, 0x3BA55D, 0x3B82F2, 0x8B5CF6,
  0xEC4899, 0x8B5A2B, 0x6B7280, 0x22D3EE, 0xA3E635, 0xFDE68A, 0x1F2937, 0xF5F0E6];
var OP = { SELECT: 0, PIXEL: 1, LINE: 2, RECT: 3, CIRCLE: 4, FILL: 5, ERASE: 6 };
var OP_NAMES = ['select', 'pixel', 'line', 'rect', 'circle', 'fill', 'erase'];
var ORIGINS = ['procedural', 'visitor', 'engine-op'];
/* Event codes (art.h), ratified Dec 10, 2026 in bolt-pch-ie's event
 * ledger (include/pchie_c/event_ledger.h). The JS surface seals nothing;
 * the table documents which native event each studio act corresponds to. */
var ART_EVENT_CODES = { create: 48, op: 49, undo: 50, redo: 51, save: 52, display: 53, remove: 54, archive: 55 };

/* The slot registry as DATA (mirrors SLOT_TABLE in art.c; JD's gallery
 * ruling, 2026-12-08): 15 placement records owned by resident state,
 * each {id (stable), room, kind, x, y on the room percentage grid}.
 * Studio slots include two display easels, furniture the gallery can
 * target, distinct from the working easel where painting happens.
 * Adjust counts here and in art.c together; no logic hard-codes them. */
var SLOT_TABLE = [
  { id: 'living-room-1', room: 'living-room', kind: 'wall', x: 18, y: 22 },
  { id: 'living-room-2', room: 'living-room', kind: 'wall', x: 46, y: 18 },
  { id: 'living-room-3', room: 'living-room', kind: 'wall', x: 74, y: 22 },
  { id: 'bedroom-1', room: 'bedroom', kind: 'wall', x: 24, y: 20 },
  { id: 'bedroom-2', room: 'bedroom', kind: 'wall', x: 62, y: 20 },
  { id: 'study-1', room: 'study', kind: 'wall', x: 28, y: 20 },
  { id: 'study-2', room: 'study', kind: 'wall', x: 66, y: 20 },
  { id: 'studio-1', room: 'studio', kind: 'wall', x: 16, y: 20 },
  { id: 'studio-2', room: 'studio', kind: 'wall', x: 40, y: 20 },
  { id: 'studio-easel-1', room: 'studio', kind: 'display-easel', x: 62, y: 46 },
  { id: 'studio-easel-2', room: 'studio', kind: 'display-easel', x: 84, y: 46 },
  { id: 'kitchen-1', room: 'kitchen', kind: 'wall', x: 30, y: 20 },
  { id: 'kitchen-2', room: 'kitchen', kind: 'wall', x: 64, y: 20 },
  { id: 'meditation-1', room: 'meditation', kind: 'wall', x: 30, y: 20 },
  { id: 'meditation-2', room: 'meditation', kind: 'wall', x: 64, y: 20 }
];

/* ---- the canvas: pixels are a pure function of the ordered ops ---- */
function applyOp(px, w, h, op) {
  function plot(x, y, c) { if (x >= 0 && x < w && y >= 0 && y < h) px[y * w + x] = c; }
  if (op.kind === OP.PIXEL) plot(op.x0, op.y0, op.color);
  else if (op.kind === OP.ERASE) plot(op.x0, op.y0, 0);
  else if (op.kind === OP.LINE) { /* Bresenham, the C module's own form */
    var x0 = op.x0, y0 = op.y0, x1 = op.x1, y1 = op.y1;
    var dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    var dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    var err = dx + dy;
    for (;;) {
      plot(x0, y0, op.color);
      if (x0 === x1 && y0 === y1) break;
      var e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  } else if (op.kind === OP.RECT) {
    var xa = Math.min(op.x0, op.x1), xb = Math.max(op.x0, op.x1);
    var ya = Math.min(op.y0, op.y1), yb = Math.max(op.y0, op.y1);
    for (var y = ya; y <= yb; y++) for (var x = xa; x <= xb; x++)
      if (op.filled || x === xa || x === xb || y === ya || y === yb) plot(x, y, op.color);
  } else if (op.kind === OP.CIRCLE) {
    if (op.filled) {
      for (var fy = -op.r; fy <= op.r; fy++) for (var fx = -op.r; fx <= op.r; fx++)
        if (fx * fx + fy * fy <= op.r * op.r) plot(op.x0 + fx, op.y0 + fy, op.color);
    } else { /* midpoint circle, 8-way symmetric, as in art.c */
      var cx = op.r, cy = 0, e = 1 - op.r;
      while (cx >= cy) {
        plot(op.x0 + cx, op.y0 + cy, op.color); plot(op.x0 - cx, op.y0 + cy, op.color);
        plot(op.x0 + cx, op.y0 - cy, op.color); plot(op.x0 - cx, op.y0 - cy, op.color);
        plot(op.x0 + cy, op.y0 + cx, op.color); plot(op.x0 - cy, op.y0 + cx, op.color);
        plot(op.x0 + cy, op.y0 - cx, op.color); plot(op.x0 - cy, op.y0 - cx, op.color);
        cy++;
        if (e < 0) e += 2 * cy + 1; else { cx--; e += 2 * (cy - cx) + 1; }
      }
    }
  } else if (op.kind === OP.FILL) {
    var target = px[op.y0 * w + op.x0];
    if (target === op.color) return;
    var stack = [op.y0 * w + op.x0];
    while (stack.length) {
      var i = stack.pop();
      if (px[i] !== target) continue;
      px[i] = op.color;
      var fx2 = i % w, fy2 = Math.floor(i / w);
      if (fx2 > 0) stack.push(i - 1);
      if (fx2 + 1 < w) stack.push(i + 1);
      if (fy2 > 0) stack.push(i - w);
      if (fy2 + 1 < h) stack.push(i + w);
    }
  }
}
function replayOps(w, h, ops) {
  var px = new Uint8Array(w * h);
  var current = 1;
  ops.forEach(function (op) {
    if (op.kind === OP.SELECT) current = op.color; else applyOp(px, w, h, op);
  });
  return { pixels: px, currentColor: current };
}
/* The canonical content bytes, byte-identical to art.c ser_content. */
function contentBytes(w, h, palette, ops) {
  var s = 'ARTCONTENT 1\nSIZE ' + w + ' ' + h + '\nPALETTE ' + palette.length + '\n';
  palette.forEach(function (c) { s += 'C ' + (c & 0xFFFFFF).toString(16).padStart(6, '0') + '\n'; });
  s += 'OPS ' + ops.length + '\n';
  ops.forEach(function (o) {
    s += 'OP ' + o.kind + ' ' + o.color + ' ' + o.x0 + ' ' + o.y0 + ' ' + o.x1 + ' ' + o.y1 + ' ' + o.r + ' ' + o.filled + '\n';
  });
  return s + 'END\n';
}
function contentHash(w, h, palette, ops) { return sha256Hex(contentBytes(w, h, palette, ops)); }
/* Symbolic inspection, the same structured form as pchie_art_inspect. */
function inspectCanvas(canvas) {
  var lines = ['INSPECT SYMBOLIC 1', 'SIZE ' + canvas.width + ' ' + canvas.height,
    'PALETTE ' + canvas.palette.length];
  canvas.palette.forEach(function (c, i) { lines.push('C ' + i + ' ' + (c & 0xFFFFFF).toString(16).padStart(6, '0')); });
  for (var y = 0; y < canvas.height; y++) {
    var row = 'ROW ' + y, x = 0;
    while (x < canvas.width) {
      var c = canvas.pixels[y * canvas.width + x], len = 1;
      while (x + len < canvas.width && canvas.pixels[y * canvas.width + x + len] === c) len++;
      row += ' ' + x + ':' + len + ':' + c;
      x += len;
    }
    lines.push(row);
  }
  lines.push('OPS ' + canvas.ops.length);
  canvas.ops.forEach(function (o) {
    if (o.kind === OP.SELECT) return;
    lines.push('SHAPE ' + OP_NAMES[o.kind] + ' ' + o.color + ' ' + o.x0 + ' ' + o.y0 + ' ' + o.x1 + ' ' + o.y1 + ' ' + o.r + ' ' + o.filled);
  });
  lines.push('END');
  return lines.join('\n') + '\n';
}

/* ---- the studio store: canvas session + records + slot occupancy ---- */
var STORAGE_KEY = 'tensorbeing-artstudio-v1';
function createStudio(store) {
  var canvas = null; /* {width, height, palette, ops, redo, pixels, currentColor} */
  var records = [];
  var slots = {}; /* stable slot id -> artwork id */
  var nextId = 1;
  function persist() {
    if (!store) return;
    try {
      store.setItem(STORAGE_KEY, JSON.stringify({ version: 1, records: records, slots: slots, nextId: nextId }));
    } catch (e) { /* storage full or unavailable: the session still works */ }
  }
  function restore() {
    if (!store) return;
    try {
      var raw = store.getItem(STORAGE_KEY);
      if (!raw) return;
      var data = JSON.parse(raw);
      if (!data || data.version !== 1 || !Array.isArray(data.records)) return;
      records = data.records; slots = data.slots || {}; nextId = data.nextId || records.length + 1;
    } catch (e) { /* a corrupt studio store starts empty, nothing else is touched */ }
  }
  restore();
  function inBounds(x, y) { return canvas && x >= 0 && x < canvas.width && y >= 0 && y < canvas.height; }
  function pushOp(op) {
    if (!canvas) return { ok: false, error: 'no canvas; create one first' };
    if (canvas.ops.length >= MAX_OPS) return { ok: false, error: 'the operation budget (' + MAX_OPS + ') is exhausted' };
    canvas.ops.push(op);
    canvas.redo = [];
    var r = replayOps(canvas.width, canvas.height, canvas.ops);
    canvas.pixels = r.pixels; canvas.currentColor = r.currentColor;
    return { ok: true };
  }
  var studio = {
    createCanvas: function (w, h, palette) {
      w = w | 0; h = h | 0;
      if (w < 1 || w > MAX_DIM || h < 1 || h > MAX_DIM) return { ok: false, error: 'canvas dimensions out of bounds (1..' + MAX_DIM + ')' };
      var pal = palette ? palette.slice() : DEFAULT_PALETTE.slice();
      if (pal.length < 1 || pal.length > 16) return { ok: false, error: 'palette size out of bounds (1..16)' };
      canvas = { width: w, height: h, palette: pal, ops: [], redo: [], pixels: new Uint8Array(w * h), currentColor: 1 };
      return { ok: true, width: w, height: h };
    },
    canvas: function () { return canvas; },
    select: function (color) {
      if (!canvas) return { ok: false, error: 'no canvas; create one first' };
      if (color < 0 || color >= canvas.palette.length) return { ok: false, error: 'color index out of palette' };
      return pushOp({ kind: OP.SELECT, color: color, x0: 0, y0: 0, x1: 0, y1: 0, r: 0, filled: 0 });
    },
    pixel: function (x, y) {
      if (!inBounds(x, y)) return { ok: false, error: 'pixel out of bounds' };
      return pushOp({ kind: OP.PIXEL, color: canvas.currentColor, x0: x, y0: y, x1: 0, y1: 0, r: 0, filled: 0 });
    },
    line: function (x0, y0, x1, y1) {
      if (!inBounds(x0, y0) || !inBounds(x1, y1)) return { ok: false, error: 'line endpoint out of bounds' };
      return pushOp({ kind: OP.LINE, color: canvas.currentColor, x0: x0, y0: y0, x1: x1, y1: y1, r: 0, filled: 0 });
    },
    rect: function (x0, y0, x1, y1, filled) {
      if (!inBounds(x0, y0) || !inBounds(x1, y1)) return { ok: false, error: 'rectangle corner out of bounds' };
      return pushOp({ kind: OP.RECT, color: canvas.currentColor, x0: x0, y0: y0, x1: x1, y1: y1, r: 0, filled: filled ? 1 : 0 });
    },
    circle: function (cx, cy, r, filled) {
      if (!inBounds(cx, cy) || r < 0 || r > MAX_DIM) return { ok: false, error: 'circle center or radius out of bounds' };
      return pushOp({ kind: OP.CIRCLE, color: canvas.currentColor, x0: cx, y0: cy, x1: 0, y1: 0, r: r, filled: filled ? 1 : 0 });
    },
    fill: function (x, y) {
      if (!inBounds(x, y)) return { ok: false, error: 'fill seed out of bounds' };
      return pushOp({ kind: OP.FILL, color: canvas.currentColor, x0: x, y0: y, x1: 0, y1: 0, r: 0, filled: 0 });
    },
    erase: function (x, y) {
      if (!inBounds(x, y)) return { ok: false, error: 'erase point out of bounds' };
      return pushOp({ kind: OP.ERASE, color: 0, x0: x, y0: y, x1: 0, y1: 0, r: 0, filled: 0 });
    },
    undo: function () {
      if (!canvas || !canvas.ops.length) return { ok: false, error: 'nothing to undo' };
      canvas.redo.push(canvas.ops.pop());
      var r = replayOps(canvas.width, canvas.height, canvas.ops);
      canvas.pixels = r.pixels; canvas.currentColor = r.currentColor;
      return { ok: true, ops: canvas.ops.length };
    },
    redo: function () {
      if (!canvas || !canvas.redo.length) return { ok: false, error: 'nothing to redo' };
      canvas.ops.push(canvas.redo.pop());
      var r = replayOps(canvas.width, canvas.height, canvas.ops);
      canvas.pixels = r.pixels; canvas.currentColor = r.currentColor;
      return { ok: true, ops: canvas.ops.length };
    },
    hash: function () {
      if (!canvas) return null;
      return contentHash(canvas.width, canvas.height, canvas.palette, canvas.ops);
    },
    inspect: function () {
      if (!canvas) return null;
      return inspectCanvas(canvas);
    },
    /* Save the active canvas as a record. Origin is required and is
     * stored verbatim; this surface only ever saves visitor work. */
    save: function (opts) {
      opts = opts || {};
      if (!canvas) return { ok: false, error: 'no canvas to save' };
      if (records.length >= MAX_RECORDS) return { ok: false, error: 'the artwork store is full' };
      var origin = opts.origin || 'visitor';
      if (ORIGINS.indexOf(origin) < 0) return { ok: false, error: 'origin out of range' };
      var rec = {
        id: nextId++, residentId: opts.residentId || 'visitor',
        title: opts.title || '', description: opts.description || '',
        createdTs: opts.createdTs || 0,
        width: canvas.width, height: canvas.height,
        palette: canvas.palette.slice(), ops: canvas.ops.map(function (o) { return Object.assign({}, o); }),
        hash: contentHash(canvas.width, canvas.height, canvas.palette, canvas.ops),
        origin: origin, revision: 1, displaySlot: null, archived: false
      };
      records.push(rec);
      persist();
      return { ok: true, record: rec };
    },
    records: function () { return records.slice(); },
    recordById: function (id) {
      for (var i = 0; i < records.length; i++) if (records[i].id === id) return records[i];
      return null;
    },
    name: function (id, title) {
      var rec = studio.recordById(id);
      if (!rec) return { ok: false, error: 'no artwork with that id' };
      rec.title = String(title || '');
      rec.revision++;
      persist();
      return { ok: true, record: rec };
    },
    /* Replay a record's ops and compare hashes: the gallery renders
     * from exactly this replay, never from a stored bitmap. */
    replayRecord: function (id) {
      var rec = studio.recordById(id);
      if (!rec) return { ok: false, error: 'no artwork with that id' };
      var r = replayOps(rec.width, rec.height, rec.ops);
      var hash = contentHash(rec.width, rec.height, rec.palette, rec.ops);
      return { ok: true, pixels: r.pixels, width: rec.width, height: rec.height, palette: rec.palette, hashMatches: hash === rec.hash };
    },
    slots: function () { return SLOT_TABLE.slice(); },
    slotById: function (slotId) {
      for (var i = 0; i < SLOT_TABLE.length; i++) if (SLOT_TABLE[i].id === slotId) return SLOT_TABLE[i];
      return null;
    },
    display: function (id, slotId) {
      var rec = studio.recordById(id);
      if (!rec) return { ok: false, error: 'no artwork with that id' };
      if (!studio.slotById(slotId)) return { ok: false, error: 'no display slot with that id' };
      if (rec.archived) return { ok: false, error: 'an archived artwork cannot be displayed' };
      if (slots[slotId]) return { ok: false, error: 'that display slot is occupied; remove first' };
      if (rec.displaySlot) return { ok: false, error: 'that artwork is already displayed' };
      slots[slotId] = id;
      rec.displaySlot = slotId;
      persist();
      return { ok: true };
    },
    removeDisplay: function (slotId) {
      if (!slots[slotId]) return { ok: false, error: 'that display slot is already empty' };
      var rec = studio.recordById(slots[slotId]);
      delete slots[slotId];
      if (rec) rec.displaySlot = null;
      persist();
      return { ok: true };
    },
    archive: function (id) {
      var rec = studio.recordById(id);
      if (!rec) return { ok: false, error: 'no artwork with that id' };
      if (rec.archived) return { ok: false, error: 'that artwork is already archived' };
      if (rec.displaySlot) { delete slots[rec.displaySlot]; rec.displaySlot = null; }
      rec.archived = true;
      persist();
      return { ok: true };
    },
    slotArtwork: function (slotId) { return slots[slotId] || null; }
  };
  return studio;
}

/* ---- the visitor demonstration UI (browser only) ---- */
function initStudioUI() {
  var mount = document.getElementById('artStudioMount');
  if (!mount) return;
  var store = null;
  try { store = window.localStorage; } catch (e) { store = null; }
  var studio = createStudio(store);
  studio.createCanvas(DEFAULT_DIM, DEFAULT_DIM);
  var tool = 'pixel', anchor = null, filled = true;
  mount.innerHTML =
    '<p class="dim small"><b>Visitor demonstration surface.</b> Painting here makes ' +
    '<b>visitor-authored</b> work, saved with origin <b>visitor</b> and badged as such. ' +
    'It is not the being\'s art and not the procedural easel\'s art.</p>' +
    '<div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start">' +
    '<canvas id="studioCanvas" width="320" height="320" role="img" aria-label="Visitor painting canvas, 32 by 32 pixels" style="image-rendering:pixelated;border:1px solid #888;background:#000"></canvas>' +
    '<div style="min-width:220px;flex:1">' +
    '<div id="studioPalette" style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px"></div>' +
    '<div id="studioTools" style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px"></div>' +
    '<div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px">' +
    '<button class="btn ghost" type="button" id="studioUndo">Undo</button>' +
    '<button class="btn ghost" type="button" id="studioRedo">Redo</button>' +
    '<button class="btn ghost" type="button" id="studioInspectBtn">Inspect (symbolic)</button></div>' +
    '<label class="flabel" for="studioTitle">Title</label>' +
    '<input type="text" id="studioTitle" maxlength="63" placeholder="Name the piece...">' +
    '<div style="margin-top:6px"><button class="btn ghost" type="button" id="studioSave">Save as visitor work</button> ' +
    '<span class="dim small" id="studioHash"></span></div>' +
    '<pre id="studioInspect" class="dim small" style="white-space:pre-wrap;max-height:180px;overflow:auto" hidden></pre>' +
    '</div></div>' +
    '<h3 class="display">Studio gallery <span class="badge demo">visitor works</span></h3>' +
    '<div id="studioRecords" class="dim small"></div>' +
    '<div id="studioSlots" class="dim small" style="margin-top:8px"></div>';
  var cv = document.getElementById('studioCanvas');
  var ctx = cv.getContext('2d');
  function draw() {
    var c = studio.canvas();
    if (!c) return;
    var cell = 320 / c.width;
    for (var y = 0; y < c.height; y++) for (var x = 0; x < c.width; x++) {
      var col = c.palette[c.pixels[y * c.width + x]];
      ctx.fillStyle = '#' + (col & 0xFFFFFF).toString(16).padStart(6, '0');
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
    document.getElementById('studioHash').textContent = 'content hash ' + String(studio.hash()).slice(0, 16) + '...';
  }
  var palEl = document.getElementById('studioPalette');
  DEFAULT_PALETTE.forEach(function (col, i) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ghost';
    b.title = 'palette ' + i;
    b.style.background = '#' + (col & 0xFFFFFF).toString(16).padStart(6, '0');
    b.style.width = '26px'; b.style.height = '26px';
    b.addEventListener('click', function () { studio.select(i); draw(); });
    palEl.appendChild(b);
  });
  var toolsEl = document.getElementById('studioTools');
  ['pixel', 'line', 'rect', 'circle', 'fill', 'erase'].forEach(function (t) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'btn ghost'; b.textContent = t;
    b.addEventListener('click', function () { tool = t; anchor = null; });
    toolsEl.appendChild(b);
  });
  function cellOf(ev) {
    var r = cv.getBoundingClientRect();
    var c = studio.canvas();
    return { x: Math.floor((ev.clientX - r.left) / r.width * c.width), y: Math.floor((ev.clientY - r.top) / r.height * c.height) };
  }
  cv.addEventListener('click', function (ev) {
    var p = cellOf(ev);
    if (tool === 'pixel') studio.pixel(p.x, p.y);
    else if (tool === 'erase') studio.erase(p.x, p.y);
    else if (tool === 'fill') studio.fill(p.x, p.y);
    else if (!anchor) { anchor = p; return; }
    else {
      if (tool === 'line') studio.line(anchor.x, anchor.y, p.x, p.y);
      else if (tool === 'rect') studio.rect(anchor.x, anchor.y, p.x, p.y, filled);
      else if (tool === 'circle') studio.circle(anchor.x, anchor.y, Math.max(Math.abs(p.x - anchor.x), Math.abs(p.y - anchor.y)), filled);
      anchor = null;
    }
    draw(); renderRecords();
  });
  document.getElementById('studioUndo').addEventListener('click', function () { studio.undo(); draw(); });
  document.getElementById('studioRedo').addEventListener('click', function () { studio.redo(); draw(); });
  document.getElementById('studioInspectBtn').addEventListener('click', function () {
    var pre = document.getElementById('studioInspect');
    pre.hidden = !pre.hidden;
    if (!pre.hidden) pre.textContent = studio.inspect();
  });
  document.getElementById('studioSave').addEventListener('click', function () {
    var res = studio.save({ residentId: 'visitor', title: document.getElementById('studioTitle').value, origin: 'visitor', createdTs: Date.now() });
    if (res.ok) renderRecords();
  });
  function renderRecords() {
    var el = document.getElementById('studioRecords');
    var recs = studio.records();
    if (!recs.length) { el.textContent = 'No visitor works saved yet.'; }
    else {
      el.innerHTML = recs.map(function (r) {
        return '<div><canvas data-rec="' + r.id + '" width="' + r.width + '" height="' + r.height + '" style="image-rendering:pixelated;width:64px;height:64px;border:1px solid #888;vertical-align:middle"></canvas> ' +
          '<b>' + (r.title ? r.title.replace(/</g, '') : '(untitled)') + '</b> · origin: <b>' + r.origin + '</b> · hash ' +
          r.hash.slice(0, 16) + '... · ' + (r.archived ? 'archived' : (r.displaySlot ? 'displayed at ' + r.displaySlot : 'not displayed')) + '</div>';
      }).join('');
      el.querySelectorAll('canvas').forEach(function (cnv) {
        var rep = studio.replayRecord(Number(cnv.getAttribute('data-rec')));
        if (!rep.ok) return;
        var c2 = cnv.getContext('2d');
        var img = c2.createImageData(rep.width, rep.height);
        for (var i = 0; i < rep.pixels.length; i++) {
          var col = rep.palette[rep.pixels[i]];
          img.data[i * 4] = (col >> 16) & 255; img.data[i * 4 + 1] = (col >> 8) & 255; img.data[i * 4 + 2] = col & 255; img.data[i * 4 + 3] = 255;
        }
        c2.putImageData(img, 0, 0);
      });
    }
    var sl = document.getElementById('studioSlots');
    sl.innerHTML = '<b>Display slots (placement records):</b> ' + SLOT_TABLE.map(function (s) {
      var art = studio.slotArtwork(s.id);
      return s.id + ' (' + s.room + ', ' + s.kind + ')' + (art ? ' holds work ' + art : ' empty');
    }).join(' · ');
  }
  draw(); renderRecords();
}

var artApi = {
  createStudio: createStudio,
  sha256Hex: sha256Hex,
  contentHash: contentHash,
  contentBytes: contentBytes,
  inspectCanvas: inspectCanvas,
  replayOps: replayOps,
  SLOT_TABLE: SLOT_TABLE,
  ART_EVENT_CODES: ART_EVENT_CODES,
  DEFAULT_PALETTE: DEFAULT_PALETTE,
  OP: OP, OP_NAMES: OP_NAMES, ORIGINS: ORIGINS,
  STORAGE_KEY: STORAGE_KEY
};
if (typeof module !== 'undefined' && module.exports) module.exports = artApi;
if (typeof window !== 'undefined') {
  window.TensorBeingArtStudio = artApi;
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initStudioUI);
    else initStudioUI();
  }
}
