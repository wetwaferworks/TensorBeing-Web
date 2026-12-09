/* Rooms smoke battery: Phase 1 of the residential expansion
 * (Crew B, 2026-12-08): the multi-room residence, doorway navigation,
 * the room-keyed activity registry, origin classification with its
 * versioned migration, the freedom of inactivity, JD's per-room
 * gallery ruling, and the furniture placement records.
 *
 * Run: node web/tests/rooms-smoke.mjs [path/to/app.js]
 */
import { loadApp, makeChecker } from './harness.mjs';

const app = await loadApp();
const { ctx } = app;
const check = makeChecker('rooms smoke');
app.pinEmotions();

const xlog = (t) => app.xlogOf(t);
const lastX = (t) => { const l = xlog(t); return l[l.length - 1]; };

/* ---- the floor plan: six rooms, every station in its room ---- */
check(Object.keys(ctx.ROOMS).length === 6
  && ['living', 'bedroom', 'study', 'art', 'kitchen', 'meditation'].every((r) => !!ctx.ROOMS[r]),
  'rooms: the residence has Living Room, Bedroom, Study, Art Studio, Kitchen and Meditation Space');
const expectedRooms = {
  closet: 'bedroom', mirror: 'bedroom', beingbed: 'bedroom',
  computer: 'study', contemplate: 'study',
  easel: 'art', catbowl: 'kitchen', cushion: 'meditation',
  catbed: 'living', cattoys: 'living', home: 'living', door: 'living',
};
check(Object.entries(expectedRooms).every(([place, room]) => ctx.roomOfPlace(place) === room),
  'rooms: every station sits in its directive room (bed/closet/mirror in Bedroom, desks in Study, easel in Art Studio, bowl in Kitchen, cushion in Meditation, cat corner in Living Room)');
check(Object.entries(ctx.ANCHORS).every(([place, pt]) =>
  place === 'jd' || ctx.roomOfPoint(pt) === ctx.roomOfPlace(place)),
  'rooms: every anchor point actually lies inside the room the place belongs to');

/* ---- navigation: routes go through doorways, never through walls ---- */
function segCrossesWallInterior(a, b) {
  /* The wall lines, as interior segments in percent coords (the
   * doorway gaps excluded, matching the drawn walls in index.html). */
  const walls = [
    { v: 33.6, from: 0, to: 37.5 }, { v: 33.6, from: 46.2, to: 70.8 }, { v: 33.6, from: 79.2, to: 100 },
    { v: 67.2, from: 0, to: 37.5 }, { v: 67.2, from: 46.2, to: 62.5 }, { v: 67.2, from: 70.8, to: 83.3 }, { v: 67.2, from: 91.7, to: 100 },
    { h: 62.5, from: 0, to: 12.5 }, { h: 62.5, from: 18.75, to: 33.6 },
    { h: 56.25, from: 67.2, to: 78.1 }, { h: 56.25, from: 84.4, to: 100 },
    { h: 79.2, from: 67.2, to: 78.1 }, { h: 79.2, from: 84.4, to: 100 },
  ];
  for (const w of walls) {
    if (w.v !== undefined) {
      const t = (w.v - a.x) / (b.x - a.x);
      if (t > 0.001 && t < 0.999) {
        const y = a.y + t * (b.y - a.y);
        if (y > w.from && y < w.to) return true;
      }
    } else {
      const t = (w.h - a.y) / (b.y - a.y);
      if (t > 0.001 && t < 0.999) {
        const x = a.x + t * (b.x - a.x);
        if (x > w.from && x < w.to) return true;
      }
    }
  }
  return false;
}
const places = Object.keys(ctx.PLACE_ROOMS);
let allRoutesOk = true, allDoorwaysUsed = true;
for (const from of places) for (const to of places) {
  const pts = [ctx.ANCHORS[from], ...ctx.computeTravelPath(from, to)];
  for (let i = 0; i + 1 < pts.length; i++)
    if (segCrossesWallInterior(pts[i], pts[i + 1])) allRoutesOk = false;
  if (ctx.roomOfPlace(from) !== ctx.roomOfPlace(to)) {
    const path = ctx.computeTravelPath(from, to);
    const dw = path.slice(0, -1);
    if (!dw.length || !dw.every((pt) => ctx.ROOM_DOORWAYS.some((d) =>
      Math.abs(d.at.x - pt.x) < 0.01 && Math.abs(d.at.y - pt.y) < 0.01))) allDoorwaysUsed = false;
  }
}
check(allRoutesOk, 'navigation: no walking route between any two places crosses a wall interior');
check(allDoorwaysUsed, 'navigation: every cross-room route passes through doorway points from ROOM_DOORWAYS');
check(ctx.computeTravelPath('home', 'easel').length >= 2
  && ctx.computeTravelPath('closet', 'cushion').length >= 3,
  'navigation: cross-room paths carry doorway waypoints (rug to easel, closet to cushion)');
