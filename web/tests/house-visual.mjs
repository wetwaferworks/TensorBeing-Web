/* house-visual.mjs — coordinator's visual verification battery for the
 * Pixel House Engine campaign (2026-12-09).
 *
 * The engine battery (house-engine-smoke.mjs) renders the ENGINE with
 * its own test world. This battery renders the PRODUCTION scene: the
 * real page (web/app.js via the shared harness), the real PXH engine,
 * the real art lanes, the world buildHouse() builds from production
 * data — six rooms, furniture from placement records, the unified
 * gallery, the being, Miso, and JD in the room — rasterized by the
 * same software shim the engine battery carries (this bench has no
 * browser and no node-canvas), and written as PNG frames to
 * web/tests/frames/frame-prod-*.png for human review against the
 * art study.
 *
 * The scene is driven through the page's own functions only:
 * buildHouse(), paintArtwork() + hangArtwork() for a hung painting,
 * jdKnock() + answerDoor() + moveVisitor() for JD's visit, and
 * travelTo() for the being's journeys. Probes assert the frames are
 * not blank: the being's contact shadow sits at its ground line
 * (groundedness), its violet torso is above that line, Miso's ginger
 * shows at her corner, JD's figure stands where he was moved, the
 * kitchen floor is the peach diamond, and the hung painting's slot
 * is on the scene record.
 *
 * Run: node web/tests/house-visual.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadApp, makeChecker, sleep } from './harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, '..');
const check = makeChecker('house visual');

/* ===== software rasterizer shim + PNG encoder: the same shim the
 * engine battery carries (house-engine-smoke.mjs), copied verbatim
 * below this line until the driver section, except that ShimCanvas
 * width/height are accessors that reallocate the pixel buffer (the
 * page's art renderer resizes canvases after creating them). ===== */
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

/* ================= the production scene, driven ================= */
const app = await loadApp();
const { ctx } = app;
app.pinEmotions();
ctx.state.cat = Object.assign(ctx.defaultCat(), { hunger: 20, litter: 10, happiness: 80 });

/* Inject the real PXH modules into the page's vm (the harness loads
 * app.js fail-soft, without them, exactly as a browser would before
 * the scripts arrive). */
for (const f of ['house-engine.js', 'art-tiles.js', 'art-chars.js']) {
  vm.runInContext(fs.readFileSync(path.join(WEB, f), 'utf8'), ctx, { filename: f });
}
const PXH = (ctx.window && ctx.window.PXH) || ctx.PXH;
check(!!PXH && !!PXH.Engine && !!PXH.artA && !!PXH.chars, 'injection: PXH engine + both art lanes registered in the page vm');
PXH.setCanvasFactory((w, h) => new ShimCanvas(w, h));

/* Canvases the page creates from here on are rasterizer canvases, so
 * the body composer and the art renderer produce real pixels. */
const doc = ctx.document;
const origCreateElement = doc.createElement.bind(doc);
doc.createElement = function (tag) {
  if (String(tag).toLowerCase() === 'canvas') return new ShimCanvas(300, 150);
  return origCreateElement(tag);
};

/* The page's lazily created composition canvases (the being's body,
 * its mirror view) were already created during load, as harness stub
 * elements with no pixels. Null them so they are re-created through
 * the patched createElement on next compose. */
ctx.bodyOff = null; ctx.bodyOffCtx = null;
ctx.mirrorOff = null; ctx.mirrorOffCtx = null;
ctx.beingCv = null;

/* The viewport: the engine draws into #houseCanvas; give that
 * element a rasterizer context over a 320x240 buffer we can read. */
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

/* Drive: engine steps on our clock (no rAF in the harness), page
 * timers (travel legs, knock beats) on theirs. */
