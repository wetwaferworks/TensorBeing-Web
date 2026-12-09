/* Gallery unification battery (Pixel House Engine integration,
 * Crew B): artstudio.js's SLOT_TABLE (the page mirror of art.c's
 * 15-slot registry) is the single page source, and app.js's
 * GALLERY_SLOTS is a derivation from it: same 15 entries, same
 * order (scene index + 1 == engine slot number), room keys mapped
 * (living-room -> living, studio -> art), kinds preserved, final
 * counts Living Room 3, Bedroom 2, Study 2, Art Studio 4 (2 wall +
 * 2 easels), Kitchen 2, Meditation Space 2. Old 14-slot saves
 * remap by slot identity on load; the two prop display easels
 * fold in as the studio-easel slot records.
 *
 * Run: node web/tests/gallery-unification-smoke.mjs
 */
import { createRequire } from 'node:module';
import { loadApp, makeChecker } from './harness.mjs';

const require = createRequire(import.meta.url);
const A = require('../artstudio.js');

const app = await loadApp();
const { ctx } = app;
const check = makeChecker('gallery unification smoke');

/* ---- registry equality across app.js and artstudio.js ---- */
check(A.SLOT_TABLE.length === 15 && ctx.GALLERY_SLOTS.length === 15
  && ctx.GALLERY_SLOT_COUNT === 15,
  'registry: 15 slots on both sides of the page (art.c PCHIE_ART_SLOTS=15 is the hard constraint)');
check(ctx.GALLERY_SLOTS.every((sl, i) => sl.id === A.SLOT_TABLE[i].id),
  'registry: GALLERY_SLOTS ids equal SLOT_TABLE ids entry for entry, in order (scene index + 1 == engine slot number)');
check(ctx.GALLERY_SLOTS.every((sl, i) => sl.kind === A.SLOT_TABLE[i].kind),
  'registry: kinds preserved through the derivation (wall | display-easel)');
check(JSON.stringify(ctx.GALLERY_SLOT_FALLBACK) === JSON.stringify(A.SLOT_TABLE),
  'registry: the harness fallback mirror is byte-identical to artstudio.js SLOT_TABLE');
ctx.SLOT_TABLE = A.SLOT_TABLE;
check(JSON.stringify(ctx.deriveGallerySlots()) === JSON.stringify(ctx.GALLERY_SLOTS),
  'registry: deriving from the real SLOT_TABLE (injected) reproduces GALLERY_SLOTS exactly');
delete ctx.SLOT_TABLE;

/* ---- room mapping and final counts ---- */
const roomKey = { 'living-room': 'living', 'studio': 'art' };
check(ctx.GALLERY_SLOTS.every((sl, i) => sl.room === (roomKey[A.SLOT_TABLE[i].room] || A.SLOT_TABLE[i].room)),
  'rooms: living-room maps to living, studio maps to art, the rest pass through');
const perRoom = {};
ctx.GALLERY_SLOTS.forEach((sl) => { perRoom[sl.room] = (perRoom[sl.room] || 0) + 1; });
check(perRoom.living === 3 && perRoom.bedroom === 2 && perRoom.study === 2
  && perRoom.art === 4 && perRoom.kitchen === 2 && perRoom.meditation === 2,
  'counts: Living Room 3, Bedroom 2, Study 2, Art Studio 4, Kitchen 2, Meditation Space 2 = 15');
check(ctx.GALLERY_SLOTS.filter((sl) => sl.room === 'art' && sl.kind === 'display-easel').length === 2
  && ctx.GALLERY_SLOTS.filter((sl) => sl.room === 'art' && sl.kind === 'wall').length === 2,
  'counts: the Art Studio four are 2 wall slots plus 2 display-easel slots');

/* ---- pixel rects: wall slots on the north wall strip, easels on the floor ---- */
check(ctx.GALLERY_SLOTS.every((sl) => {
  const rp = ctx.GALLERY_ROOM_PIXELS[sl.room];
  const r = sl.rect;
  return r.x >= rp.x && r.y >= rp.y && r.x + r.w <= rp.x + rp.w && r.y + r.h <= rp.y + rp.h;
}), 'rects: every slot rect lies inside its room\'s pixel rect');
check(ctx.GALLERY_SLOTS.filter((sl) => sl.kind === 'wall').every((sl) =>
  sl.rect.y === ctx.GALLERY_ROOM_PIXELS[sl.room].y + 6),
  'rects: wall slots sit on their room\'s north wall strip');