check(ctx.computeTravelPath('home', 'catbed').length === 1,
  'navigation: a same-room walk goes straight to its anchor, no waypoints');

/* A real walk: the being ends up at the easel, in the Art Studio. */
ctx.beingPlace = 'home';
await new Promise((res) => ctx.travelTo('easel', res));
check(ctx.beingPlace === 'easel' && ctx.lastTravelPath.length >= 2,
  'navigation: travelTo walks the doorway route and arrives (lastTravelPath recorded)');

/* ---- the registry is built from rooms ---- */
check(ctx.ACTIVITY_REGISTRY.every((e) => typeof e.room === 'string' && !!ctx.ROOMS[e.room]),
  'registry: every Deliberate entry carries a room id from the floor plan');
check(ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'sleep').room === 'bedroom'
  && ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'meditate').room === 'meditation'
  && ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'contemplate').room === 'study'
  && ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'paint').room === 'art'
  && ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'catfeed').room === 'kitchen',
  'registry: sleep is a Bedroom activity, meditate Meditation, contemplate Study, paint Art Studio, catfeed Kitchen');

/* ---- freedom of inactivity (directive 4.2) ---- */
check(['observe', 'sit', 'defer', 'noaction'].every((id) =>
  ctx.ACTIVITY_REGISTRY.some((e) => e.id === id) && !!ctx.ACTIVITY_DEFS[id]),
  'inactivity: observe, sit, defer and no-action stand in the registry beside rest and wander');
for (const id of ['observe', 'sit', 'defer', 'noaction']) {
  ctx.lastDoneAt = {};
  ctx.ACTIVITY_REGISTRY.forEach((e) => { if (e.id !== id) ctx.lastDoneAt[e.id] = Date.now(); });
  /* Inactivity pulls are modest by design; pin rivals down by giving
   * the target the room to itself through the score table instead:
   * run executeActivity directly for the outcome, and a full cycle
   * for the journaling of whichever inactivity a cycle picks. */
  const sel = ctx.scoreOne({ id, place: 'home', room: 'living' }, ctx.rngFromSeed(7), Date.now());
  const outcome = await ctx.executeActivity(sel, ctx.rngFromSeed(7), 7);
  check(typeof outcome === 'string' && outcome.includes('no distress, no penalty'),
    'inactivity: "' + id + '" performs as a complete outcome (' + outcome.slice(0, 48) + '...)');
}
ctx.lastDoneAt = {};
ctx.ACTIVITY_REGISTRY.forEach((e) => { ctx.lastDoneAt[e.id] = Date.now(); });
delete ctx.lastDoneAt.noaction;
await ctx.deliberate('smoke battery');
check(ctx.lastPlan && ctx.INACTIVITY_IDS.includes(ctx.lastPlan.selected)
  && lastX('inactivity') && lastX('inactivity').data.originClass === 'SCHEDULER_SELECTED'
  && lastX('deliberate').data.originClass === 'SCHEDULER_SELECTED',
  'inactivity: a cycle can select an inactivity outcome, journaled as its own event with originClass SCHEDULER_SELECTED (selected: '
  + (ctx.lastPlan && ctx.lastPlan.selected) + ')');