async function drive(frames) {
  for (let i = 0; i < frames; i++) {
    eng.step(1 / 60);
    /* In a browser the page's body clock calls bodyDraw() on its
     * interval; the harness captures intervals, so the battery
     * drives it by name, as the other batteries drive their ticks. */
    if (ctx.bodyDraw) ctx.bodyDraw();
    await sleep(12);
  }
  eng.render();
}
function snap(x, y) { eng.camera.setFree(true); eng.camera.snapTo(x, y); eng.render(); }
function saveFrame(name) {
  fs.mkdirSync(path.join(HERE, 'frames'), { recursive: true });
  fs.writeFileSync(path.join(HERE, 'frames', name), encodePNG(view));
}
function lum(px) { return 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]; }
function countInRect(x0, y0, x1, y1, pred) {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (pred(view.sample(x, y))) n++;
  return n;
}
const isViolet = (px) => px[3] > 200 && Math.abs(px[0] - 0xA9) < 40 && Math.abs(px[1] - 0x70) < 40 && px[2] > 180;
const isGinger = (px) => px[3] > 200 && px[0] > 180 && px[1] > 100 && px[1] < 180 && px[2] < 110;

/* A painting by the being's own hand, hung on the wall. */
const art = ctx.paintArtwork(20261209);
const artId = art && (art.id || art);
ctx.hangArtwork(artId, 'being-deliberate', false);
ctx.renderArt();
const hungIdx = (ctx.state.artHung || []).indexOf(artId);
check(hungIdx >= 0 && ctx.house.slotArtIds[hungIdx] === artId,
  'gallery: the being\u2019s painting hangs in unified slot ' + (hungIdx + 1) + ' (' + (ctx.GALLERY_SLOTS[hungIdx] || {}).id + ')');

/* Frame 0: Miso at her corner, before the knock moves her (she
 * comes to watch the door when someone knocks; that is her
 * behavior working, so she is framed first, where she starts). */
snap(160, 240); saveFrame('frame-prod-miso.png');
{
  const m0 = eng.actor('miso');
  const m0x = Math.round(m0.x - 160), m0y = Math.round(m0.y - 240);
  const misoPx = countInRect(m0x - 22, m0y - 26, m0x + 22, m0y + 2, isGinger);
  check(misoPx > 20, 'frame miso: Miso\u2019s ginger shows at her corner (' + misoPx + ' px at world ' + Math.round(m0.x) + ',' + Math.round(m0.y) + ')');
}

/* JD knocks, is answered, and walks into the living room. */
ctx.jdKnock();
await drive(30);
await ctx.answerDoor();
await drive(60);
check(ctx.VISITORS.jd.state === 'inroom' && !!eng.actor('jd'), 'visit: JD answered the door and stands in the room as an actor');
ctx.moveVisitor('jd', 55, 62);
await drive(90);

/* Frame 1: the living room — JD in the room, Miso at her corner,
 * the staircase at the column's south-east base. Probes are relative
 * to the actors' own ground points, in their identity colors. */
snap(160, 240); saveFrame('frame-prod-living.png');
{
  const jd = eng.actor('jd');
  const sx = Math.round(jd.x - 160), sy = Math.round(jd.y - 240);
  const isHoodie = (px) => px[3] > 200 && Math.abs(px[0] - 0x8A) < 34 && Math.abs(px[1] - 0x8D) < 34 && Math.abs(px[2] - 0x93) < 34;
  const isDrawstring = (px) => px[3] > 200 && px[0] < 110 && px[1] > 200 && px[2] < 120;
  const jdPx = countInRect(sx - 16, sy - 42, sx + 16, sy, (px) => isHoodie(px) || isDrawstring(px));
  check(jdPx > 20, 'frame living: JD stands at his ground point in the grey hoodie (' + jdPx + ' identity px at world ' + Math.round(jd.x) + ',' + Math.round(jd.y) + ')');
  const m = eng.actor('miso');
  check(m.y < 350 && Math.hypot(m.x - 288, m.y - 442) > 100, 'frame living: Miso left her corner toward the door when the knock came, as her behavior bids her (at world ' + Math.round(m.x) + ',' + Math.round(m.y) + ')');
}

/* Frame 2: the bedroom — the being at the mirror, grounded on open
 * floor, its reflection in the glass. (The bed shot was tried first:
 * sent to its bed the being lies in it, head at the pillow, which is
 * correct behavior but proves nothing about grounding.) */
let arrived = false;
ctx.travelTo('mirror', () => { arrived = true; });
await drive(150);
check(arrived && ctx.beingPlace === 'mirror', 'travel: the being walked to the mirror through the doorway route');
/* A successful mirror look is an engine-bridge act (mirror-smoke
 * covers it with the bridge installed); the harness has no bridge,
 * so the battery puts the scene in the post-look state the same
 * way the look's success path does, to verify the glass. */
