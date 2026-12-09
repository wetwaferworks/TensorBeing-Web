/* Art A battery (Pixel House Engine integration, Crew B): the
 * art-tiles.js contract as the integration layer consumes it ,
 * the painters, the 25 PIECES with their sizes and bases, the
 * mirror glass rect, and the parameterized kitchen runner. With
 * the sibling file absent (pre-merge), the battery proves the
 * integration side instead: every piece id app.js names exists
 * in the contracted inventory, and the page fail-softs.
 *
 * Run: node web/tests/art-a-smoke.mjs
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadApp, makeChecker, WEB_DIR } from './harness.mjs';

const check = makeChecker('art a smoke');
const tilesPath = path.join(WEB_DIR, 'art-tiles.js');
const present = existsSync(tilesPath);

const app = await loadApp();
const { ctx } = app;

const CONTRACT_PIECES = ['bed', 'dresser', 'plant', 'bookshelf', 'computerDesk', 'contemplateDesk',
  'kitchenCounter', 'pantry', 'kitchenTable', 'fridge', 'mirror', 'fishTank', 'closet', 'supplyShelf',
  'easelMain', 'smallEaselBlank', 'smallEaselWip', 'sofa', 'chair', 'kitchenStove', 'catBed',
  'litterBox', 'scratchPost', 'toyBox', 'bowls'];
const named = new Set([...Object.values(ctx.STATION_PIECES), ...Object.values(ctx.PROP_PIECES)]);
check([...named].every((id) => CONTRACT_PIECES.includes(id)),
  'integration: every piece id app.js places is in the contracted 25-piece inventory');
check(!Object.values(ctx.STATION_PIECES).includes('kitchenStove') && ctx.PROP_PIECES.stove === 'kitchenCounter',
  'integration: the stove affordance rides on kitchenCounter; kitchenStove is never placed separately (no doubled burners)');
check(ctx.house.propIds.length === 0,
  'fail-soft: no pieces register while the art lane is absent');

if (!present) {
  check(ctx.house.available === false,
    'fail-soft: the page inits cleanly with art-tiles.js absent');
  process.exit(check.finish() ? 0 : 1);
}

/* Load the real module the way the page does: window.PXH first
 * (house-engine's kit), then art-tiles registers PXH.artA. */
const sandbox = { window: {}, console };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
const enginePath = path.join(WEB_DIR, 'house-engine.js');
if (existsSync(enginePath)) {
  vm.runInContext(readFileSync(enginePath, 'utf8'), sandbox, { filename: enginePath });
}
vm.runInContext(readFileSync(tilesPath, 'utf8'), sandbox, { filename: tilesPath });
const A = sandbox.window.PXH && sandbox.window.PXH.artA;
check(!!A, 'contract: art-tiles.js registers PXH.artA');
const PAINTERS = ['paintFloor', 'paintRoomShell', 'paintOutside', 'paintRunner', 'paintWallLamp',
  'paintStaircase', 'paintWindow', 'paintFrontDoor', 'paintFrame', 'paintCushion', 'paintRug',
  'paintBedroomRug', 'paintKitchenRunner', 'paintDrops'];
check(PAINTERS.every((n) => typeof A[n] === 'function'),
  'contract: all 14 named painters are functions');
check(JSON.stringify(A.MIRROR_GLASS) === JSON.stringify({ dx: 3, dy: 3, w: 22, h: 42 }),
  'contract: MIRROR_GLASS is {dx:3, dy:3, w:22, h:42} in mirror piece-local coords');
check(Object.keys(A.PIECES).length === 25 && CONTRACT_PIECES.every((id) => {
  const p = A.PIECES[id];
  return p && typeof p.w === 'number' && typeof p.h === 'number' && typeof p.base === 'number'
    && typeof p.paint === 'function';
}), 'contract: PIECES carries the 25 contracted ids, each {w, h, base, paint}');
check(A.paintKitchenRunner.length >= 1 && typeof A.paintStaircase === 'function',
  'contract: paintKitchenRunner and paintStaircase are present (the integration calls the runner in its parameterized form when offered)');

process.exit(check.finish() ? 0 : 1);
