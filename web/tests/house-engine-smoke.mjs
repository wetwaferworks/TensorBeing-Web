/* house-engine-smoke.mjs — battery for the Pixel House Engine (PXH).
 *
 * This bench has NO browser and NO node-canvas, so this battery carries
 * a small software rasterizer: an in-memory RGBA canvas implementing
 * the 2D subset the engine + kit use (fillRect, strokeRect, drawImage
 * incl. sub-rect blit, ellipse, paths, clip, save/restore/translate/
 * scale, createRadialGradient approximated as a radial alpha fill,
 * globalAlpha). The engine is pointed at it via PXH.setCanvasFactory.
 *
 * The battery is written against TEST-DOUBLE painters so it is green
 * standalone. web/art-tiles.js and web/art-chars.js land from sibling
 * lanes later; when present, an optional section at the end loads them
 * and reports what registered (it never fails the battery on their
 * account — they are another lane's deliverable).
 *
 * Checks: kit semantics; camera clamping + lerp convergence + free
 * mode; the six-step draw order, probed layer by layer; actor arrival,
 * the gait law (16 px of travel = 1.0 walkPhase cycle) and facing;
 * pick() through a 2x CSS scale; a 120-step manual loop with stats;
 * and three full frames (camera NW / center / SE) written as PNGs to
 * web/tests/frames/ for the coordinator's visual verification,
 * including the groundedness probe: the being double's contact-shadow
 * pixels must sit at its ground line.
 *
 * Run: node web/tests/house-engine-smoke.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, '..');

/* ================= software rasterizer shim ================= */
function parseColor(c) {
  if (typeof c !== 'string') return null;
  c = c.trim();
  if (c[0] === '#') {
    let hex = c.slice(1);
    if (hex.length === 3) hex = hex.split('').map((ch) => ch + ch).join('');
    const n = parseInt(hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const parts = m[1].split(',').map((s) => parseFloat(s));
    return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
  }
  return [0, 0, 0, 1];
}
function blendPx(data, idx, sr, sg, sb, sa) {
  if (sa <= 0) return;
  if (sa >= 0.999) { data[idx] = sr; data[idx + 1] = sg; data[idx + 2] = sb; data[idx + 3] = 255; return; }
  const dr = data[idx], dg = data[idx + 1], db = data[idx + 2], da = data[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) { data[idx + 3] = 0; return; }
  data[idx] = Math.round((sr * sa + dr * da * (1 - sa)) / outA);
  data[idx + 1] = Math.round((sg * sa + dg * da * (1 - sa)) / outA);
  data[idx + 2] = Math.round((sb * sa + db * da * (1 - sa)) / outA);
  data[idx + 3] = Math.round(outA * 255);
}
class Gradient {
  constructor(x, y, r) { this.x = x; this.y = y; this.r = r; this.stops = []; }
  addColorStop(t, color) { this.stops.push([t, parseColor(color)]); }
  at(px, py) {
    const t = Math.min(1, Math.hypot(px - this.x, py - this.y) / (this.r || 1));
    const s = this.stops.slice().sort((a, b) => a[0] - b[0]);
    if (!s.length) return [0, 0, 0, 0];
    if (t <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; i++) {
      if (t <= s[i][0]) {
        const [t0, c0] = s[i - 1], [t1, c1] = s[i];
        const f = (t - t0) / Math.max(1e-6, t1 - t0);
        return [0, 1, 2, 3].map((k) => c0[k] + (c1[k] - c0[k]) * f);
      }
    }
    return s[s.length - 1][1];
  }
}
class ShimCtx {
  constructor(canvas) {
    this.canvas = canvas;
    this.fillStyle = '#000000'; this.strokeStyle = '#000000';
    this.globalAlpha = 1; this.lineWidth = 1; this.font = '';
    this.imageSmoothingEnabled = false;
    this._t = [1, 0, 0, 1, 0, 0];       /* a b c d e f */
    this._clip = null;                  /* device-space {x0,y0,x1,y1} */
    this._stack = [];
    this._path = [];                    /* {kind:'poly',pts,closed} | {kind:'ellipse',...} | {kind:'rect',...} */
  }
  save() {
    this._stack.push({ fillStyle: this.fillStyle, strokeStyle: this.strokeStyle,
      globalAlpha: this.globalAlpha, lineWidth: this.lineWidth, font: this.font,
      t: this._t.slice(), clip: this._clip && { ...this._clip } });
  }
  restore() { const s = this._stack.pop(); if (s) Object.assign(this, { fillStyle: s.fillStyle, strokeStyle: s.strokeStyle, globalAlpha: s.globalAlpha, lineWidth: s.lineWidth, font: s.font }, this._t = s.t, this._clip = s.clip); }
  translate(x, y) { const [a, b, c, d, e, f] = this._t; this._t = [a, b, c, d, e + a * x + c * y, f + b * x + d * y]; }
  scale(x, y) { const [a, b, c, d, e, f] = this._t; this._t = [a * x, b * x, c * y, d * y, e, f]; }
  _pt(x, y) { const [a, b, c, d, e, f] = this._t; return [a * x + c * y + e, b * x + d * y + f]; }
  _inClip(x, y) { return !this._clip || (x >= this._clip.x0 && x < this._clip.x1 && y >= this._clip.y0 && y < this._clip.y1); }
  _put(x, y, col) {
    x = Math.floor(x); y = Math.floor(y);
    const cv = this.canvas;
    if (x < 0 || y < 0 || x >= cv.width || y >= cv.height || !this._inClip(x, y)) return;
    blendPx(cv.data, (y * cv.width + x) * 4, col[0], col[1], col[2], col[3] * this.globalAlpha);
  }
  _fillDeviceRect(x0, y0, x1, y1, style) {
    const cv = this.canvas;
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(cv.width, Math.ceil(x1)); y1 = Math.min(cv.height, Math.ceil(y1));
    const grad = style instanceof Gradient;
    const col = grad ? null : parseColor(style);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (!this._inClip(x, y)) continue;
      const c = grad ? style.at(x + 0.5, y + 0.5) : col;
      blendPx(cv.data, (y * cv.width + x) * 4, c[0], c[1], c[2], c[3] * this.globalAlpha);
    }
  }
  fillRect(x, y, w, h) {
    const p1 = this._pt(x, y), p2 = this._pt(x + w, y + h);
    this._fillDeviceRect(Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1]), this.fillStyle);
  }
  clearRect(x, y, w, h) {
    const p1 = this._pt(x, y), p2 = this._pt(x + w, y + h);
    const cv = this.canvas;
    const x0 = Math.max(0, Math.floor(Math.min(p1[0], p2[0]))), y0 = Math.max(0, Math.floor(Math.min(p1[1], p2[1])));
    const x1 = Math.min(cv.width, Math.ceil(Math.max(p1[0], p2[0]))), y1 = Math.min(cv.height, Math.ceil(Math.max(p1[1], p2[1])));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
      if (!this._inClip(xx, yy)) continue;
      const i = (yy * cv.width + xx) * 4;
      cv.data[i] = cv.data[i + 1] = cv.data[i + 2] = cv.data[i + 3] = 0;
    }
  }
  strokeRect(x, y, w, h) {
    const lw = this.lineWidth, keep = this.fillStyle;
    this.fillStyle = this.strokeStyle;
    this.fillRect(x, y, w, lw); this.fillRect(x, y + h - lw, w, lw);
    this.fillRect(x, y, lw, h); this.fillRect(x + w - lw, y, lw, h);
    this.fillStyle = keep;
  }
  beginPath() { this._path = []; }
  moveTo(x, y) { this._path.push({ kind: 'poly', pts: [[x, y]], closed: false }); }
  lineTo(x, y) { const p = this._path[this._path.length - 1]; if (p && p.kind === 'poly') p.pts.push([x, y]); else this.moveTo(x, y); }
  closePath() { const p = this._path[this._path.length - 1]; if (p) p.closed = true; }
  rect(x, y, w, h) { this._path.push({ kind: 'rect', x, y, w, h }); }
  ellipse(cx, cy, rx, ry) { this._path.push({ kind: 'ellipse', cx, cy, rx, ry }); }
  clip() {
    for (const item of this._path) {
      if (item.kind !== 'rect') continue;
      const p1 = this._pt(item.x, item.y), p2 = this._pt(item.x + item.w, item.y + item.h);
      const r = { x0: Math.min(p1[0], p2[0]), y0: Math.min(p1[1], p2[1]), x1: Math.max(p1[0], p2[0]), y1: Math.max(p1[1], p2[1]) };
      this._clip = this._clip
        ? { x0: Math.max(this._clip.x0, r.x0), y0: Math.max(this._clip.y0, r.y0), x1: Math.min(this._clip.x1, r.x1), y1: Math.min(this._clip.y1, r.y1) }
        : r;
    }
  }
  fill() {
    for (const item of this._path) {
      if (item.kind === 'rect') {
        const p1 = this._pt(item.x, item.y), p2 = this._pt(item.x + item.w, item.y + item.h);
        this._fillDeviceRect(Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.max(p1[0], p2[0]), Math.max(p1[1], p2[1]), this.fillStyle);
      } else if (item.kind === 'ellipse') {
        const [cx, cy] = this._pt(item.cx, item.cy);
        const rx = Math.abs(this._t[0]) * item.rx, ry = Math.abs(this._t[3]) * item.ry;
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
          const f = 1 - Math.pow((y + 0.5 - cy) / (ry || 1), 2);
          if (f < 0) continue;
          const span = rx * Math.sqrt(f);
          const grad = this.fillStyle instanceof Gradient;
          for (let x = Math.floor(cx - span); x <= Math.ceil(cx + span); x++) {
            const c = grad ? this.fillStyle.at(x + 0.5, y + 0.5) : parseColor(this.fillStyle);
            this._put(x, y, c);
          }
        }
      } else if (item.kind === 'poly') {
        const pts = item.pts.map(([x, y]) => this._pt(x, y));
        if (pts.length < 3) continue;
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys));
        for (let y = y0; y < y1; y++) {
          const yc = y + 0.5, nodes = [];
          for (let i = 0; i < pts.length; i++) {
            const [x1, yy1] = pts[i], [x2, yy2] = pts[(i + 1) % pts.length];
            if ((yy1 <= yc && yy2 > yc) || (yy2 <= yc && yy1 > yc)) nodes.push(x1 + ((yc - yy1) / (yy2 - yy1)) * (x2 - x1));
          }
          nodes.sort((a, b) => a - b);
          for (let n = 0; n + 1 < nodes.length; n += 2) {
            const grad = this.fillStyle instanceof Gradient;
            for (let x = Math.floor(nodes[n]); x < Math.ceil(nodes[n + 1]); x++) {
              const c = grad ? this.fillStyle.at(x + 0.5, yc) : parseColor(this.fillStyle);
              this._put(x, y, c);
            }
          }
        }
      }
    }
  }
  stroke() {
    const col = parseColor(this.strokeStyle), half = this.lineWidth / 2;
    const stamp = (x, y) => {
      for (let yy = Math.floor(y - half); yy <= Math.floor(y + half); yy++)
        for (let xx = Math.floor(x - half); xx <= Math.floor(x + half); xx++) this._put(xx, yy, col);
    };
    for (const item of this._path) {
      if (item.kind === 'poly') {
        const pts = item.pts.map(([x, y]) => this._pt(x, y));
        const seq = item.closed && pts.length > 2 ? pts.concat([pts[0]]) : pts;
        for (let i = 0; i + 1 < seq.length; i++) {
          const [x1, y1] = seq[i], [x2, y2] = seq[i + 1];
          const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2));
          for (let s = 0; s <= steps; s++) stamp(x1 + (x2 - x1) * (s / steps), y1 + (y2 - y1) * (s / steps));
        }
      } else if (item.kind === 'ellipse') {
        const [cx, cy] = this._pt(item.cx, item.cy);
        const rx = Math.abs(this._t[0]) * item.rx, ry = Math.abs(this._t[3]) * item.ry;
        const steps = Math.max(8, Math.ceil(Math.max(rx, ry) * 6));
        for (let s = 0; s < steps; s++) {
          const a = (s / steps) * Math.PI * 2;
          stamp(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
        }
      } else if (item.kind === 'rect') {
        const keep = this._path;
        this._path = [{ kind: 'poly', pts: [[item.x, item.y], [item.x + item.w, item.y], [item.x + item.w, item.y + item.h], [item.x, item.y + item.h]], closed: true }];
        this.stroke(); this._path = keep;
      }
    }
  }
  createRadialGradient(x0, y0, r0, x1, y1, r1) { return new Gradient(x1, y1, r1); }
  drawImage(img, ...args) {
    let sx = 0, sy = 0, sw = img.width, sh = img.height, dx, dy, dw, dh;
    if (args.length === 2) { [dx, dy] = args; dw = sw; dh = sh; }
    else if (args.length === 4) { [dx, dy, dw, dh] = args; }
    else if (args.length === 8) { [sx, sy, sw, sh, dx, dy, dw, dh] = args; }
    else return;
    const p1 = this._pt(dx, dy), p2 = this._pt(dx + dw, dy + dh);
    const dx0 = Math.min(p1[0], p2[0]), dy0 = Math.min(p1[1], p2[1]);
    const dx1 = Math.max(p1[0], p2[0]), dy1 = Math.max(p1[1], p2[1]);
    const flipX = p2[0] < p1[0], flipY = p2[1] < p1[1];
    const cv = this.canvas;
    for (let y = Math.floor(dy0); y < Math.ceil(dy1); y++) {
      if (y < 0 || y >= cv.height) continue;
      const v = (y + 0.5 - dy0) / Math.max(1e-6, dy1 - dy0);
      const srcY = Math.floor(sy + (flipY ? 1 - v : v) * sh);
      if (srcY < 0 || srcY >= img.height) continue;
      for (let x = Math.floor(dx0); x < Math.ceil(dx1); x++) {
        if (x < 0 || x >= cv.width || !this._inClip(x, y)) continue;
        const u = (x + 0.5 - dx0) / Math.max(1e-6, dx1 - dx0);
        const srcX = Math.floor(sx + (flipX ? 1 - u : u) * sw);
        if (srcX < 0 || srcX >= img.width) continue;
        const si = (srcY * img.width + srcX) * 4;
        blendPx(cv.data, (y * cv.width + x) * 4, img.data[si], img.data[si + 1], img.data[si + 2], (img.data[si + 3] / 255) * this.globalAlpha);
      }
    }
  }
  fillText() { /* the shim keeps no glyph rasterizer; room names are labels, not probes */ }
  getImageData(x, y, w, h) {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const si = ((y + yy) * this.canvas.width + (x + xx)) * 4, di = (yy * w + xx) * 4;
      for (let k = 0; k < 4; k++) out[di + k] = this.canvas.data[si + k];
    }
    return { data: out, width: w, height: h };
  }
}
class ShimCanvas {
  constructor(w, h) {
    this.width = w; this.height = h;
    this.data = new Uint8ClampedArray(w * h * 4);
    this._ctx = new ShimCtx(this);
    this.cssW = w; this.cssH = h;   /* battery may widen these to simulate CSS scaling */
  }
  getContext() { return this._ctx; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.cssW, height: this.cssH }; }
  sample(x, y) {
    const i = (Math.floor(y) * this.width + Math.floor(x)) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }
}

