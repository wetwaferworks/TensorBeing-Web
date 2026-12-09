/* =====================================================================
 * PIXEL HOUSE ENGINE (window.PXH) — the micro engine core.
 * Engine Crew A, PIXEL HOUSE ENGINE campaign, Tensor Beings.
 *
 * A data-driven 2D pixel-house renderer productionized from the art
 * study (web/art-study/index.html): one 320x240 viewport canvas looking
 * into a 640x480 world, a following camera, furniture pieces and actors
 * y-sorted together by base line, and baked light laid over the
 * finished frame. The engine knows layers and registries only; every
 * Tensor Beings specific (rooms, stations, the being, the cat) arrives
 * as data from the integration layer.
 *
 * THE SIX-STEP DRAW PIPELINE (JD's settled order, do not reorder):
 *   1. floor base      room shells: floors + wall strips
 *   2. floor decals    rugs, cushion, runner, paint drops
 *   3. doorways        doorway thresholds + the front door, above decals
 *   4. wall items      gallery frames + their artwork, windows, lamps
 *   5. pieces + actors y-sorted together by base line, composed per frame
 *   6. baked light     blitted over the finished frame
 * Layers 1-4 and the light are pre-rendered to offscreen WORLD canvases
 * once, and re-rendered only when invalidate(layer) marks them dirty
 * (render() repaints dirty layers before composing). Layer 5 is the
 * only per-frame work.
 *
 * REGISTRIES (all data; the integration layer owns the meaning):
 *   addPiece({id, cv, x, y, base})              a ready canvas piece
 *   addPiece({id, painter, x, y, w, h, base, ox, oy, arg})
 *        painter is fn(k, x, y, arg) or a string key into
 *        PXH.artA.PIECES (when the art lane has registered it);
 *        painter pieces are pre-rendered to their own canvas at
 *        registration. (x, y) is the piece canvas's top-left in world
 *        coords; base is the floor line it stands on (default y + h).
 *   addActor({id, x, y, draw(ctx, sx, sy, tSec), speed, onArrive})
 *        (x, y) is the actor's GROUND POINT in world coords; its sort
 *        base is y. draw receives the screen-space ground point.
 *        Motion: set actor.target = {x, y} (with actor.speed, px/s)
 *        or actor.vx / actor.vy. step() moves the actor, advancing
 *        actor.walkPhase by distance / 16 (the gait law: one full
 *        cycle per 16 px) and setting actor.facing from the dominant
 *        axis ('right'|'left'|'down'|'up'). Arrival at a target fires
 *        actor.onArrive exactly once. WHY an actor moves is the
 *        integration layer's business; HOW is the engine's.
 *   addDecal(painterFn | {paint(k, world)})     a layer-2 painter
 *   addWallItem({x, y, cv} | {paint(k, world)}) a layer-4 painter
 *   addHitRegion({id, x, y, w, h, cursor})      world-coords click
 *        region; engine.pick(cssX, cssY) returns the topmost (latest
 *        registered) matching id, or null.
 *   addUpdatable(fn(dt, tSec))                 called from step()
 *   setSlotArt(slotIndex, canvasOrNull)         hang art in a wall
 *        slot (world.slots[i]); pair with invalidate('walls').
 *
 * WORLD MODEL (constructor's second argument, all plain data):
 *   { w: 640, h: 480,
 *     rooms: [{id, x, y, w, h, wall, wash?, name, floor:'plank'|'diamond'}],
 *     hall: {x, y, w, h} | null,          (floor only; walls via rooms)
 *     doorways: [{x, y, w, h}],           (alias: gaps)
 *     frontDoor: {x, y, painter?} | null,
 *     decals: [painter...], wallItems: [item...],
 *     slots: [{x, y, w?, h?}],            (frames drawn in layer 4)
 *     windows: [{x, y, w?, h?}],          (layer-4 frames; also feed
 *                                          the light shafts if light
 *                                          does not override them)
 *     light: { windows: [{x,y,w,h,dx,dy,color?,alpha?}],
 *              lamps:   [{x, y, r, color?, alpha?}],
 *              glows:   [{x, y, r, color?, alpha?}] } }
 *   Any layer also accepts a full custom painter:
 *     world.layerPainters = { base|decals|doors|walls|light: fn(k, world, engine) }
 *   which runs AFTER the built-in painter for that layer.
 *
 * DETERMINISM: no Date.now() / Math.random() in step() or render();
 * animation time (engine.tSec) advances only through step(dt). The
 * single exception is the frame-cost clock (performance.now) that
 * fills engine.stats — it measures, it never draws.
 *
 * HEADLESS USE: with no requestAnimationFrame (test harness), the
 * engine still constructs; call step(dt) + render() by hand. Canvas
 * creation goes through PXH.makeCanvas, which uses the DOM when
 * present and PXH.setCanvasFactory(fn) when a harness supplies one.
 * ===================================================================== */
