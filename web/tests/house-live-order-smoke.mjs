/* house-live-order-smoke.mjs — regression battery for the house
 * presentation defects JD reported on the live site (2026-12-09):
 * (1) no furniture anywhere in the live house, (2) the being standing
 * idle while Miso's "mrrp" floated ownerless, (3) the being's speech
 * caption not over its head, (4) room-to-room travel teleporting
 * instead of walking the route at the stroll.
 *
 * The divergence this battery pins first: it injects the PXH modules
 * in INDEX.HTML'S ORDER (art-tiles, art-chars, house-engine), the
 * order a real browser executes them, where house-visual.mjs injects
 * engine-first. Everything else mirrors house-visual.mjs: the real
 * page via the shared harness, the real engine and art lanes, the
 * production scene buildHouse() builds. The rasterizer shim below is
 * copied verbatim from house-visual.mjs.
 *
 * Run: node web/tests/house-live-order-smoke.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadApp, makeChecker, sleep } from './harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, '..');
const check = makeChecker('house live order');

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
    this._w = w; this._h = h;
    this.data = new Uint8ClampedArray(w * h * 4);
    this._ctx = new ShimCtx(this);
    this.cssW = w; this.cssH = h;   /* battery may widen these to simulate CSS scaling */
  }
  /* width/height as accessors: assigning them reallocates the pixel
   * buffer, as a real canvas does (the page's art renderer resizes
   * canvases after creating them). */
  get width() { return this._w; }
  set width(v) { v = Math.max(1, Math.round(v) || 1); if (v !== this._w) { this._w = v; this.data = new Uint8ClampedArray(this._w * this._h * 4); } }
  get height() { return this._h; }
  set height(v) { v = Math.max(1, Math.round(v) || 1); if (v !== this._h) { this._h = v; this.data = new Uint8ClampedArray(this._w * this._h * 4); } }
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


/* ================= the production scene, driven (PAGE order) ================= */
const app = await loadApp();
const { ctx } = app;
app.pinEmotions();
ctx.state.cat = Object.assign(ctx.defaultCat(), { hunger: 20, litter: 10, happiness: 80 });

/* Inject the PXH modules in INDEX.HTML'S ORDER — art-tiles,
 * art-chars, house-engine — the order a visitor's browser runs
 * them. (house-visual.mjs injects engine-first; that difference is
 * the divergence under test.) */
for (const f of ['art-tiles.js', 'art-chars.js', 'house-engine.js']) {
  vm.runInContext(fs.readFileSync(path.join(WEB, f), 'utf8'), ctx, { filename: f });
}
const PXH = (ctx.window && ctx.window.PXH) || ctx.PXH;
check(!!PXH && !!PXH.Engine, 'page order: the engine registered');
check(!!PXH.artA && !!PXH.artA.PIECES,
  'page order: PXH.artA (furniture, decals) survived house-engine.js loading after the art lanes');
check(!!PXH.chars,
  'page order: PXH.chars (Miso, JD) survived house-engine.js loading after the art lanes');
PXH.setCanvasFactory((w, h) => new ShimCanvas(w, h));

const doc = ctx.document;
const origCreateElement = doc.createElement.bind(doc);
doc.createElement = function (tag) {
  if (String(tag).toLowerCase() === 'canvas') return new ShimCanvas(300, 150);
  return origCreateElement(tag);
};
ctx.bodyOff = null; ctx.bodyOffCtx = null;
ctx.mirrorOff = null; ctx.mirrorOffCtx = null;
ctx.beingCv = null;

const view = new ShimCanvas(320, 240);
const viewEl = doc.getElementById('houseCanvas');
check(!!viewEl, 'scene: #houseCanvas exists in the page');
viewEl.width = 320; viewEl.height = 240;
viewEl.getContext = function () { return view.getContext(); };
viewEl.getBoundingClientRect = function () { return { left: 0, top: 0, right: 320, bottom: 240, width: 320, height: 240 }; };

check(ctx.buildHouse() === true && ctx.house.available === true && !!ctx.house.engine,
  'build: buildHouse() constructs the engine from production data');
const eng = ctx.house.engine;
check(!!eng.actor('being') && !!eng.actor('miso'), 'build: being and Miso are engine actors');

/* ---- Defect 1: the furniture layer exists in a fresh session ---- */
check(eng.pieces.length >= 15,
  'furniture: placement records registered as engine pieces in a fresh session (' + eng.pieces.length + ' pieces)');