/* ================= minimal PNG encoder (zlib deflate + CRC32) ================= */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c; }
  return t;
})();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(canvas) {
  const { width: w, height: h } = canvas;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(canvas.data.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; /* 8-bit RGBA */
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

/* ================= load the engine against the shim ================= */
const { createRequire } = await import('node:module');
const require2 = createRequire(import.meta.url);
const PXH = require2(path.join(WEB, 'house-engine.js'));
PXH.setCanvasFactory((w, h) => new ShimCanvas(w, h));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; }
  else { failed++; failures.push(name + (detail ? ' — ' + detail : '')); console.log('  FAIL: ' + name + (detail ? ' — ' + detail : '')); }
}
function near(a, b, eps) { return Math.abs(a - b) <= eps; }
function pxEq(px, rgb, tol = 1) { return near(px[0], rgb[0], tol) && near(px[1], rgb[1], tol) && near(px[2], rgb[2], tol); }

/* ================= kit semantics ================= */
{
  check('kit: shade scales channels', PXH.shade('#A970FF', 0.72) === 'rgb(122,81,184)', PXH.shade('#A970FF', 0.72));
  const h1 = PXH.hash2(7, 9), h2 = PXH.hash2(7, 9);
  check('kit: hash2 deterministic in [0,1)', h1 === h2 && h1 >= 0 && h1 < 1);
  const cv = PXH.makeCanvas(8, 8), k = PXH.kit(cv.getContext('2d'));
  k.R(1, 1, 3, 2, '#FF0000');
  check('kit: R fills rect', pxEq(cv.sample(2, 2), [255, 0, 0]) && cv.sample(5, 2)[3] === 0);
  k.M(['AB', 'BA'], 4, 4, { A: '#00FF00', B: '#0000FF' });
  check('kit: M draws pixel map', pxEq(cv.sample(4, 4), [0, 255, 0]) && pxEq(cv.sample(5, 4), [0, 0, 255]) && pxEq(cv.sample(4, 5), [0, 0, 255]));
  k.OR(0, 0, 8, 8);
  check('kit: OR strokes umber outline', pxEq(cv.sample(0, 0), [0x3A, 0x23, 0x18]));
}

