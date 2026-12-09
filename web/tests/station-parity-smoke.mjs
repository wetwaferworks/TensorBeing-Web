/* Station parity battery (Pixel House Engine integration, Crew B):
 * the DOM scan is dead. buildActivityRegistry() now reads the
 * declarative STATIONS table in app.js, and the rebuilt
 * ACTIVITY_REGISTRY must deep-equal, entry for entry and in order,
 * the registry the old document.querySelectorAll('.station') scan
 * produced on main: 10 station activities (catbed unmapped by
 * design), then catrename, wander, rest, the 4 inactivity ids, and
 * jdvisit only while JD is in the room.
 *
 * The frozen expected list below was captured from main's behavior:
 * station rows in the old SVG document order (closet, mirror,
 * computer, cushion, contemplate, easel, beingbed, catbed,
 * catbowl, cattoys, catlitter) mapped through STATION_ACTIVITY,
 * each entry {id, place, room: roomOfPlace(place)}.
 *
 * Run: node web/tests/station-parity-smoke.mjs
 */
import { loadApp, makeChecker } from './harness.mjs';

const app = await loadApp();
const { ctx } = app;
const check = makeChecker('station parity smoke');

const FROZEN_NO_JD = [
  { id: 'closet',     place: 'closet',     room: 'bedroom' },
  { id: 'mirror',     place: 'mirror',     room: 'bedroom' },
  { id: 'computer',   place: 'computer',   room: 'study' },
  { id: 'meditate',   place: 'cushion',    room: 'meditation' },
  { id: 'contemplate',place: 'contemplate',room: 'study' },
  { id: 'paint',      place: 'easel',      room: 'art' },
  { id: 'sleep',      place: 'beingbed',   room: 'bedroom' },
  { id: 'catfeed',    place: 'catbowl',    room: 'kitchen' },
  { id: 'catplay',    place: 'cattoys',    room: 'living' },
  { id: 'catscoop',   place: 'catlitter',  room: 'art' },
  { id: 'catrename',  place: 'catbed',     room: 'living' },
  { id: 'wander',     place: 'home',       room: 'living' },
  { id: 'rest',       place: 'home',       room: 'living' },
  { id: 'observe',    place: 'home',       room: 'living' },
  { id: 'sit',        place: 'home',       room: 'living' },
  { id: 'defer',      place: 'home',       room: 'living' },
  { id: 'noaction',   place: 'home',       room: 'living' },
];
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---- the STATIONS table itself ---- */
check(Array.isArray(ctx.STATIONS) && ctx.STATIONS.length === 11,
  'stations: the declarative table carries all 11 clickable stations of the old scene');
check(ctx.STATIONS.every((s) => s.id && s.place === s.id && ctx.ANCHORS[s.place]
  && s.hit && ['x', 'y', 'w', 'h'].every((k) => typeof s.hit[k] === 'number' && s.hit[k] >= 0)),
  'stations: every row names its ANCHORS place and a world-pixel hit rect');
check(new Set(ctx.STATIONS.map((s) => s.id)).size === 11,
  'stations: ids are unique');
check(ctx.STATIONS.filter((s) => ctx.STATION_ACTIVITY[s.id]).length === 10
  && !ctx.STATION_ACTIVITY.catbed,
  'stations: exactly 10 stations map to Deliberate activities; catbed is unmapped by design');

/* ---- parity: JD away ---- */
ctx.buildActivityRegistry();
check(eq(ctx.ACTIVITY_REGISTRY, FROZEN_NO_JD),
  'parity: with JD away the rebuilt registry deep-equals the frozen scan product (17 entries, in order)');

/* ---- parity: JD in the room adds exactly jdvisit, at the end ---- */
ctx.VISITORS.jd.state = 'inroom';
ctx.buildActivityRegistry();
check(eq(ctx.ACTIVITY_REGISTRY, FROZEN_NO_JD.concat([
  { id: 'jdvisit', place: 'jd', room: 'living' },
])), 'parity: with JD in the room the registry is the frozen list plus jdvisit (room from his live anchor)');
ctx.VISITORS.jd.state = 'away';
ctx.buildActivityRegistry();
check(eq(ctx.ACTIVITY_REGISTRY, FROZEN_NO_JD),
  'parity: JD stepping out removes jdvisit again; the rest of the registry is untouched');

process.exit(check.finish() ? 0 : 1);