/* ---- origin classification (directive 4.1) ---- */
check(ctx.originClassFor('being-deliberate') === 'SCHEDULER_SELECTED'
  && ctx.originClassFor('scheduler') === 'SCHEDULER_SELECTED'
  && ctx.originClassFor('being-visitor') === 'VISITOR_SUGGESTED'
  && ctx.originClassFor('being-visitor-occasion') === 'VISITOR_SUGGESTED'
  && ctx.originClassFor('visitor') === 'VISITOR_SUGGESTED'
  && ctx.originClassFor('jd-at-door') === 'ENVIRONMENT_TRIGGERED'
  && ctx.originClassFor('jd-in-room') === 'VISITOR_SUGGESTED',
  'origins: the six baseline origin strings map onto the directive classes per the documented table');
ctx.catCare('feed', 'visitor');
check(lastX('cat_care').data.origin === 'visitor' && lastX('cat_care').data.originClass === 'VISITOR_SUGGESTED',
  'origins: a live care act carries both its origin string and its originClass');
ctx.xlog('cat_behavior', { behavior: 'idle', prev: 'nap', mood: 'content', why: 'battery' });
check(lastX('cat_behavior').data.originClass === 'SCRIPTED_DEMO',
  'origins: Miso\'s own scripted acts class as SCRIPTED_DEMO');

/* ---- migration: a v1 save loads into v2 without losing anything ---- */
const v1State = JSON.parse(JSON.stringify(ctx.state));
delete v1State.schemaVersion;
v1State.artHung = ['art-keep', null];
v1State.artHungAt = [12345, 0];
v1State.furniture = undefined;
v1State.xlog = [
  { seq: 1, ts: new Date().toISOString(), type: 'cat_care', data: { kind: 'feed', origin: 'visitor' } },
  { seq: 2, ts: new Date().toISOString(), type: 'knock', data: { visitor: 'jd', origin: 'jd-at-door', outcome: 'pending' } },
];
const painted5 = ctx.paintArtwork(5);
v1State.art = [{ id: 'art-keep', seed: 5, palette: { name: painted5.paletteName, colors: painted5.colors }, motif: painted5.motif,
  title: painted5.motif + ' in ' + painted5.paletteName, grid: painted5.grid, createdAt: new Date().toISOString(), origin: 'being-deliberate' }];
v1State.artHung = ['art-keep', null];
const savedV1 = JSON.stringify(v1State);
const app2 = await loadApp({ storage: { 'tensorpets-web-state-v1': savedV1 } });
check(app2.ctx.state.schemaVersion === 2,
  'migration: a save with no schemaVersion loads as v1 and migrates to schema version 2');
check(app2.ctx.state.artHung.length === 15 && app2.ctx.state.artHung[0] === 'art-keep'
  && app2.ctx.state.artHungAt[0] === 12345,
  'migration: the two-slot hanging survives, padded to the unified 15-slot table in its original slot');
check(app2.ctx.state.xlog[0].data.originClass === 'VISITOR_SUGGESTED'
  && app2.ctx.state.xlog[1].data.originClass === 'ENVIRONMENT_TRIGGERED'
  && app2.ctx.state.xlog[1].data.outcome === 'pending',
  'migration: stored events gain a derived originClass and keep every original field');
check(app2.ctx.state.art[0].originClass === 'SCHEDULER_SELECTED'
  && app2.ctx.state.art[0].origin === 'being-deliberate',
  'migration: stored art records gain originClass and keep their origin string');
check(Array.isArray(app2.ctx.state.furniture) && app2.ctx.state.furniture.length > 20,
  'migration: furniture placement records are seeded for a save that predates them');