/* ================= camera ================= */
{
  const view = new ShimCanvas(320, 240);
  const eng = new PXH.Engine(view, { w: 640, h: 480, rooms: [] });
  const cam = eng.camera;
  cam.snapTo(-50, -50); check('camera: NW clamp', cam.x === 0 && cam.y === 0, cam.x + ',' + cam.y);
  cam.snapTo(999, 999); check('camera: SE clamp', cam.x === 320 && cam.y === 240, cam.x + ',' + cam.y);
  cam.snapTo(320, 0); check('camera: NE clamp', cam.x === 320 && cam.y === 0);
  cam.snapTo(0, 240); check('camera: SW clamp', cam.x === 0 && cam.y === 240);
  cam.snapTo(0, 0);
  for (let i = 0; i < 600; i++) cam.follow({ x: 640, y: 480 }, 1 / 60);
  check('camera: lerp converges to SE target', near(cam.x, 320, 0.5) && near(cam.y, 240, 0.5), cam.x.toFixed(2) + ',' + cam.y.toFixed(2));
  for (let i = 0; i < 600; i++) cam.follow({ x: 0, y: 0 }, 1 / 60);
  check('camera: lerp converges back to NW', near(cam.x, 0, 0.5) && near(cam.y, 0, 0.5));
  cam.snapTo(100, 100); cam.setFree(true); cam.follow({ x: 640, y: 480 }, 1 / 60);
  check('camera: free (watch) mode holds position', cam.x === 100 && cam.y === 100);
  cam.panBy(500, -500); check('camera: pan clamps', cam.x === 320 && cam.y === 0);
  cam.setFree(false); cam.follow({ x: 0, y: 0 }, 10);
  check('camera: follow resumes on demand', cam.x === 0 && cam.y === 0);
}