check(ctx.house.propIds.length === eng.pieces.length,
  'furniture: every registered piece is on the house record (' + ctx.house.propIds.length + ')');

function safeBody() { /* in the broken live-order world a compose step can throw; the page's own loop would log and carry on */
  if (ctx.bodyDraw) { try { ctx.bodyDraw(); } catch (e) { /* compose unavailable in this world state */ } }
}
async function drive(frames) {
  for (let i = 0; i < frames; i++) {
    eng.step(1 / 60);
    safeBody();
    await sleep(12);
  }
  eng.render();
}
function countInRect(x0, y0, x1, y1, pred) {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (pred(view.sample(x, y))) n++;
  return n;
}
const isSofaGold = (px) => px[3] > 200 && px[0] > 200 && px[1] > 130 && px[1] < 195 && px[2] > 30 && px[2] < 110;
const isRunnerMagenta = (px) => px[3] > 200 && px[0] > 150 && px[1] < 95 && px[2] > 60 && px[2] < 150;
const isGinger = (px) => px[3] > 200 && px[0] > 180 && px[1] > 100 && px[1] < 180 && px[2] < 110;
function snap(x, y) { eng.camera.setFree(true); eng.camera.snapTo(x, y); eng.render(); }

/* The home view: the camera the follow-cam settles on for the rug. */
await drive(5);
snap(160, 197);
{
  const gold = countInRect(258 - 160, 252 - 197, 258 - 160 + 84, 252 - 197 + 42, isSofaGold);
  check(gold > 200, 'frame home: the sofa gold shows in the home view (' + gold + ' px)');
  /* The violet home rug is painted first, then the hall runner
   * over it (the production scene's own layering, same in the
   * campaign frames): the decal layer's witness at the being's
   * feet is the runner's magenta beside the being. */
  const runner = countInRect(320 - 160 - 55, 317 - 197 - 20, 320 - 160 - 15, 317 - 197 + 20, isRunnerMagenta);
  check(runner > 150, 'frame home: the runner decal shows at the being’s feet (' + runner + ' px)');
  const framePath = path.join(HERE, 'frames', 'frame-live-home.png');
  fs.mkdirSync(path.join(HERE, 'frames'), { recursive: true });
  fs.writeFileSync(framePath, encodePNG(view));
}

/* Miso's frame: she is DRAWN, not just present in the state panel. */
snap(160, 240);
{
  const m = eng.actor('miso');
  const mx = Math.round(m.x - 160), my = Math.round(m.y - 240);
  const ginger = countInRect(mx - 22, my - 26, mx + 22, my + 2, isGinger);
  check(ginger > 20, 'frame miso: Miso is drawn at her corner (' + ginger + ' ginger px at world '
    + Math.round(m.x) + ',' + Math.round(m.y) + ')');
  fs.writeFileSync(path.join(HERE, 'frames', 'frame-live-miso.png'), encodePNG(view));
}

/* ---- Defect 3: captions anchor over the actor's head, in the
 * camera's viewport, and follow the actor as it moves ---- */
function pct(el, prop) { return parseFloat((el.style[prop] || '0').replace('%', '')); }
function impliedLift(el, actor) {
  /* the .actorcap CSS anchors the element's bottom at its top% line */
  const anchorScreenY = pct(el, 'top') / 100 * 240;
  return actor.y - (anchorScreenY + eng.camera.y);
}
{
  const cap = doc.getElementById('beingCaption');
  const b = eng.actor('being');
  ctx.showCaption('Pondering: whether to feed the cat now');
  const expLeft = (b.x - eng.camera.x) / 320 * 100;
  check(Math.abs(pct(cap, 'left') - expLeft) <= 3.5,
    'caption: the being caption centers on the being in the viewport (left '
    + pct(cap, 'left').toFixed(1) + '% vs expected ' + expLeft.toFixed(1) + '%)');
  const lift = impliedLift(cap, b);
  check(lift >= 40 && lift <= 72,
    'caption: the being caption floats over its head (anchor ' + lift.toFixed(0) + ' px above the ground point)');
  /* follow: walk the actor east; the caption must track it */
  const left0 = pct(cap, 'left');
  b.target = { x: 470, y: 317 }; b.speed = 120;
  for (let i = 0; i < 40; i++) { eng.step(1 / 60); safeBody(); }
  const expLeft2 = (b.x - eng.camera.x) / 320 * 100;
  check(pct(cap, 'left') > left0 + 8 && Math.abs(pct(cap, 'left') - expLeft2) <= 3.5,
    'caption: the being caption follows the actor as it walks (left '
    + left0.toFixed(1) + '% -> ' + pct(cap, 'left').toFixed(1) + '%, actor at ' + expLeft2.toFixed(1) + '%)');
  ctx.hideCaption();
  b.target = null; b.x = 320; b.y = 317;
  ctx.house.beingPos = { x: 320, y: 317 };
  ctx.beingPlace = 'home';
}

