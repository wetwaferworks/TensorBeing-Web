/* House engine battery (Pixel House Engine integration, Crew B):
 * the micro engine's contract as the integration layer consumes
 * it , and the integration itself: with PXH present, buildHouse()
 * constructs the world from production data (rooms, stations as
 * hit regions, gallery slots, actors), the camera follows the
 * being, travelTo drives the being actor, JD spawns/despawns as
 * an actor, and slot art syncs. With the sibling file absent
 * (pre-merge), the battery proves the page's fail-soft state
 * instead: no engine, no crash, the house record stands empty.
 *
 * Run: node web/tests/house-engine-smoke.mjs
 */
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadApp, makeChecker, WEB_DIR } from './harness.mjs';

const require = createRequire(import.meta.url);
const check = makeChecker('house engine smoke');
const enginePath = path.join(WEB_DIR, 'house-engine.js');
const present = existsSync(enginePath);

const app = await loadApp();
const { ctx } = app;

if (!present) {
  check(ctx.house.available === false && ctx.house.engine === null,
    'fail-soft: with house-engine.js absent the page inits cleanly and the house stands unbuilt (the wasm bridge pattern)');
  check(ctx.buildHouse() === false && ctx.house.available === false,
    'fail-soft: buildHouse() reports false instead of throwing when PXH is absent');
  process.exit(check.finish() ? 0 : 1);
}

const PXH = require(enginePath);
/* Populate the shared registry the way the page's script order
 * does: art-tiles and art-chars register onto window.PXH. */
{
  const vm = await import('node:vm');
  const { readFileSync } = await import('node:fs');
  const sandbox = { window: { PXH }, console };
  vm.createContext(sandbox);
  for (const f of ['art-tiles.js', 'art-chars.js']) {
    const fp = path.join(WEB_DIR, f);
    if (existsSync(fp)) vm.runInContext(readFileSync(fp, 'utf8'), sandbox, { filename: fp });
  }
}
check(typeof PXH.Engine === 'function' && typeof PXH.kit === 'function'
  && typeof PXH.makeCanvas === 'function' && typeof PXH.shade === 'function'
  && typeof PXH.hash2 === 'function',
  'contract: PXH carries Engine, kit, makeCanvas, shade, hash2');

/* Engine alone, on a stub canvas: the registry mechanics. */
PXH.setCanvasFactory((w, h) => {
  const c = app.document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
});
const view = app.document.createElement('canvas');
view.width = 320; view.height = 240;
view.getBoundingClientRect = () => ({ left: 0, top: 0, width: 320, height: 240 });
const eng = new PXH.Engine(view, { w: 640, h: 480, rooms: [], slots: [{ x: 10, y: 6, w: 30, h: 28 }] });
let arrivals = 0;
const actor = eng.addActor({ id: 't', x: 0, y: 0, speed: 100, draw: () => {}, onArrive: () => { arrivals++; } });
actor.target = { x: 30, y: 40 };
eng.step(0.25); eng.step(0.25);
check(actor.x === 30 && actor.y === 40 && arrivals === 1,
  'engine: step() walks an actor to its target and fires onArrive exactly once');
eng.addHitRegion({ id: 'door', x: 224, y: 6, w: 66, h: 120 });
eng.camera.x = 200; eng.camera.y = 0;
check(eng.pick(40, 20) === 'door' && eng.pick(10, 230) === null,
  'engine: pick() maps CSS px through the camera to the topmost hit region');
const art = app.document.createElement('canvas');
eng.setSlotArt(0, art);
check(eng.slotArt(0) === art && eng.layers.walls.dirty === true,
  'engine: setSlotArt hangs the canvas and marks the walls layer dirty itself');
check(eng.start() === false && eng.stats && typeof eng.stats.avgFrameMs === 'number',
  'engine: start() returns false (no throw) without rAF; stats are readable');

/* The integration: build the production house inside the page. */
ctx.PXH = PXH;
check(ctx.buildHouse() === true && ctx.house.available === true,
  'integration: buildHouse() constructs the engine world from production data');
const E = ctx.house.engine;
check(!!E.actor('being') && !!E.actor('miso'),
  'integration: the being and Miso are engine actors');
check(E.camera.target === E.actor('being'),
  'integration: the camera follows the being actor (the calm watch-mode follow)');
check(E.hitRegions.length === 30,
  'integration: 30 hit regions = 11 stations + 3 cat spots + the front door + 15 gallery slots');
check(E.pieces.length >= 8 && ctx.house.propIds.length === E.pieces.length,
  'integration: furniture placement records registered as pieces (' + E.pieces.length + ')');
ctx.beingPlace = 'home';
const walked = new Promise((res) => ctx.travelTo('easel', res));
const bActor = E.actor('being');
const firstLeg = ctx.computeTravelPath('home', 'easel')[0];
check(!!bActor.target && bActor.target.x === firstLeg.x * 6.4 && bActor.target.y === firstLeg.y * 4.8,
  'integration: travelTo sets the being actor\'s target per leg, first leg to the doorway waypoint (its timing spine is the page\'s own)');
await walked;
ctx.VISITORS.jd.state = 'inroom';
ctx.VISITORS.jd.pos = { x: 39, y: 47 };
ctx.houseSyncJD(true);
check(!!E.actor('jd') && ctx.house.jdVisible === true,
  'integration: JD spawns as an engine actor when he is in the room');
ctx.VISITORS.jd.state = 'away';
ctx.houseSyncJD(true);
check(!E.actor('jd') && ctx.house.jdVisible === false,
  'integration: JD\'s actor despawns when he steps out');
ctx.setDoorOpen(true);
check(ctx.house.doorOpen === true && E.layers.doors.dirty === true,
  'integration: opening the door repaints the doors layer (the front-door overlay)');

process.exit(check.finish() ? 0 : 1);