/* ================= draw order, layer by layer ================= */
{
  const PROBE = { x: 100, y: 100 };
  const mk = (layerPainters, extra) => {
    const view = new ShimCanvas(320, 240);
    const world = Object.assign({ w: 640, h: 480, rooms: [], layerPainters }, extra || {});
    const eng = new PXH.Engine(view, world);
    eng.camera.snapTo(0, 0);
    return { view, eng };
  };
  const paintAt = (hex) => (k) => { k.R(PROBE.x, PROBE.y, 4, 4, hex); };
  let s = mk({ base: paintAt('#FF0000') }); s.eng.render();
  check('order 1: floor base paints the probe', pxEq(s.view.sample(PROBE.x + 1, PROBE.y + 1), [255, 0, 0]));
  s = mk({ base: paintAt('#FF0000'), decals: paintAt('#00FF00') }); s.eng.render();
  check('order 2: decals over base', pxEq(s.view.sample(PROBE.x + 1, PROBE.y + 1), [0, 255, 0]));
  s = mk({ base: paintAt('#FF0000'), decals: paintAt('#00FF00') },
    { doorways: [{ x: PROBE.x - 4, y: PROBE.y - 4, w: 12, h: 12 }] }); s.eng.render();
  check('order 3: doorway over decals', pxEq(s.view.sample(PROBE.x + 1, PROBE.y + 1), [0xB9, 0x7A, 0x42]));
  const blueCv = PXH.makeCanvas(4, 4); PXH.kit(blueCv.getContext('2d')).R(0, 0, 4, 4, '#0000FF');
  s = mk({ base: paintAt('#FF0000'), decals: paintAt('#00FF00') },
    { doorways: [{ x: PROBE.x - 4, y: PROBE.y - 4, w: 12, h: 12 }], wallItems: [{ x: PROBE.x, y: PROBE.y, cv: blueCv }] }); s.eng.render();
  check('order 4: wall item over doorway', pxEq(s.view.sample(PROBE.x + 1, PROBE.y + 1), [0, 0, 255]));
  const magCv = PXH.makeCanvas(4, 4); PXH.kit(magCv.getContext('2d')).R(0, 0, 4, 4, '#FF00FF');
  s.eng.addPiece({ id: 'probe-piece', cv: magCv, x: PROBE.x, y: PROBE.y, base: PROBE.y + 4 });
  s.eng.render();
  check('order 5: piece over wall item', pxEq(s.view.sample(PROBE.x + 1, PROBE.y + 1), [255, 0, 255]));
  check('order 5: stats count the piece', s.eng.stats.piecesDrawn === 1);
  s.eng.world.light = { lamps: [{ x: PROBE.x + 2, y: PROBE.y + 2, r: 10, color: '#FFD93C', alpha: 0.5 }] };
  s.eng.invalidate('light'); s.eng.render();
  const lit = s.view.sample(PROBE.x + 2, PROBE.y + 2);
  const expect = [255 * 0.5 + 255 * 0.5, 0 * 0.5 + 217 * 0.5, 255 * 0.5 + 60 * 0.5];
  check('order 6: baked light blends over the piece', pxEq(lit, expect, 14), lit.join(',') + ' vs ~' + expect.join(','));
}

