#!/usr/bin/env node
/* art-b-smoke.mjs — Art Crew B (characters) smoke battery.
 *
 * Loads web/art-chars.js standalone, with a recording 2D-context
 * stub and a tiny local fallback kit (PXH.kit / PXH.makeCanvas /
 * PXH.shade, the study's semantics) — the same kit Engine Crew A's
 * house-engine.js provides in production.
 *
 * Asserts: composeJD returns a 32x48 canvas for every pose /
 * facing / frame 0..3; drawJD and drawMiso run without throwing
 * (Miso for all 11 behaviors at several tSec values); expressionFor
 * is pure and returns defined variants for extreme emotion
 * vectors; slotMotif returns cached 32x27 canvases for kinds 0..6.
 *
 * Run: node web/tests/art-b-smoke.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(DIR, '..', 'art-chars.js'), 'utf8');

let pass = 0, total = 0;
function check(cond, label) {
  total++;
  if (cond) { pass++; console.log('  ok   ' + label); }
  else console.log('  FAIL ' + label);
}

/* ---- recording 2D-context stub + local fallback kit ---- */
function makeCtx(canvas) {
  const calls = [];
  return {
    canvas, calls,
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
    fillRect(x, y, w, h) { calls.push(['fillRect', x, y, w, h, this.fillStyle]); },
    strokeRect(x, y, w, h) { calls.push(['strokeRect', x, y, w, h]); },
    clearRect(x, y, w, h) { calls.push(['clearRect', x, y, w, h]); },
    beginPath() { calls.push(['beginPath']); },
    ellipse(x, y, rx, ry) { calls.push(['ellipse', x, y, rx, ry]); },
    fill() { calls.push(['fill', this.fillStyle]); },
    stroke() { calls.push(['stroke']); },
    moveTo() {}, lineTo() {}, closePath() {},
    save() { calls.push(['save']); }, restore() { calls.push(['restore']); },
    translate(x, y) { calls.push(['translate', x, y]); },
    scale(x, y) { calls.push(['scale', x, y]); },
    drawImage(img, x, y) { calls.push(['drawImage', img && img.width, img && img.height, x, y]); },
    fillText(t, x, y) { calls.push(['fillText', t, x, y]); },
  };
}
function makeCanvas(w, h) {
  const cv = { width: w, height: h, _ctx: null };
  cv._ctx = makeCtx(cv);
  cv.getContext = () => cv._ctx;
  return cv;
}
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v) => Math.min(255, Math.max(0, Math.round(v * f)));
  return 'rgb(' + c((n >> 16) & 255) + ',' + c((n >> 8) & 255) + ',' + c(n & 255) + ')';
}
function drawMap(ctx, map, ox, oy, pal) {
  for (let y = 0; y < map.length; y++) for (let x = 0; x < map[y].length; x++) {
    const c = pal[map[y][x]];
    if (c) { ctx.fillStyle = c; ctx.fillRect(ox + x, oy + y, 1, 1); }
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

globalThis.window = globalThis;
globalThis.PXH = { kit, makeCanvas, shade };
vm.runInThisContext(SRC, { filename: 'art-chars.js' });
const chars = globalThis.PXH.chars;
check(!!chars, 'PXH.chars is registered');
check(['composeJD', 'drawJD', 'drawMiso', 'expressionFor', 'slotMotif'].every((k) => typeof chars[k] === 'function'),
  'exports: composeJD, drawJD, drawMiso, expressionFor, slotMotif are all functions');

/* ---- composeJD: every pose / facing / frame 0..3 ---- */
for (const pose of ['idle', 'walk', 'sit']) {
  for (const facing of ['down', 'up', 'left', 'right']) {
    for (let frame = 0; frame < 4; frame++) {
      let cv = null, err = null;
      try { cv = chars.composeJD(pose, facing, frame); } catch (e) { err = e; }
      check(!err && cv && cv.width === 32 && cv.height === 48,
        'composeJD(' + pose + ',' + facing + ',' + frame + ') returns a 32x48 canvas');
      if (cv) check(cv._ctx.calls.some((c) => c[0] === 'fillRect'),
        'composeJD(' + pose + ',' + facing + ',' + frame + ') actually draws pixels');
    }
  }
}
/* JD's identity marks land on the front canvas: neon + gold */
{
  const cv = chars.composeJD('idle', 'down', 0);
  const styles = new Set(cv._ctx.calls.filter((c) => c[0] === 'fillRect').map((c) => c[5]));
  check(styles.has('#39FF4A'), 'composeJD front: neon-green drawstrings are drawn (#39FF4A)');
  check(styles.has('#FFD93C'), 'composeJD front: the gold JD nameplate is drawn (#FFD93C)');
  check(styles.has('#8A8D93'), 'composeJD front: the hoodie is grey (#8A8D93)');
}

/* ---- drawJD: no throw, shadow + blit, every facing ---- */
for (const facing of ['down', 'up', 'left', 'right']) {
  const ctx = makeCtx(null);
  let err = null;
  try { chars.drawJD(ctx, 100, 80, 'walk', facing, 0); } catch (e) { err = e; }
  check(!err && ctx.calls.some((c) => c[0] === 'ellipse') && ctx.calls.some((c) => c[0] === 'drawImage'),
    'drawJD walk/' + facing + ': contact shadow (ellipse) + sprite blit, no throw');
}

/* ---- drawMiso: all 11 behaviors, several tSec values ---- */
const BEHAVIORS = ['sit', 'nap', 'walk', 'scamper', 'zoomies', 'groom', 'knead', 'hide', 'purr', 'leap', 'watch'];
for (const b of BEHAVIORS) {
  for (const t of [0, 0.37, 1.5, 4.2, 9.9]) {
    const ctx = makeCtx(null);
    let err = null;
    try { chars.drawMiso(ctx, 60, 50, b, t); } catch (e) { err = e; }
    check(!err && ctx.calls.some((c) => c[0] === 'fillRect'),
      'drawMiso(' + b + ', t=' + t + ') draws without throwing');
  }
  const ctx = makeCtx(null);
  chars.drawMiso(ctx, 60, 50, b, 1.25);
  check(ctx.calls.some((c) => c[0] === 'ellipse'), 'drawMiso(' + b + '): her contact shadow is drawn');
}
/* determinism: same (behavior, tSec) -> identical recorded calls */
{
  const a = makeCtx(null), b2 = makeCtx(null);
  chars.drawMiso(a, 60, 50, 'zoomies', 2.5);
  chars.drawMiso(b2, 60, 50, 'zoomies', 2.5);
  check(JSON.stringify(a.calls) === JSON.stringify(b2.calls), 'drawMiso is deterministic in (behavior, tSec)');
}

/* ---- expressionFor: purity + defined variants on extremes ---- */
const EMOTIONS = ['Adoration','Admiration','Aesthetic Appreciation','Amusement','Anger','Anxiety','Awe','Awkwardness','Boredom','Calmness','Confusion','Contempt','Craving','Disappointment','Disgust','Empathic Pain','Entrancement','Envy','Excitement','Fear','Guilt','Horror','Interest','Joy','Nostalgia','Pride','Relief','Romance','Sadness','Satisfaction','Sexual Desire','Surprise','Sympathy','Triumph'];
check(EMOTIONS.length === 34, 'fixture: the emotion list has 34 names');
function vec(fill, spikes) {
  const o = {};
  EMOTIONS.forEach((n) => { o[n] = fill; });
  Object.assign(o, spikes || {});
  return o;
}
function pureCase(label, input, wantEyes, wantMouth) {
  const before = JSON.stringify(input);
  const r = chars.expressionFor(input);
  check(JSON.stringify(input) === before, 'expressionFor pure: ' + label + ' (input unchanged)');
  check(chars.EYE_VARIANTS.includes(r.eyes) && chars.MOUTH_VARIANTS.includes(r.mouth),
    'expressionFor defined variants: ' + label + ' -> ' + r.eyes + '/' + r.mouth);
  if (wantEyes) check(r.eyes === wantEyes && r.mouth === wantMouth,
    'expressionFor mapping: ' + label + ' -> ' + wantEyes + '/' + wantMouth);
}
pureCase('all-zero', vec(0), 'open', 'soft');
pureCase('all-255', vec(255), 'open', 'open');
pureCase('Fear spike', vec(0, { Fear: 255 }), 'open', 'open');
pureCase('Anger spike', vec(0, { Anger: 255 }), 'narrow', 'flat');
pureCase('Joy spike', vec(0, { Joy: 255 }), 'bright', 'smile');
pureCase('Calmness spike', vec(0, { Calmness: 255 }), 'calm', 'soft');
pureCase('Sadness spike', vec(0, { Sadness: 255 }), 'narrow', 'small');
pureCase('Boredom spike', vec(0, { Boredom: 255 }), 'closed', 'flat');
pureCase('Interest spike', vec(0, { Interest: 255 }), 'bright', 'small');
pureCase('empty object', {}, 'open', 'soft');
pureCase('null input', null, 'open', 'soft');
{
  const r1 = chars.expressionFor(vec(0, { Joy: 200 }));
  const r2 = chars.expressionFor(vec(0, { Joy: 200 }));
  check(r1 !== r2 && r1.eyes === r2.eyes && r1.mouth === r2.mouth,
    'expressionFor: fresh result object each call, same values');
}

/* ---- slotMotif: kinds 0..6, 32x27, cached ---- */
for (let kind = 0; kind <= 6; kind++) {
  const cv = chars.slotMotif(kind);
  check(cv && cv.width === 32 && cv.height === 27, 'slotMotif(' + kind + ') returns a 32x27 canvas');
  check(cv._ctx.calls.some((c) => c[0] === 'fillRect'), 'slotMotif(' + kind + ') actually draws');
  check(chars.slotMotif(kind) === cv, 'slotMotif(' + kind + ') is cached (same canvas on second call)');
}

console.log('\nart-b smoke: ' + pass + '/' + total + ' checks passed');
process.exit(pass === total ? 0 : 1);