'use strict';
(function (root) {

/* ================= tiny canvas kit (study semantics, verbatim) ================= */
function makeCanvas(w, h) {
  if (typeof document !== 'undefined' && document.createElement) {
    var c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  }
  if (makeCanvas.factory) return makeCanvas.factory(w, h);
  throw new Error('PXH.makeCanvas: no DOM and no canvas factory; call PXH.setCanvasFactory(fn) first');
}
makeCanvas.factory = null;
function setCanvasFactory(fn) { makeCanvas.factory = fn; }

function shade(hex, f) {
  var n = parseInt(hex.slice(1), 16);
  var r = Math.min(255, Math.max(0, Math.round(((n >> 16) & 255) * f)));
  var gg = Math.min(255, Math.max(0, Math.round(((n >> 8) & 255) * f)));
  var b = Math.min(255, Math.max(0, Math.round((n & 255) * f)));
  return 'rgb(' + r + ',' + gg + ',' + b + ')';
}
function hash2(x, y) { var n = (x * 374761393 + y * 668265263) ^ 0x5bf03635; n = (n ^ (n >> 13)) * 1274126177; return ((n ^ (n >> 16)) >>> 0) / 4294967295; }
function drawMap(ctx, map, ox, oy, pal) {
  for (var y = 0; y < map.length; y++) { var row = map[y];
    for (var x = 0; x < row.length; x++) { var c = pal[row[x]];
      if (c) { ctx.fillStyle = c; ctx.fillRect(ox + x, oy + y, 1, 1); } } }
}
/* a draw context wrapper: R = filled rect, OR = umber outline, M = pixel map */
function kit(ctx) {
  return {
    ctx: ctx,
    R: function (x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); },
    OR: function (x, y, w, h) { ctx.strokeStyle = '#3A2318'; ctx.lineWidth = 1; ctx.strokeRect(x + .5, y + .5, w - 1, h - 1); },
    M: function (map, ox, oy, pal) { drawMap(ctx, map, ox, oy, pal); }
  };
}

/* ================= built-in layer painters (ported from the study) ================= */
function paintFloor(k, rx, ry, rw, rh, style) {
  var ctx = k.ctx;
  ctx.save(); ctx.beginPath(); ctx.rect(rx, ry, rw, rh); ctx.clip();
  if (style === 'diamond') {
    k.R(rx, ry, rw, rh, '#F7C59F');
    for (var ty = ry; ty < ry + rh; ty += 16) {
      for (var tx = rx; tx < rx + rw; tx += 16) {
        var alt = ((tx / 16 + ty / 16) % 2 === 0);
        if (alt) k.R(tx, ty, 16, 16, '#F9CEAC');
        ctx.strokeStyle = '#D97B4A'; ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(tx + 8, ty + 1.5); ctx.lineTo(tx + 14.5, ty + 8);
        ctx.lineTo(tx + 8, ty + 14.5); ctx.lineTo(tx + 1.5, ty + 8);
        ctx.closePath(); ctx.stroke();
        k.R(tx + 7, ty + 7, 2, 2, '#EFA96F');
      }
    }
  } else {
    k.R(rx, ry, rw, rh, '#9A5A30');
    for (var py = ry; py < ry + rh; py += 8) {
      var off = ((py / 8) % 2) * 16;
      for (var px = rx - 32 + off; px < rx + rw; px += 32) {
        var hv = hash2(px, py);
        k.R(px, py, 32, 8, hv > 0.66 ? '#A5663A' : hv > 0.33 ? '#9A5A30' : '#8F522B');
        k.R(px, py, 32, 1, '#B97A42');
        k.R(px, py + 7, 32, 1, '#6E3E1E');
        k.R(px + 4 + Math.floor(hv * 18), py + 3, 7, 1, '#8A4E26');
        k.R(px + 1, py + 1, 1, 1, '#4A2A10'); k.R(px + 30, py + 6, 1, 1, '#4A2A10');
      }
    }
    ctx.strokeStyle = '#4A2A10'; ctx.lineWidth = 1;
    for (var gy = ry; gy <= ry + rh; gy += 8) { ctx.beginPath(); ctx.moveTo(rx, gy + .5); ctx.lineTo(rx + rw, gy + .5); ctx.stroke(); }
  }
  ctx.restore();
}
function paintRoomShell(k, room) {
  paintFloor(k, room.x, room.y, room.w, room.h, room.floor || 'plank');
  if (room.wash) k.R(room.x, room.y + 36, room.w, room.h - 36, room.wash);
  k.R(room.x, room.y, room.w, 36, room.wall || '#F3E3C2');
  for (var wx = room.x + 8; wx < room.x + room.w - 4; wx += 16) {
    k.R(wx, room.y + 8, 1, 1, '#D9BE8E'); k.R(wx, room.y + 20, 1, 1, '#D9BE8E');
    k.R(wx + 4, room.y + 14, 2, 2, '#E3CC9E');
  }
  k.R(room.x, room.y + 32, room.w, 4, '#8A5A30');
  k.R(room.x, room.y + 32, room.w, 1, '#D09A55');
  k.R(room.x, room.y + 35, room.w, 1, '#3A2318');
  k.R(room.x, room.y + room.h - 4, room.w, 4, '#8A5A30');
  k.R(room.x, room.y + room.h - 4, room.w, 1, '#3A2318');
  if (room.name) {
    var ctx = k.ctx;
    ctx.font = 'bold 8px monospace'; ctx.fillStyle = 'rgba(58,35,24,0.38)';
    ctx.fillText(room.name, room.x + 8, room.y + room.h - 10);
  }
}
function paintWindowFrame(k, x, y, w, h) {
  w = w || 56; h = h || 28;
  k.R(x - 2, y - 2, w + 4, h + 4, '#8A5A30'); k.OR(x - 2, y - 2, w + 4, h + 4);
  k.R(x, y, w, h, '#BDEBFF');
  k.R(x, y, Math.round(w / 2), Math.round(h / 2), '#DFF6FF');
  k.R(x + w - 18, y + 5, 9, 9, '#FFD93C'); k.OR(x + w - 18, y + 5, 9, 9);
  k.R(x + 6, y + h - 11, 12, 3, '#FFFFFF'); k.R(x + 30, y + h - 8, 14, 3, '#FFFFFF');
  k.R(x + Math.round(w / 2) - 2, y, 4, h, '#8A5A30'); k.R(x, y + Math.round(h / 2) - 2, w, 4, '#8A5A30');
  k.R(x - 4, y + h, w + 8, 4, '#6E452A'); k.OR(x - 4, y + h, w + 8, 4);
}
function paintSlotFrame(k, x, y, w, h, art) {
  k.R(x, y, w, h, '#5A3A22'); k.OR(x, y, w, h);
  k.R(x + 3, y + 3, w - 6, h - 6, '#241335'); k.OR(x + 3, y + 3, w - 6, h - 6);
  if (art) k.ctx.drawImage(art, 0, 0, art.width, art.height, x + 4, y + 4, w - 8, h - 8);
  else { /* an empty frame, paper blank, awaiting work */
    k.R(x + 4, y + 4, w - 8, h - 8, '#FFF4E0');
    var ctx = k.ctx; ctx.strokeStyle = '#E3CC9E'; ctx.lineWidth = 1;
    ctx.strokeRect(x + 6.5, y + 6.5, w - 13, h - 13);
  }
}
function paintFrontDoorDefault(k, x, y) {
  k.R(x - 3, y - 3, 38, 52, '#8A5A30'); k.OR(x - 3, y - 3, 38, 52);
  k.R(x, y, 32, 46, '#6E452A'); k.OR(x, y, 32, 46);
  k.R(x + 5, y + 5, 22, 15, '#5B3822'); k.OR(x + 5, y + 5, 22, 15);
  k.R(x + 5, y + 25, 22, 15, '#5B3822'); k.OR(x + 5, y + 25, 22, 15);
  k.R(x + 24, y + 21, 4, 4, '#FFD93C'); k.OR(x + 24, y + 21, 4, 4);
  k.R(x - 5, y + 47, 42, 6, '#B03A5B'); k.OR(x - 5, y + 47, 42, 6);
  k.R(x - 5, y + 49, 42, 1, '#D96C86');
}
function hexRgb(hex) {
  var n = parseInt(hex.slice(1), 16);
  return [ (n >> 16) & 255, (n >> 8) & 255, n & 255 ];
}

/* ================= camera ================= */
function Camera(world, viewW, viewH) {
  this.world = world; this.viewW = viewW; this.viewH = viewH;
  this.x = 0; this.y = 0;
  this.free = false;        /* watch / pan mode: follow() stands down */
  this.target = null;       /* {x, y} world point, or an actor */
}
Camera.prototype.maxX = function () { return Math.max(0, this.world.w - this.viewW); };
Camera.prototype.maxY = function () { return Math.max(0, this.world.h - this.viewH); };
Camera.prototype.clamp = function () {
  this.x = Math.max(0, Math.min(this.maxX(), this.x));
  this.y = Math.max(0, Math.min(this.maxY(), this.y));
};
Camera.prototype.snapTo = function (x, y) { this.x = x; this.y = y; this.clamp(); };
Camera.prototype.panBy = function (dx, dy) { this.x += dx; this.y += dy; this.clamp(); };
Camera.prototype.setFree = function (free) { this.free = !!free; };
Camera.prototype.follow = function (target, dt) {
  if (this.free || !target) return;
  var tx = Math.max(0, Math.min(this.maxX(), target.x - this.viewW / 2));
  var ty = Math.max(0, Math.min(this.maxY(), target.y - this.viewH / 2));
  var f = Math.min(1, (dt || 0) * 3.2);   /* the study's pan rate */
  if (f <= 0) { this.x = tx; this.y = ty; return; }
  this.x += (tx - this.x) * f;
  this.y += (ty - this.y) * f;
  this.clamp();
};

/* ================= engine ================= */
var STEP = 1 / 60;
function Engine(canvas, world) {
  if (!canvas || !world) throw new Error('PXH.Engine: (canvas, world) required');
  this.canvas = canvas;
  this.ctx = canvas.getContext('2d');
  if (this.ctx && 'imageSmoothingEnabled' in this.ctx) this.ctx.imageSmoothingEnabled = false;
  this.world = world;
  this.viewW = canvas.width || 320;
  this.viewH = canvas.height || 240;
  this.camera = new Camera(world, this.viewW, this.viewH);
  this.tSec = 0;
  this.pieces = [];       /* {id, cv, x, y, w, h, base} */
  this.actors = [];       /* {id, x, y, draw, ...} */
  this.hitRegions = [];   /* {id, x, y, w, h, cursor} */
  this.updatables = [];   /* fn(dt, tSec) */
  this.decals = (world.decals || []).slice();
  this.wallItems = (world.wallItems || []).slice();
  this.slots = (world.slots || []).map(function (s) {
    return { x: s.x, y: s.y, w: s.w || 32, h: s.h || 27, art: s.art || null };
  });
  this.stats = { lastFrameMs: 0, avgFrameMs: 0, piecesDrawn: 0, actorsDrawn: 0, frames: 0 };
  this._acc = 0; this._lastTs = null; this._rafId = null; this.running = false;
  /* static layers, world-sized */
  var W = world.w, H = world.h;
  this.layers = {};
  var names = ['base', 'decals', 'doors', 'walls', 'light'];
  for (var i = 0; i < names.length; i++) {
    var cv = makeCanvas(W, H);
    this.layers[names[i]] = { cv: cv, ctx: cv.getContext('2d'), dirty: true };
  }
  if (world.pieces) { var self = this; world.pieces.forEach(function (p) { self.addPiece(p); }); }
  if (world.actors) { var self2 = this; world.actors.forEach(function (a) { self2.addActor(a); }); }
  if (world.hitRegions) { var self3 = this; world.hitRegions.forEach(function (r) { self3.addHitRegion(r); }); }
}

/* ---------- registries ---------- */
Engine.prototype.addPiece = function (spec) {
  var cv = spec.cv || null;
  if (!cv) {
    var painter = spec.painter;
    if (typeof painter === 'string') {
      var artA = (typeof PXH !== 'undefined' && PXH.artA) || root.PXH && root.PXH.artA;
      painter = artA && artA.PIECES ? artA.PIECES[painter] : null;
      if (!painter) throw new Error('PXH.Engine.addPiece: no PXH.artA.PIECES entry "' + spec.painter + '"');
    }
    if (typeof painter !== 'function') throw new Error('PXH.Engine.addPiece: piece needs cv or painter');
    cv = makeCanvas(spec.w, spec.h);
    painter(kit(cv.getContext('2d')), spec.ox || 0, spec.oy || 0, spec.arg);
  }
  var piece = {
    id: spec.id || null, cv: cv, x: spec.x || 0, y: spec.y || 0,
    w: cv.width, h: cv.height,
    base: (spec.base != null ? spec.base : (spec.y || 0) + cv.height)
  };
  this.pieces.push(piece);
  return piece;
};
Engine.prototype.removePiece = function (id) {
  this.pieces = this.pieces.filter(function (p) { return p.id !== id; });
};
Engine.prototype.addActor = function (spec) {
  var actor = {
    id: spec.id || null,
    x: spec.x || 0, y: spec.y || 0,
    vx: spec.vx || 0, vy: spec.vy || 0,
    target: spec.target || null,
    speed: spec.speed != null ? spec.speed : 48,
    walkPhase: spec.walkPhase || 0,
    facing: spec.facing || 'down',
    moving: false,
    draw: spec.draw, onArrive: spec.onArrive || null,
    data: spec.data || null
  };
  if (typeof actor.draw !== 'function') throw new Error('PXH.Engine.addActor: draw(ctx, sx, sy, tSec) required');
  this.actors.push(actor);
  return actor;
};
Engine.prototype.removeActor = function (id) {
  this.actors = this.actors.filter(function (a) { return a.id !== id; });
};
Engine.prototype.actor = function (id) {
  for (var i = 0; i < this.actors.length; i++) if (this.actors[i].id === id) return this.actors[i];
  return null;
};
Engine.prototype.addDecal = function (painter) { this.decals.push(painter); this.invalidate('decals'); };
Engine.prototype.addWallItem = function (item) { this.wallItems.push(item); this.invalidate('walls'); };
Engine.prototype.addHitRegion = function (spec) {
  var region = { id: spec.id, x: spec.x || 0, y: spec.y || 0, w: spec.w || 0, h: spec.h || 0, cursor: spec.cursor || 'pointer' };
  this.hitRegions.push(region);
  return region;
};
Engine.prototype.removeHitRegion = function (id) {
  this.hitRegions = this.hitRegions.filter(function (r) { return r.id !== id; });
};
Engine.prototype.addUpdatable = function (fn) { this.updatables.push(fn); };
Engine.prototype.setSlotArt = function (slotIndex, canvasOrNull) {
  var slot = this.slots[slotIndex];
  if (!slot) throw new Error('PXH.Engine.setSlotArt: no slot ' + slotIndex);
  slot.art = canvasOrNull || null;
  /* the caller pairs this with invalidate('walls'); we mark it too so
     a forgotten invalidate cannot leave a stale wall */
  this.invalidate('walls');
};
Engine.prototype.slotArt = function (slotIndex) {
  var slot = this.slots[slotIndex];
  return slot ? slot.art : null;
};

/* ---------- picking: CSS px -> backing px -> world px ---------- */
Engine.prototype.pick = function (cssX, cssY) {
  var rect = (typeof this.canvas.getBoundingClientRect === 'function')
    ? this.canvas.getBoundingClientRect()
    : { left: 0, top: 0, width: this.canvas.width, height: this.canvas.height };
  var bx = (cssX - rect.left) * (this.canvas.width / (rect.width || this.canvas.width));
  var by = (cssY - rect.top) * (this.canvas.height / (rect.height || this.canvas.height));
  var wx = bx + this.camera.x, wy = by + this.camera.y;
  for (var i = this.hitRegions.length - 1; i >= 0; i--) {
    var r = this.hitRegions[i];
    if (wx >= r.x && wx < r.x + r.w && wy >= r.y && wy < r.y + r.h) return r.id;
  }
  return null;
};
Engine.prototype.cursorAt = function (cssX, cssY) {
  var id = this.pick(cssX, cssY);
  if (id == null) return '';
  for (var i = this.hitRegions.length - 1; i >= 0; i--) if (this.hitRegions[i].id === id) return this.hitRegions[i].cursor;
  return '';
};

/* ---------- static layers ---------- */
Engine.prototype.invalidate = function (layer) {
  if (!layer) { for (var k in this.layers) this.layers[k].dirty = true; return; }
  if (!this.layers[layer]) throw new Error('PXH.Engine.invalidate: unknown layer "' + layer + '"');
  this.layers[layer].dirty = true;
};
Engine.prototype._layerPainter = function (name) {
  var lp = this.world.layerPainters;
  return lp && typeof lp[name] === 'function' ? lp[name] : null;
};
Engine.prototype._paintBase = function () {
  var L = this.layers.base, k = kit(L.ctx), world = this.world;
  L.ctx.clearRect(0, 0, world.w, world.h);
  k.R(0, 0, world.w, world.h, '#170B24');   /* the dark outside the house */
  var blocks = (world.rooms || []).concat(world.hall ? [world.hall] : []);
  blocks.forEach(function (b) { k.R(b.x - 5, b.y - 1, b.w + 14, b.h + 14, 'rgba(0,0,0,0.35)'); });
  blocks.forEach(function (b) {
    k.R(b.x - 7, b.y - 7, b.w + 14, b.h + 14, '#9A5A30');
    k.R(b.x - 7, b.y - 7, b.w + 14, 3, '#D09A55');
    k.R(b.x - 7, b.y + b.h + 4, b.w + 14, 3, '#54351D');
    k.OR(b.x - 7, b.y - 7, b.w + 14, b.h + 14);
  });
  (world.rooms || []).forEach(function (room) { paintRoomShell(k, room); });
  if (world.hall) paintFloor(k, world.hall.x, world.hall.y, world.hall.w, world.hall.h, world.hall.floor || 'plank');
  var custom = this._layerPainter('base'); if (custom) custom(k, world, this);
  L.dirty = false;
};
Engine.prototype._paintDecals = function () {
  var L = this.layers.decals, k = kit(L.ctx), world = this.world;
  L.ctx.clearRect(0, 0, world.w, world.h);
  this.decals.forEach(function (d) {
    if (typeof d === 'function') d(k, world);
    else if (d && typeof d.paint === 'function') d.paint(k, world);
  });
  var custom = this._layerPainter('decals'); if (custom) custom(k, world, this);
  L.dirty = false;
};
Engine.prototype._paintDoors = function () {
  var L = this.layers.doors, k = kit(L.ctx), world = this.world;
  L.ctx.clearRect(0, 0, world.w, world.h);
  var gaps = world.doorways || world.gaps || [];
  gaps.forEach(function (gp) {
    k.R(gp.x, gp.y, gp.w, gp.h, '#B97A42');
    k.R(gp.x, gp.y, gp.w, 2, '#6E3E1E'); k.R(gp.x, gp.y + gp.h - 2, gp.w, 2, '#6E3E1E');
    if (gp.w < gp.h) { k.R(gp.x, gp.y, 2, gp.h, '#6E3E1E'); k.R(gp.x + gp.w - 2, gp.y, 2, gp.h, '#6E3E1E'); }
  });
  if (world.frontDoor) {
    var fd = world.frontDoor;
    if (typeof fd.painter === 'function') fd.painter(k, fd.x, fd.y);
    else paintFrontDoorDefault(k, fd.x, fd.y);
  }
  var custom = this._layerPainter('doors'); if (custom) custom(k, world, this);
  L.dirty = false;
};
Engine.prototype._paintWalls = function () {
  var L = this.layers.walls, k = kit(L.ctx), world = this.world, self = this;
  L.ctx.clearRect(0, 0, world.w, world.h);
  (world.windows || []).forEach(function (win) { paintWindowFrame(k, win.x, win.y, win.w, win.h); });
  this.slots.forEach(function (slot) { paintSlotFrame(k, slot.x, slot.y, slot.w, slot.h, slot.art); });
  this.wallItems.forEach(function (item) {
    if (typeof item === 'function') item(k, world);
    else if (item && item.cv) L.ctx.drawImage(item.cv, item.x || 0, item.y || 0);
    else if (item && typeof item.paint === 'function') item.paint(k, world);
  });
  var custom = this._layerPainter('walls'); if (custom) custom(k, world, self);
  L.dirty = false;
};
Engine.prototype._paintLight = function () {
  var L = this.layers.light, ctx = L.ctx, world = this.world;
  ctx.clearRect(0, 0, world.w, world.h);
  var light = world.light || {};
  var windows = light.windows || (world.windows || []).map(function (win) {
    return { x: win.x, y: win.y, w: win.w || 56, h: win.h || 28, dx: 16, dy: 68 };
  });
  windows.forEach(function (win) {
    var rgb = hexRgb(win.color || '#FFD93C');
    ctx.fillStyle = 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + (win.alpha != null ? win.alpha : 0.10) + ')';
    var dx = win.dx != null ? win.dx : 16, dy = win.dy != null ? win.dy : 68;
    var y0 = win.y + (win.h || 28) - 6;
    ctx.beginPath();
    ctx.moveTo(win.x + 6, y0); ctx.lineTo(win.x + (win.w || 56) - 6, y0);
    ctx.lineTo(win.x + (win.w || 56) - 6 + dx, y0 + dy); ctx.lineTo(win.x + 6 + dx, y0 + dy);
    ctx.closePath(); ctx.fill();
  });
  function pool(p, defaultColor, defaultAlpha) {
    var rgb = hexRgb(p.color || defaultColor);
    var a = p.alpha != null ? p.alpha : defaultAlpha;
    var g = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, p.r);
    g.addColorStop(0, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + a + ')');
    g.addColorStop(1, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
  }
  (light.lamps || []).forEach(function (p) { pool(p, '#FFD93C', 0.20); });
  (light.glows || []).forEach(function (p) { pool(p, '#4CC9F0', 0.10); });
  var custom = this._layerPainter('light'); if (custom) custom(kit(ctx), world, this);
  L.dirty = false;
};
Engine.prototype._ensureLayers = function () {
  if (this.layers.base.dirty) this._paintBase();
  if (this.layers.decals.dirty) this._paintDecals();
  if (this.layers.doors.dirty) this._paintDoors();
  if (this.layers.walls.dirty) this._paintWalls();
  if (this.layers.light.dirty) this._paintLight();
};

/* ---------- simulation step (fixed dt from the loop; any dt by hand) ---------- */
Engine.prototype.step = function (dt) {
  this.tSec += dt;
  for (var i = 0; i < this.updatables.length; i++) this.updatables[i](dt, this.tSec);
  for (var j = 0; j < this.actors.length; j++) this._stepActor(this.actors[j], dt);
  if (this.camera.target) this.camera.follow(this.camera.target, dt);
};
Engine.prototype._stepActor = function (actor, dt) {
  var dx = 0, dy = 0, dist = 0, arrived = false;
  if (actor.target) {
    dx = actor.target.x - actor.x; dy = actor.target.y - actor.y;
    dist = Math.hypot(dx, dy);
    if (dist < 0.001) { arrived = true; }
    else {
      var stepLen = Math.min(dist, actor.speed * dt);
      actor.x += dx / dist * stepLen; actor.y += dy / dist * stepLen;
      actor.walkPhase += stepLen / 16;   /* the gait law */
      actor.moving = true;
      actor.facing = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
      if (stepLen >= dist) arrived = true;
    }
    if (arrived) {
      actor.x = actor.target.x; actor.y = actor.target.y;
      actor.target = null; actor.moving = false;
      if (typeof actor.onArrive === 'function') actor.onArrive(actor);
    }
  } else if (actor.vx || actor.vy) {
    var vx = actor.vx, vy = actor.vy;
    actor.x += vx * dt; actor.y += vy * dt;
    var vdist = Math.hypot(vx, vy) * dt;
    actor.walkPhase += vdist / 16;
    actor.moving = true;
    actor.facing = Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? 'right' : 'left') : (vy > 0 ? 'down' : 'up');
  } else {
    actor.moving = false;
  }
};