check(ctx.GALLERY_SLOTS.filter((sl) => sl.kind === 'display-easel').every((sl) =>
  sl.rect.y > ctx.GALLERY_ROOM_PIXELS.art.y + 40),
  'rects: the easels stand on the Art Studio floor, below the wall strip');

/* ---- furniture records regenerate from the unified table ---- */
const furn = ctx.ensureFurniture();
const slotRecs = furn.filter((f) => f.kind === 'gallery-slot');
check(slotRecs.length === 15 && slotRecs.every((f, i) => f.slot === i && f.id === 'slot-' + ctx.GALLERY_SLOTS[i].id),
  'furniture: 15 gallery-slot placement records, indexed to the unified table');
check(!furn.some((f) => f.kind === 'display-easel')
  && slotRecs.filter((f) => f.slotKind === 'display-easel').length === 2,
  'furniture: the two prop display easels folded in as the studio-easel slot records (no separate prop records)');

/* ---- migration: a crafted old-shape save remaps by identity ---- */
const old = JSON.parse(JSON.stringify(ctx.defaultState()));
delete old.galleryUnified;
old.schemaVersion = 2;
old.artHung = ctx.OLD_GALLERY_SLOT_IDS.map((id) => 'art-for-' + id);
old.artHungAt = ctx.OLD_GALLERY_SLOT_IDS.map((_, i) => 1000 + i);
old.furniture = JSON.parse(JSON.stringify(ctx.DEFAULT_FURNITURE_PLACEMENTS))
  .filter((f) => f.kind !== 'gallery-slot')
  .concat(ctx.OLD_GALLERY_SLOT_IDS.map((id, i) => ({
    id: 'slot-' + id, kind: 'gallery-slot', room: 'living', slot: i,
    rect: { x: 0, y: 0, w: 1, h: 1 }, x: 0, y: 0,
  })))
  .concat([
    { id: 'prop-easel-display-1', kind: 'display-easel', room: 'art', x: 165, y: 415, display: true },
    { id: 'prop-easel-display-2', kind: 'display-easel', room: 'art', x: 165, y: 458, display: true },
  ]);
const app2 = await loadApp({ storage: { 'tensorpets-web-state-v1': JSON.stringify(old) } });
const s2 = app2.ctx.state;
check(s2.galleryUnified === true && s2.artHung.length === 15,
  'migration: an old-shape save loads unified, hangings padded to the 15-slot table');
const idxOf = (id) => s2.artHung.indexOf('art-for-' + id);
check(idxOf('living-1') === 0 && idxOf('living-2') === 1 && s2.artHung[2] === null,
  'migration: living-1/living-2 land on living-room-1/2; the new living-room-3 starts empty');
check(idxOf('bedroom-1') === 3 && idxOf('study-1') === 5 && idxOf('art-1') === 7 && idxOf('art-2') === 8,
  'migration: bedroom/study keep their numbers; art-1/art-2 land on studio-1/studio-2');
check(idxOf('art-3') === 9 && idxOf('art-4') === 10,
  'migration: art-3/art-4 (the old wall slots 3 and 4) land on studio-easel-1/studio-easel-2');
check(idxOf('kitchen-1') === 11 && idxOf('kitchen-2') === 12 && idxOf('meditation-1') === 13 && idxOf('meditation-2') === 14,
  'migration: kitchen and meditation hangings keep their identities at their unified indices');
check(s2.artHungAt[9] === 1000 + 8 && s2.artHungAt[12] === 1000 + 13,
  'migration: hang times travel with their hangings through the remap');
const f2 = s2.furniture.filter((f) => f.kind === 'gallery-slot');
check(f2.length === 15 && !s2.furniture.some((f) => f.kind === 'display-easel')
  && s2.furniture.some((f) => f.id === 'prop-sofa'),
  'migration: furniture slot records regenerate from the unified table; props survive; easel props are gone');

process.exit(check.finish() ? 0 : 1);