/* ---- Defect 2 (voice): Miso's caption anchors over MISO ---- */
{
  const cap = doc.getElementById('catCaption');
  const m = eng.actor('miso');
  ctx.catSay('mrrp?', 2000);
  const expLeft = (m.x - eng.camera.x) / 320 * 100;
  check(Math.abs(pct(cap, 'left') - expLeft) <= 3.5,
    'caption: Miso’s caption centers on Miso in the viewport (left '
    + pct(cap, 'left').toFixed(1) + '% vs expected ' + expLeft.toFixed(1) + '%)');
  const lift = impliedLift(cap, m);
  check(lift >= 22 && lift <= 50,
    'caption: Miso’s caption floats over her head (anchor ' + lift.toFixed(0) + ' px above her ground point)');
  cap.hidden = true;
}

/* ---- Defect 4: a cross-room journey WALKS the route ----
 * Home (Living Room) to the cat bowl (Kitchen): the doorway route,
 * sampled every engine step. No single-step snap; the actor passes
 * the doorway; the gait advances by the 16px law; arrival is real. */
{
  eng.camera.setFree(false);
  eng.camera.target = eng.actor('being');
  const b = eng.actor('being');
  const startPhase = b.walkPhase;
  /* Sample inside the engine's own fixed step (an updatable runs
   * once per step, however many steps a slow frame catches up):
   * a "single-step jump" is measured at the engine's granularity,
   * which is what a viewer sees frame to frame. */
  const samples = [];
  let maxStep = 0, maxSpeed = 0, prev = { x: b.x, y: b.y }, collecting = true;
  eng.addUpdatable(function () {
    if (!collecting) return;
    samples.push({ x: b.x, y: b.y });
    maxStep = Math.max(maxStep, Math.hypot(b.x - prev.x, b.y - prev.y));
    maxSpeed = Math.max(maxSpeed, b.speed || 0);
    prev = { x: b.x, y: b.y };
  });
  let arrived = false;
  ctx.travelTo('catbowl', () => { arrived = true; });
  let guard = 0;
  while (!arrived && guard < 3000) {
    eng.step(1 / 60);
    safeBody();
    guard++;
    await sleep(5); /* the leg chain runs on real timers; pace the loop near real time */
  }
  collecting = false;
  check(arrived && ctx.beingPlace === 'catbowl', 'travel: the being arrived at the cat bowl');
  check(samples.length >= 20,
    'travel: the journey occupied real steps, not a snap (' + samples.length + ' engine steps)');
  check(maxStep <= 12,
    'travel: no single-step jump (max step ' + maxStep.toFixed(1) + ' px; one step at the fastest sanctioned glide is 4 px)');
  check(maxSpeed <= 260,
    'travel: no leg ever runs faster than the brisk glide (top speed ' + maxSpeed.toFixed(0) + ' px/s; the stroll is 48)');
  const door = { x: 67.2 * 6.4, y: 87.5 * 4.8 };
  const doorDist = Math.min(...samples.map((s) => Math.hypot(s.x - door.x, s.y - door.y)));
  check(doorDist <= 30, 'travel: the route passed through the living-to-kitchen doorway (closest ' + doorDist.toFixed(0) + ' px)');
  const pathLen = Math.hypot(door.x - 320, door.y - 317) + Math.hypot(480 - door.x, 422.4 - door.y);
  check(b.walkPhase - startPhase >= (pathLen / 16) * 0.6,
    'travel: the gait advanced by the 16px law (walkPhase +' + (b.walkPhase - startPhase).toFixed(1)
    + ' cycles over ~' + pathLen.toFixed(0) + ' px)');
  check(Math.hypot(b.x - 480, b.y - 422.4) <= 3,
    'travel: the actor stands at the bowl anchor (' + b.x.toFixed(0) + ',' + b.y.toFixed(0) + ')');
  eng.render();
  fs.writeFileSync(path.join(HERE, 'frames', 'frame-live-kitchen.png'), encodePNG(view));
}

process.exit(check.finish() ? 0 : 1);
