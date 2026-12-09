/* Art B battery (Pixel House Engine integration, Crew B): the
 * art-chars.js contract as the integration layer consumes it ,
 * composeJD / drawJD / drawMiso / expressionFor / slotMotif ,
 * plus the integration wiring: app.js's composer consumes
 * expressionFor's variants at its eye/mouth steps when PXH.chars
 * is present, and Miso's behavior names map onto drawMiso's.
 * With the sibling file absent (pre-merge), the battery proves
 * the fail-soft side: the page's own expression table stands and
 * Miso's logic is untouched.
 *
 * Run: node web/tests/art-b-smoke.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { loadApp, makeChecker, WEB_DIR } from './harness.mjs';

const check = makeChecker('art b smoke');
const charsPath = path.join(WEB_DIR, 'art-chars.js');
const present = existsSync(charsPath);

const app = await loadApp();
const { ctx } = app;

check(['nap', 'sunbathe', 'boxnap', 'hide', 'distract', 'groom', 'knead', 'purr',
  'zoomies', 'scamper', 'laser', 'play', 'seekfood'].every((b) => {
  ctx.catBehavior = b;
  return typeof ctx.misoBehaviorName() === 'string' && ctx.misoBehaviorName().length > 0;
}), 'integration: every Miso behavior state maps to a drawMiso behavior name');
ctx.catBehavior = 'distract';
check(ctx.misoBehaviorName() === 'leap',
  'integration: DISTRACT maps to \'leap\' (the jump onto the desk)');
ctx.catBehavior = 'hide';
check(ctx.misoBehaviorName() === 'hide',
  'integration: hiding maps to \'hide\'');
ctx.catBehavior = 'idle';
check(ctx.misoBehaviorName() === 'sit',
  'integration: idle maps to \'sit\'');
const e0 = ctx.bodyExpression();
check(!!e0.eyes && !!e0.mouth,
  'composer: the being\'s expression resolves to eye/mouth variants (' + e0.eyes + '/' + e0.mouth + ')');

if (!present) {
  check(ctx.house.available === false && ctx.house.misoDrawn === null,
    'fail-soft: the page inits cleanly with art-chars.js absent; Miso\'s logic runs, her canvas draw waits for the lane');
  process.exit(check.finish() ? 0 : 1);
}

/* Load the real module the way the page does (window global). */
const sandbox = { window: {}, console };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
const enginePath = path.join(WEB_DIR, 'house-engine.js');
if (existsSync(enginePath)) {
  vm.runInContext(readFileSync(enginePath, 'utf8'), sandbox, { filename: enginePath });
  const stubCtx = () => new Proxy({ canvas: null }, {
    get: (t, p) => (p in t ? t[p] : () => undefined), set: () => true });
  sandbox.window.PXH.setCanvasFactory((w, h) => ({ width: w, height: h, getContext: stubCtx }));
}
vm.runInContext(readFileSync(charsPath, 'utf8'), sandbox, { filename: charsPath });
const C = sandbox.window.PXH && sandbox.window.PXH.chars;
check(!!C && ['composeJD', 'drawJD', 'drawMiso', 'expressionFor', 'slotMotif'].every((n) => typeof C[n] === 'function'),
  'contract: PXH.chars carries composeJD, drawJD, drawMiso, expressionFor, slotMotif');
const zero = {};
check(JSON.stringify(C.expressionFor(zero)) === JSON.stringify({ eyes: 'open', mouth: 'soft' })
  && Object.keys(zero).length === 0,
  'contract: expressionFor is pure , the all-zero vector reads {eyes:open, mouth:soft} and the input is unmutated');
check(C.expressionFor({ Fear: 200 }).eyes === 'open' && C.expressionFor({ Fear: 200 }).mouth === 'open',
  'contract: expressionFor , a strong alarm (Fear 200) opens eyes and mouth');
check(C.expressionFor({ Boredom: 200, Interest: 10 }).eyes === 'closed',
  'contract: expressionFor , deep boredom closes the eyes');
const jd = C.composeJD('idle', 'down', 0);
check(jd.width === 32 && jd.height === 48,
  'contract: composeJD returns the 32x48 visitor canvas');
check([0, 1, 2, 3, 4, 5, 6].every((k) => { const m = C.slotMotif(k); return m.width === 32 && m.height === 27; }),
  'contract: slotMotif kinds 0..6 each render a 32x27 framed motif (kind 6 is blank paper)');

/* The composer hook, live: with PXH.chars injected, the page's
 * expression resolves through expressionFor's variant ids. */
ctx.PXH = sandbox.window.PXH;
ctx.state.emotions = { Fear: 200 };
const ef = ctx.bodyExpression();
check(ef.eyes === 'open' && ef.mouth === 'open',
  'wiring: with PXH.chars present, bodyExpression takes expressionFor\'s variants at the eye/mouth steps (Fear 200 -> open/open)');
process.exit(check.finish() ? 0 : 1);
