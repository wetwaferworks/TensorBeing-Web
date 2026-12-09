// Art Crew A smoke test: loads web/art-tiles.js with a recording
// 2D-context stub and a local fallback kit (same semantics as the
// study's kit), asserts every required export exists, every PIECES
// entry has sane w/h/base, and paints every piece and every
// production room shell without throwing.
// Run: node web/tests/art-a-smoke.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', 'art-tiles.js'), 'utf8');

let checks = 0;
function ok(cond, msg) {
  checks++;
  if (!cond) throw new Error('FAIL: ' + msg);
}

/* ---- recording 2D context stub ---- */
function makeCtx() {
  const calls = [];
  const grad = { addColorStop() {} };
  return {
    calls,
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
    fillRect(x, y, w, h) { calls.push(['fillRect', x, y, w, h]); },
    strokeRect(x, y, w, h) { calls.push(['strokeRect', x, y, w, h]); },
    fillText(t, x, y) { calls.push(['fillText', t, x, y]); },
    drawImage(...a) { calls.push(['drawImage', ...a]); },
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    rect() {}, clip() {}, save() {}, restore() {}, clearRect() {},
    fill() { calls.push(['fill']); }, stroke() { calls.push(['stroke']); },
    ellipse(...a) { calls.push(['ellipse', ...a]); },
    createRadialGradient() { return grad; },
    createLinearGradient() { return grad; },
  };
}
function makeCanvas(w, h) {
  const c = { width: w, height: h, _ctx: null };
  c.getContext = () => (c._ctx ||= makeCtx());
  return c;
}
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.max(0, Math.round(((n >> 16) & 255) * f)));
  const g = Math.min(255, Math.max(0, Math.round(((n >> 8) & 255) * f)));
  const b = Math.min(255, Math.max(0, Math.round((n & 255) * f)));
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}
function hash2(x, y) {
  let n = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}
function drawMap(ctx, map, ox, oy, pal) {
  for (let y = 0; y < map.length; y++) {
    const row = map[y];
    for (let x = 0; x < row.length; x++) {
      const c = pal[row[x]];
      if (c) { ctx.fillStyle = c; ctx.fillRect(ox + x, oy + y, 1, 1); }
    }
  }
}
function kit(ctx) {
  return {
    ctx,
    R(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); },
    OR(x, y, w, h) { ctx.strokeStyle = '#3A2318'; ctx.lineWidth = 1; ctx.strokeRect(x + .5, y + .5, w - 1, h - 1); },
    M(map, ox, oy, pal) { drawMap(ctx, map, ox, oy, pal); },
  };
}

/* ---- load art-tiles.js against a window global carrying PXH ---- */
const PXH = { makeCanvas, shade, hash2, kit };
globalThis.window = { PXH };
new Function(src)();
const artA = PXH.artA;
ok(artA, 'PXH.artA registered');

/* ---- required function exports ---- */
const fns = ['paintFloor', 'paintRoomShell', 'paintOutside', 'paintRunner',
  'paintWallLamp', 'paintStaircase', 'paintWindow', 'paintFrontDoor',
  'paintFrame', 'paintRug', 'paintBedroomRug', 'paintKitchenRunner',
  'paintCushion', 'paintDrops'];
for (const f of fns) ok(typeof artA[f] === 'function', 'export ' + f);

/* ---- MIRROR_GLASS ---- */
const mg = artA.MIRROR_GLASS;
ok(mg && mg.dx >= 0 && mg.dy >= 0 && mg.w > 0 && mg.h > 0, 'MIRROR_GLASS sane');
ok(mg.dx + mg.w <= artA.PIECES.mirror.w && mg.dy + mg.h <= artA.PIECES.mirror.h,
  'MIRROR_GLASS inside mirror piece');

/* ---- PIECES inventory ---- */
const required = ['bed', 'dresser', 'plant', 'bookshelf', 'computerDesk',
  'contemplateDesk', 'kitchenCounter', 'pantry', 'kitchenTable', 'fridge',
  'mirror', 'fishTank', 'closet', 'supplyShelf', 'easelMain',
  'smallEaselBlank', 'smallEaselWip', 'sofa', 'chair', 'kitchenStove',
  'catBed', 'litterBox', 'scratchPost', 'toyBox', 'bowls'];