/* ---------- render: a pure function of current state ---------- */
Engine.prototype.render = function () {
  this._ensureLayers();
  /* frame cost is measured around the layer 1-4 + light blits and the
     layer-5 compose only (the brief's definition); static layer
     repaints on invalidate are one-time costs, not per-frame costs */
  var t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
  var ctx = this.ctx, cam = this.camera;
  var cx = Math.round(cam.x), cy = Math.round(cam.y);
  var names = ['base', 'decals', 'doors', 'walls'];
  for (var i = 0; i < names.length; i++) {
    ctx.drawImage(this.layers[names[i]].cv, cx, cy, this.viewW, this.viewH, 0, 0, this.viewW, this.viewH);
  }
  /* layer 5: pieces + actors, one list, y-sorted by base line */
  var drawList = [];
  var piecesDrawn = 0, actorsDrawn = 0, p, a;
  for (i = 0; i < this.pieces.length; i++) {
    p = this.pieces[i];
    if (p.x + p.w < cx || p.x > cx + this.viewW || p.y + p.h < cy || p.y > cy + this.viewH) continue;
    drawList.push({ base: p.base, piece: p });
  }
  for (i = 0; i < this.actors.length; i++) {
    a = this.actors[i];
    if (a.x < cx - 64 || a.x > cx + this.viewW + 64 || a.y < cy - 64 || a.y > cy + this.viewH + 64) continue;
    drawList.push({ base: a.y, actor: a });
  }
  drawList.sort(function (m, n) { return m.base - n.base; });
  for (i = 0; i < drawList.length; i++) {
    var d = drawList[i];
    if (d.piece) { ctx.drawImage(d.piece.cv, Math.round(d.piece.x - cx), Math.round(d.piece.y - cy)); piecesDrawn++; }
    else { d.actor.draw(ctx, d.actor.x - cx, d.actor.y - cy, this.tSec); actorsDrawn++; }
  }
  /* layer 6: baked light over the finished frame */
  ctx.drawImage(this.layers.light.cv, cx, cy, this.viewW, this.viewH, 0, 0, this.viewW, this.viewH);
  if (t0) {
    var ms = performance.now() - t0;
    this.stats.lastFrameMs = ms;
    this.stats.avgFrameMs = this.stats.frames === 0 ? ms : this.stats.avgFrameMs * 0.9 + ms * 0.1;
  }
  this.stats.piecesDrawn = piecesDrawn;
  this.stats.actorsDrawn = actorsDrawn;
  this.stats.frames++;
};