/* ---- JD's gallery ruling: per-room slots, studio easels ---- */
const perRoom = {};
ctx.GALLERY_SLOTS.forEach((sl) => { perRoom[sl.room] = (perRoom[sl.room] || 0) + 1; });
check(ctx.GALLERY_SLOTS.length === 15 && perRoom.art === 4 && perRoom.living === 3
  && Object.keys(ctx.ROOMS).every((r) => perRoom[r] >= 2 && perRoom[r] <= 4),
  'gallery: 15 display slots total (unified registry), four in the Art Studio, three in the Living Room, two in every other room');
check(new Set(ctx.GALLERY_SLOTS.map((sl) => sl.id)).size === 15,
  'gallery: slot ids are unique and room-keyed (' + ctx.GALLERY_SLOTS.map((sl) => sl.id).join(', ') + ')');
check(ctx.GALLERY_SLOTS.every((sl, i) => ctx.ensureFurniture().some((f) => f.kind === 'gallery-slot' && f.slot === i && f.id === 'slot-' + sl.id)),
  'gallery: every slot in the unified table has its placement record (its frame in the canvas scene)');

/* ---- furniture placement records (JD's roadmap note) ---- */
const furn = ctx.ensureFurniture();
check(furn.every((f) => f.id && f.kind && f.room && typeof f.x === 'number' && typeof f.y === 'number'),
  'furniture: every placement record carries a stable id, kind, room and position');
check(ctx.DEFAULT_FURNITURE_PLACEMENTS.filter((f) => f.kind === 'gallery-slot' && f.slotKind === 'display-easel').length === 2
  && ctx.DEFAULT_FURNITURE_PLACEMENTS.filter((f) => f.kind === 'gallery-slot' && f.slotKind === 'display-easel').every((f) => f.room === 'art' && f.display === true),
  'furniture: the Art Studio holds two display easels as gallery slot records, beyond the working easel');
check(['pantry', 'fridge', 'stove', 'table'].every((k) =>
  furn.some((f) => f.room === 'kitchen' && f.affordance === k)),
  'furniture: the Kitchen carries pantry, fridge, stove and table as affordance placeholder records (no knowledge logic)');
check(furn.filter((f) => f.kind === 'gallery-slot').length === 15
  && furn.filter((f) => f.kind === 'station').length === 11,
  'furniture: gallery slots and stations are placement records in the same model');
check(furn.filter((f) => f.kind === 'station').every((f) => {
  const a = ctx.ANCHORS[f.station];
  return a && Math.abs(f.x - Math.round(a.x * 6.4)) <= 1 && Math.abs(f.y - Math.round(a.y * 4.8)) <= 1;
}), 'furniture: station placement records agree with the room anchors they describe');
ctx.renderFurniture();
const layerRecs = ctx.house.furnitureRecords;
check(layerRecs.length >= 8 && layerRecs.some((f) => f.id === 'prop-sofa')
  && layerRecs.some((f) => f.id === 'prop-fridge'),
  'furniture: the scene prop layer is built from the records (' + layerRecs.length + ' placement records, sofa and fridge among them; they register as engine pieces when the engine is present)');
ctx.saveNow();
const savedNow = ctx.localStorage.getItem('tensorpets-web-state-v1');
const app3 = await loadApp({ storage: { 'tensorpets-web-state-v1': savedNow } });
check(JSON.stringify(app3.ctx.state.furniture) === JSON.stringify(furn),
  'furniture: placement records persist across a save / load, unchanged');

/* ---- Miso in the residence ---- */
check(ctx.CAT_SPOTS.bedroomDoor && ctx.CAT_SPOTS.bedroomDoor.x === 33.6,
  'miso: the Bedroom doorway is one of her nap spots now (scripted, as she stays)');
app.setRandom(() => 0.65);
ctx.catNap();
app.setRandom(Math.random);
check(ctx.catBehavior === 'nap' && ctx.catPos.x === ctx.CAT_SPOTS.bedroomDoor.x
  && lastX('cat_doorway') && lastX('cat_doorway').data.originClass === 'SCRIPTED_DEMO',
  'miso: she can nap in the Bedroom doorway, journaled as a scripted act');

process.exit(check.finish() ? 0 : 1);