/* ================= actors: motion, gait law, facing, arrival ================= */
{
  const view = new ShimCanvas(320, 240);
  const eng = new PXH.Engine(view, { w: 640, h: 480, rooms: [] });
  let arrivals = 0;
  const a = eng.addActor({ id: 'walker', x: 100, y: 100, speed: 60, draw() {}, onArrive() { arrivals++; } });
  a.target = { x: 116, y: 100 };
  for (let i = 0; i < 16; i++) eng.step(1 / 60);
  check('actor: arrived at target', a.x === 116 && a.y === 100 && a.target === null, a.x + ',' + a.y);
  check('actor: onArrive fired exactly once', arrivals === 1, 'count=' + arrivals);
  check('actor: gait law — 16px of travel = 1.0 cycle', near(a.walkPhase, 1.0, 1e-9), 'phase=' + a.walkPhase);
  check('actor: facing follows dominant axis (right)', a.facing === 'right', a.facing);
  for (let i = 0; i < 10; i++) eng.step(1 / 60);
  check('actor: onArrive does not refire', arrivals === 1);
  a.target = { x: 116, y: 132 };
  for (let i = 0; i < 40 && a.target; i++) eng.step(1 / 60);
  check('actor: facing down on vertical travel', a.facing === 'down' && near(a.walkPhase, 3.0, 1e-9), a.facing + ' phase=' + a.walkPhase);
  const v = eng.addActor({ id: 'vel', x: 0, y: 0, vx: 32, vy: 0, draw() {} });
  eng.step(0.5);
  check('actor: velocity mode integrates + gait', v.x === 16 && near(v.walkPhase, 1.0, 1e-9) && v.facing === 'right');
}