ok(artA.PIECES && typeof artA.PIECES === 'object', 'PIECES exists');
for (const id of required) {
  const p = artA.PIECES[id];
  ok(p, 'piece ' + id + ' exists');
  ok(Number.isFinite(p.w) && p.w > 0, id + ' w');
  ok(Number.isFinite(p.h) && p.h > 0, id + ' h');
  ok(Number.isFinite(p.base) && p.base >= 0 && p.base <= p.h, id + ' base in [0,h]');
  ok(typeof p.paint === 'function', id + ' paint is function');
}

/* ---- paint every piece (bed with and without live colors) ---- */
for (const [id, p] of Object.entries(artA.PIECES)) {
  const cv = makeCanvas(p.w, p.h);
  const k = kit(cv.getContext('2d'));
  p.paint(k);
  ok(cv.getContext('2d').calls.length > 0, id + ' painted something');
  if (id === 'bed') {
    const cv2 = makeCanvas(p.w, p.h);
    p.paint(kit(cv2.getContext('2d')), { blanket: '#A970FF', pillow: '#FFF9EE' });
    ok(cv2.getContext('2d').calls.length > 0, 'bed painted with live colors');
  }
}

/* ---- room shells: the six production rooms ---- */
const rooms = [
  { id: 'bedroom',    x: 0,   y: 0,   w: 215, h: 300, wall: '#F0DCE6', name: 'BEDROOM',    floor: 'plank' },
  { id: 'living',     x: 215, y: 0,   w: 215, h: 480, wall: '#F3E3C2', name: 'LIVING ROOM', floor: 'plank' },
  { id: 'study',      x: 430, y: 0,   w: 210, h: 270, wall: '#E9DFC6', name: 'STUDY',       floor: 'plank', wash: 'rgba(70,40,10,0.10)' },
  { id: 'art studio', x: 0,   y: 300, w: 215, h: 180, wall: '#EFE4F2', name: 'STUDIO',      floor: 'plank' },
  { id: 'meditation', x: 430, y: 270, w: 210, h: 110, wall: '#D8CCB4', name: 'MEDITATION',  floor: 'plank', wash: 'rgba(40,24,60,0.16)' },
  { id: 'kitchen',    x: 430, y: 380, w: 210, h: 100, wall: '#FBEED3', name: 'KITCHEN',     floor: 'diamond' },
];
{
  const cv = makeCanvas(640, 480);
  const k = kit(cv.getContext('2d'));
  artA.paintOutside(k);
  ok(cv.getContext('2d').calls.length > 0, 'paintOutside painted');
  for (const room of rooms) {
    const before = cv.getContext('2d').calls.length;
    artA.paintRoomShell(k, room);
    ok(cv.getContext('2d').calls.length > before, 'shell painted: ' + room.id);
  }
  artA.paintFloor(k, 0, 0, 64, 64, 'plank');
  artA.paintFloor(k, 0, 0, 64, 64, 'diamond');
  ok(true, 'paintFloor both styles');
}

/* ---- decals, runner, lamps, stairs, window, door, frames ---- */
{
  const cv = makeCanvas(640, 480);
  const k = kit(cv.getContext('2d'));
  artA.paintRunner(k, 323, 60, 36, 340);
  artA.paintWallLamp(k, 219, 120); artA.paintWallLamp(k, 413, 120);
  artA.paintStaircase(k, 362, 438);
  artA.paintWindow(k, 40, 20);
  artA.paintFrontDoor(k, 240, 420);
  artA.paintRug(k, 322, 240);
  artA.paintBedroomRug(k, 107, 180);
  artA.paintKitchenRunner(k);
  artA.paintCushion(k, 300, 430);
  artA.paintDrops(k, 30, 420);
  artA.paintFrame(k, 10, 10, 40, 32, null);            // blank paper
  artA.paintFrame(k, 60, 10, 40, 32, makeCanvas(30, 22)); // with art
  ok(cv.getContext('2d').calls.length > 0, 'decals/extras painted');
  const draws = cv.getContext('2d').calls.filter(c => c[0] === 'drawImage');
  ok(draws.length === 1, 'paintFrame blitted art canvas exactly once');
}

console.log('art-a-smoke: PASS (' + checks + ' checks)');