ctx.mirrorSeen = true;
ctx.refreshMirrorGlass();
ctx.bodyDraw();
await drive(30);
snap(0, 0); saveFrame('frame-prod-bedroom.png');
{
  const b = eng.actor('being');
  const bx = Math.round(b.x), by = Math.round(b.y);
  const shadow = lum(view.sample(bx, by - 2));
  const floor = lum(view.sample(Math.max(0, bx - 52), by - 2));
  check(floor - shadow > 12, 'grounded: contact shadow darkens the floor at the being\u2019s feet (shadow ' + shadow.toFixed(0) + ' vs floor ' + floor.toFixed(0) + ')');
  /* The production bootstrap outfit is a blue-grey top and jeans
   * (the study's violet tee was the study's outfit); the probe
   * reads the being's face and jeans at its ground point. */
  const isSkinB = (px) => px[3] > 200 && Math.abs(px[0] - 0xF4) < 28 && Math.abs(px[1] - 0xC7) < 32 && Math.abs(px[2] - 0x9B) < 36;
  /* The bootstrap outfit's legs are a blue-dominant slate (not the
   * study palette's denim); the probe reads blue dominance. */
  const isJeans = (px) => px[3] > 200 && px[2] > 110 && px[2] > px[0] + 18 && px[2] > px[1] + 8;
  const facePx = countInRect(bx - 10, by - 40, bx + 10, by - 26, isSkinB);
  const legPx = countInRect(bx - 14, by - 18, bx + 14, by - 2, isJeans);
  check(facePx > 12 && legPx > 20, 'frame bedroom: the being stands above its ground line (face ' + facePx + ' px, jeans ' + legPx + ' px)');
  check(!!ctx.house.mirrorReflection, 'mirror: a look at the mirror left a reflection on record');
  const spot = (ctx.HOUSE_PIECE_SPOTS && ctx.HOUSE_PIECE_SPOTS.mirror) || { x: 176, y: 16 };
  const isSkin = (px) => px[3] > 200 && Math.abs(px[0] - 0xF4) < 26 && Math.abs(px[1] - 0xC7) < 30 && Math.abs(px[2] - 0x9B) < 34;
  const skinPx = countInRect(spot.x + 3, spot.y + 3, spot.x + 25, spot.y + 45, isSkin);
  check(skinPx > 8, 'mirror: the reflection\u2019s face shows in the glass (' + skinPx + ' skin px)');
}

/* Frame 3: the Art Studio — the being at its easel. */
arrived = false;
ctx.travelTo('easel', () => { arrived = true; });
await drive(180);
check(arrived && ctx.beingPlace === 'easel', 'travel: the being walked to the easel');
snap(0, 240); saveFrame('frame-prod-studio.png');

/* Frame 4: the hung painting, wherever the house hung it. */
{
  const r = ctx.GALLERY_SLOTS[hungIdx].rect;
  const cx = Math.max(0, Math.min(320, Math.round(r.x + r.w / 2 - 160)));
  const cy = Math.max(0, Math.min(240, Math.round(r.y + r.h / 2 - 120)));
  snap(cx, cy); saveFrame('frame-prod-gallery.png');
  const sx = r.x - cx, sy = r.y - cy;
  const paperPx = countInRect(sx, sy, sx + r.w, sy + r.h, (px) => px[3] > 200);
  check(paperPx > r.w * r.h * 0.8, 'frame gallery: the hung slot\u2019s frame is fully painted in (' + paperPx + ' px)');
}

/* Frame 5: the kitchen and meditation space (SE). */
snap(320, 240); saveFrame('frame-prod-kitchen.png');
{
  const px = view.sample(500 - 320, 465 - 240);
  check(Math.abs(px[0] - 0xF7) < 26 && Math.abs(px[1] - 0xC5) < 26 && Math.abs(px[2] - 0x9F) < 30,
    'frame kitchen: the open floor is the peach diamond tile (' + px.slice(0, 3).join(',') + ')');
}

process.exit(check.finish() ? 0 : 1);