/* ---------- fixed-step loop (rAF when available; inert otherwise) ---------- */
Engine.prototype.start = function () {
  if (this.running) return true;
  if (typeof requestAnimationFrame !== 'function') return false;
  this.running = true; this._lastTs = null;
  var self = this;
  var tick = function (ts) {
    if (!self.running) return;
    if (self._lastTs == null) self._lastTs = ts;
    var elapsed = Math.min(0.25, Math.max(0, (ts - self._lastTs) / 1000));
    self._lastTs = ts;
    self._acc += elapsed;
    while (self._acc >= STEP) { self.step(STEP); self._acc -= STEP; }
    self.render();
    self._rafId = requestAnimationFrame(tick);
  };
  this._rafId = requestAnimationFrame(tick);
  return true;
};
Engine.prototype.stop = function () {
  this.running = false;
  if (typeof cancelAnimationFrame === 'function' && this._rafId != null) cancelAnimationFrame(this._rafId);
  this._rafId = null;
};

/* ================= exports ================= */
/* The art lanes load BEFORE this file in the page (index.html:
 * art-tiles.js, art-chars.js, then house-engine.js) and register
 * PXH.artA / PXH.chars onto the shared window.PXH object. This
 * block must ADOPT those registrations, never clobber them:
 * replacing root.PXH wholesale here once left the live page with
 * artA null (no furniture pieces, no decals, Miso and JD undrawn)
 * while every battery, which injects this file first, stayed
 * green. Merge: keep whatever the earlier lanes registered, then
 * lay the engine's own exports over it. */
var priorPXH = root.PXH || {};
var PXH = {
  kit: kit, makeCanvas: makeCanvas, setCanvasFactory: setCanvasFactory,
  shade: shade, hash2: hash2, drawMap: drawMap,
  Engine: Engine, Camera: Camera,
  STEP: STEP,
  artA: priorPXH.artA || null   /* the art lane registers {PIECES, ...} here when it lands */
};
for (var priorKey in priorPXH) {
  if (Object.prototype.hasOwnProperty.call(priorPXH, priorKey) && !(priorKey in PXH)) {
    PXH[priorKey] = priorPXH[priorKey];
  }
}
root.PXH = PXH;
if (typeof module !== 'undefined' && module.exports) module.exports = PXH;

})(typeof window !== 'undefined' ? window : globalThis);