/* ================= pick(): CSS px -> backing px -> world px ================= */
{
  const view = new ShimCanvas(320, 240);
  view.cssW = 640; view.cssH = 480;   /* the page scales the canvas 2x in CSS */
  const eng = new PXH.Engine(view, { w: 640, h: 480, rooms: [] });
  eng.addHitRegion({ id: 'under', x: 90, y: 90, w: 40, h: 40, cursor: 'pointer' });
  eng.addHitRegion({ id: 'over', x: 100, y: 100, w: 40, h: 40, cursor: 'pointer' });
  check('pick: topmost region wins', eng.pick(220, 220) === 'over');
  check('pick: lower region where alone', eng.pick(190, 190) === 'under');
  check('pick: miss returns null', eng.pick(20, 20) === null);
  eng.camera.snapTo(320, 240);
  eng.addHitRegion({ id: 'se-room', x: 400, y: 300, w: 20, h: 20 });
  check('pick: camera offset applied', eng.pick(180, 140) === 'se-room');
  check('pick: cursor lookup', eng.cursorAt(180, 140) === 'pointer');
}

/* ================= demo world for the loop + frames ================= */
function doubleBed(k, x, y) {
  k.R(x + 4, y + 38, 84, 6, 'rgba(0,0,0,0.18)');
  k.R(x, y, 88, 12, '#6E452A'); k.OR(x, y, 88, 12);
  k.R(x + 2, y + 12, 84, 30, '#A9713A'); k.OR(x + 2, y + 12, 84, 30);
  k.R(x + 5, y + 15, 78, 24, '#FFF4E0');
  k.R(x + 38, y + 15, 45, 24, '#A970FF'); k.R(x + 38, y + 15, 45, 5, '#C39BFF');
}
function doubleDesk(k, x, y) {
  k.R(x + 2, y + 34, 124, 5, 'rgba(0,0,0,0.18)');
  k.R(x + 40, y, 48, 30, '#241335'); k.OR(x + 40, y, 48, 30);
  k.R(x + 43, y + 3, 42, 21, '#4CC9F0');
  k.R(x, y + 26, 128, 7, '#A9713A'); k.OR(x, y + 26, 128, 7);
  k.R(x + 4, y + 33, 6, 14, '#6E452A'); k.R(x + 118, y + 33, 6, 14, '#6E452A');
}
function doubleEasel(k, x, y) {
  k.R(x + 4, y + 2, 40, 34, '#5A3A22'); k.OR(x + 4, y + 2, 40, 34);
  k.R(x + 7, y + 5, 34, 28, '#FFF4E0'); k.OR(x + 7, y + 5, 34, 28);
  k.R(x + 8, y + 6, 32, 12, '#8ED8FF'); k.R(x + 8, y + 20, 32, 13, '#3E9B4F');
  k.R(x + 2, y + 34, 44, 5, '#5A3A22'); k.OR(x + 2, y + 34, 44, 5);
  k.R(x + 14, y + 39, 4, 20, '#6E452A'); k.R(x + 30, y + 39, 4, 20, '#6E452A');
}
function drawBeingDouble(ctx, sx, sy) {
  /* contact shadow on the floor plane at the ground line, then a
     simple violet body anchored at its feet (the study's law) */
  ctx.fillStyle = 'rgba(20,8,30,0.32)';
  ctx.beginPath(); ctx.ellipse(Math.round(sx), Math.round(sy) - 1, 12, 3, 0, 0, Math.PI * 2); ctx.fill();
  const k = PXH.kit(ctx);
  k.R(sx - 8, sy - 37, 16, 37, '#A970FF');
  k.R(sx - 6, sy - 48, 12, 11, '#F4C79B'); k.OR(sx - 6, sy - 48, 12, 11);
}
function drawCatDouble(ctx, sx, sy) {
  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  ctx.beginPath(); ctx.ellipse(Math.round(sx), Math.round(sy) - 1, 15, 3, 0, 0, Math.PI * 2); ctx.fill();
  const k = PXH.kit(ctx);
  k.R(sx - 10, sy - 14, 20, 13, '#E8933C'); k.OR(sx - 10, sy - 14, 20, 13);
  k.R(sx - 8, sy - 18, 4, 5, '#E8933C'); k.R(sx + 4, sy - 18, 4, 5, '#E8933C');
}
function demoWorld() {
  return {
    w: 640, h: 480,
    rooms: [
      { id: 'bedroom', name: 'BEDROOM', x: 16, y: 16, w: 208, h: 176, floor: 'plank', wall: '#F0DCE6' },
      { id: 'study', name: 'STUDY', x: 320, y: 16, w: 304, h: 192, floor: 'plank', wall: '#E9DFC6', wash: 'rgba(70,40,10,0.10)' },
      { id: 'kitchen', name: 'KITCHEN', x: 16, y: 288, w: 208, h: 160, floor: 'diamond', wall: '#FBEED3' },
      { id: 'living', name: 'LIVING ROOM', x: 320, y: 256, w: 176, h: 192, floor: 'plank', wall: '#F3E3C2' },
      { id: 'studio', name: 'STUDIO', x: 512, y: 256, w: 112, h: 192, floor: 'plank', wall: '#EFE4F2' }
    ],
    hall: { x: 240, y: 96, w: 64, h: 304 },
    doorways: [
      { x: 224, y: 96, w: 16, h: 32 }, { x: 304, y: 96, w: 16, h: 32 },
      { x: 224, y: 336, w: 16, h: 32 }, { x: 304, y: 336, w: 16, h: 32 },
      { x: 496, y: 320, w: 16, h: 32 }
    ],
    frontDoor: { x: 376, y: 394 },
    decals: [
      (k) => { /* living-room rug + meditation cushion */
        const ctx = k.ctx;
        ctx.fillStyle = '#6E45BE'; ctx.beginPath(); ctx.ellipse(408, 368, 52, 26, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#FF9A3C'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(408, 368, 52, 26, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#B03A5B'; ctx.beginPath(); ctx.ellipse(353, 405, 18, 8, 0, 0, Math.PI * 2); ctx.fill();
        k.R(254, 150, 36, 168, '#A62B25'); k.OR(254, 150, 36, 168); /* hall runner */
        k.R(258, 154, 28, 160, '#B03A5B');
      }
    ],
    windows: [{ x: 100, y: 20 }, { x: 470, y: 20 }],
    slots: [
      { x: 24, y: 17 }, { x: 64, y: 17 }, { x: 340, y: 17 },
      { x: 326, y: 258 }, { x: 384, y: 258 }, { x: 530, y: 258 }
    ],
    light: {
      lamps: [{ x: 599, y: 146, r: 30 }, { x: 272, y: 190, r: 26, alpha: 0.13 }],
      glows: [{ x: 552, y: 68, r: 34 }]
    }
  };
}
function buildDemo() {
  const view = new ShimCanvas(320, 240);
  const eng = new PXH.Engine(view, demoWorld());
  eng.addPiece({ id: 'bed', painter: doubleBed, x: 28, y: 44, w: 88, h: 44, base: 88 });
  eng.addPiece({ id: 'desk', painter: doubleDesk, x: 488, y: 52, w: 128, h: 47, base: 99 });
  eng.addPiece({ id: 'easel', painter: doubleEasel, x: 524, y: 327, w: 48, h: 60, base: 388 });
  const being = eng.addActor({ id: 'being', x: 340, y: 180, speed: 64, draw: drawBeingDouble });
  const cat = eng.addActor({ id: 'cat', x: 368, y: 432, draw: drawCatDouble });
  return { view, eng, being, cat };
}

/* ---- manual loop: 120 fixed steps, no rAF on this bench ---- */
{
  const { eng } = buildDemo();
  check('loop: start() without rAF returns false, does not throw', eng.start() === false && eng.running === false);
  let threw = null;
  try {
    for (let i = 0; i < 120; i++) { eng.step(PXH.STEP); if (i % 10 === 0) eng.render(); }
    eng.render();
  } catch (e) { threw = e; }
  check('loop: 120 manual steps + renders, no throw', !threw, threw && threw.message);
  check('loop: tSec advanced by steps only', near(eng.tSec, 2.0, 1e-9), 'tSec=' + eng.tSec);
  check('loop: stats populated', eng.stats.frames > 0 && eng.stats.piecesDrawn > 0 && eng.stats.actorsDrawn >= 1 && isFinite(eng.stats.avgFrameMs),
    JSON.stringify(eng.stats));
  console.log('  stats: lastFrameMs=' + eng.stats.lastFrameMs.toFixed(3) +
    ' avgFrameMs=' + eng.stats.avgFrameMs.toFixed(3) +
    ' piecesDrawn=' + eng.stats.piecesDrawn + ' actorsDrawn=' + eng.stats.actorsDrawn +
    ' (software rasterizer; a browser canvas will differ)');
}

/* ---- frames: NW / center / SE, being mid-walk, cat, hung slot ---- */
{
  const { view, eng, being } = buildDemo();
  /* a hung painting: a small sun canvas into slot 3 (living room wall) */
  const art = PXH.makeCanvas(24, 19), ak = PXH.kit(art.getContext('2d'));
  ak.R(0, 0, 24, 19, '#8ED8FF'); ak.R(17, 3, 4, 4, '#FFD93C');
  ak.R(0, 12, 24, 7, '#3E9B4F'); ak.R(0, 10, 24, 3, '#7BD88F');
  eng.setSlotArt(3, art);
  check('frames: slot art registered', eng.slotArt(3) === art);
  /* being mid-walk across the study floor */
  being.target = { x: 460, y: 180 };
  for (let i = 0; i < 30; i++) eng.step(PXH.STEP);
  check('frames: being is mid-walk', being.moving === true && being.x > 340 && being.x < 460, 'x=' + being.x);
  const framesDir = path.join(HERE, 'frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const shots = [['frame-nw.png', 0, 0], ['frame-center.png', 160, 120], ['frame-se.png', 320, 240]];
  for (const [name, cx, cy] of shots) {
    eng.camera.snapTo(cx, cy);
    eng.render();
    const png = encodePNG(view);
    fs.writeFileSync(path.join(framesDir, name), png);
    check('frames: wrote ' + name, png.length > 100 && png[0] === 137 && png[1] === 80, png.length + ' bytes');
  }
  /* groundedness probe on the center frame: the being's shadow row */
  eng.camera.snapTo(160, 120); eng.render();
  const sx = Math.round(being.x - 160), sy = Math.round(being.y - 120);
  /* the shadow ellipse (rx 12) extends past the body (half-width 8):
     sample it beside the feet, on the ground row, against bare floor
     further along the same row */
  const shadowPx = view.sample(sx + 10, sy - 1);
  const floorPx = view.sample(sx + 40, sy - 1);
  const lum = (p) => 0.3 * p[0] + 0.5 * p[1] + 0.2 * p[2];
  check('groundedness: shadow pixels sit at the ground line',
    shadowPx[3] === 255 && lum(shadowPx) < lum(floorPx) - 15,
    'shadow lum=' + lum(shadowPx).toFixed(1) + ' floor lum=' + lum(floorPx).toFixed(1) + ' at screen (' + sx + ',' + (sy - 1) + ')');
  const bodyPx = view.sample(sx, sy - 20);
  check('groundedness: body rises from the same ground point', pxEq(bodyPx, [0xA9, 0x70, 0xFF], 2), bodyPx.join(','));
}

/* ================= optional: real art files, when the lanes land them ================= */
{
  const artFiles = ['art-tiles.js', 'art-chars.js'].filter((f) => fs.existsSync(path.join(WEB, f)));
  if (!artFiles.length) {
    console.log('  optional art: art-tiles.js / art-chars.js not present in this worktree yet — battery ran on test doubles (by design).');
  } else {
    for (const f of artFiles) {
      try {
        const src = fs.readFileSync(path.join(WEB, f), 'utf8');
        const sandbox = { PXH, console, window: null };
        sandbox.window = sandbox; sandbox.globalThis = sandbox;
        vm.runInNewContext(src, sandbox, { filename: f });
        const registered = sandbox.PXH.artA ? Object.keys(sandbox.PXH.artA) : [];
        console.log('  optional art: loaded ' + f + '; PXH.artA keys: ' + (registered.join(', ') || '(none)'));
        check('optional art: ' + f + ' loads against the engine', true);
      } catch (e) {
        console.log('  optional art: ' + f + ' present but did not load in the shim context (' + e.message + ') — reported, not failed (sibling lane).');
      }
    }
  }
}

console.log('house-engine-smoke: ' + passed + ' passed, ' + failed + ' failed, ' + (passed + failed) + ' checks');
if (failures.length) { console.log('FAILURES:\n  ' + failures.join('\n  ')); process.exit(1); }
