/* Mirror smoke battery — the mirror rewire (JD, Dec 8 2026).
 *
 * What is under test:
 *  - The reflection surfaces exist in the page's own markup: the
 *    mirror glass canvas in the room scene (empty until a look) and
 *    the mirror view in the Reflect panel (hidden until a look).
 *  - onMirror with a mock bridge in the rewired shape: with no
 *    decided self-image the narration is the reflected body alone
 *    (bootstrap clothing set, appearance UNDECIDED, nothing
 *    invented); with a decided self-image both layers are narrated
 *    (the body wearing the record's garments, the record laid over
 *    it); with no body the old fail-closed line stands.
 *  - The reflection is painted on a successful look (mirrorSeen,
 *    the panel view unhidden) and the room's glass shows it only
 *    while the being stands at the mirror.
 *  - JD's follow-on pull: a successful look leaves an appearance
 *    subject for the next directed ponder (the closet question
 *    while UNDECIDED; what it is wearing once DECIDED), the subject
 *    expires, a failed look leaves a good pending subject alone,
 *    and a deliberate cycle whose ponder runs takes the appearance
 *    subject up, spends it, and logs it (ponderAppearance).
 *
 * Run: node web/tests/mirror-smoke.mjs [path/to/app.js]
 */
import { loadApp, makeChecker } from './harness.mjs';

const app = await loadApp();
const { ctx } = app;
const check = makeChecker('mirror smoke');
app.pinEmotions();

const xlog = (t) => app.xlogOf(t);
const lastX = (t) => { const l = xlog(t); return l[l.length - 1]; };

/* ---- the reflection surfaces are the page's own markup ---- */
check(!!app.el('houseCanvas') && ctx.house.mirrorReflection === false,
  'page: the room scene is the house canvas; its mirror glass shows no reflection until a look reflects (house.mirrorReflection)');
check(!!app.el('mirrorPanelCanvas') && !!app.el('mirrorViewWrap')
  && app.el('mirrorViewWrap').hasAttribute('hidden'),
  'page: the Reflect panel carries a mirror view, hidden until the first successful look');

/* ---- a mock bridge in the rewired shape (the dream battery's pattern) ---- */
const BODY_UNDECIDED = {
  appearanceState: 0, appearance: 'UNDECIDED', outfit: [], accessories: [],
  position: { x: 50, y: 55 }, facing: 0, facingName: 'down',
  posture: 0, postureName: 'standing', activity: 0, activityName: 'idle',
  animation: 0, clipName: 'idle', frame: 0,
};
const BODY_DECIDED = {
  appearanceState: 1, appearance: 'DECIDED', outfit: ['shirt', 'trousers', 'shoes'], accessories: [],
  position: { x: 50, y: 55 }, facing: 0, facingName: 'down',
  posture: 0, postureName: 'standing', activity: 0, activityName: 'idle',
  animation: 0, clipName: 'idle', frame: 0,
};
let mockMirror = { ok: true, hasBody: true, hasSelfImage: false, body: BODY_UNDECIDED };
ctx.window.TensorBeingsEngine = {
  mirror: () => mockMirror,
  avatarState: () => -1,
  journalExport: () => ({ ok: true, entries: [], verify: { liveChain: 1, fileReplay: { ok: true, records: 0, head: 'abcdef0123' } } }),
};
ctx.engineReady = true;

/* ---- a look with no decided self-image: the body alone ---- */
const lineU = ctx.onMirror();
check(lineU.includes('it saw itself') && lineU.includes('bootstrap clothing set')
  && lineU.includes('no decided self-image yet'),
  'mirror (UNDECIDED): the room log narrates the reflected body and names the empty self-image layer');
const boxU = app.el('mirrorBox').textContent;
check(boxU.includes('the being sees itself') && boxU.includes('UNDECIDED')
  && boxU.includes('nothing is invented to fill it'),
  'mirror (UNDECIDED): the panel shows the body and invents no description over it');
check(ctx.mirrorSeen === true && app.el('mirrorViewWrap').hidden === false,
  'mirror: a successful look paints the reflection and unhides the panel mirror view');
check(ctx.house.mirrorReflection === false,
  'mirror: the room glass stays empty while the being is not standing at the mirror');
ctx.beingPlace = 'mirror';
ctx.bodyDraw();
check(ctx.house.mirrorReflection === true,
  'mirror: standing at the mirror, the glass shows the reflection (drawn in the actor pass)');
ctx.beingPlace = 'home';
ctx.bodyDraw();
check(ctx.house.mirrorReflection === false,
  'mirror: walking away empties the glass again (the panel view keeps the last look)');
const subU = ctx.appearancePonderSubject();
check(!!subU && subU.subject === 'whether to visit the closet next'
  && subU.reason.includes('bootstrap greys'),
  'follow-on (UNDECIDED): the look leaves the closet question for the next ponder (JD\u2019s hypothesis, as scaffold)');

/* ---- a look with a decided self-image: both layers ---- */
mockMirror = { ok: true, hasBody: true, hasSelfImage: true,
  form: 'anthropomorphic', parts: 11, garments: 3,
  digest: '8fbd9b40ca6989ff' + '0'.repeat(48), body: BODY_DECIDED };
const lineD = ctx.onMirror();
check(lineD.includes('wearing shirt, trousers, shoes')
  && lineD.includes('its decided self-image (anthropomorphic, 11 parts, 3 garments'),
  'mirror (DECIDED): the room log narrates the body wearing the record\u2019s garments, with the record laid over it');
check(app.el('mirrorBox').textContent.includes('Self-image laid over the reflection'),
  'mirror (DECIDED): the panel keeps the two layers distinct, body first, record over it');
const subD = ctx.appearancePonderSubject();
check(!!subD && subD.subject === 'what it is wearing' && subD.reason.includes('shirt'),
  'follow-on (DECIDED): the look leaves "what it is wearing" for the next ponder');

/* ---- no body at all: the fail-closed line stands, and spends nothing ---- */
mockMirror = { ok: false, error: 'mirror: no body has been bootstrapped in this session; the mirror shows nothing rather than invent a body' };
const lineF = ctx.onMirror();
check(lineF.startsWith('mirror: the engine failed closed'),
  'mirror (no body): fail-closed remains, for the genuinely impossible case only');
const subF = ctx.appearancePonderSubject();
check(!!subF && subF.subject === 'what it is wearing',
  'follow-on: a failed look does not spend the pending subject a good look left');

/* ---- the pending subject expires ---- */
ctx.mirrorPonderPending = { at: Date.now() - 11 * 60 * 1000, appearance: 'UNDECIDED', outfit: [], accessories: [] };
check(ctx.appearancePonderSubject() === null && ctx.mirrorPonderPending === null,
  'follow-on: a look older than the window leaves no subject behind');

/* ---- a deliberate cycle takes the appearance subject up ----
 * The cat is content (no pressing need can outrank the subject).
 * Every rival activity is freshly done so the closet wins each
 * cycle (the closet's own execution makes no mirror look, so the
 * pending subject survives untouched until a ponder spends it),
 * and cycles repeat until one runs its ponder beat: that ponder
 * must carry the closet question the UNDECIDED look left. */
mockMirror = { ok: true, hasBody: true, hasSelfImage: false, body: BODY_UNDECIDED };
ctx.state.cat.hunger = 10;
ctx.state.cat.litter = 5;
ctx.onMirror(); /* the look whose subject the cycles take up */
let ponderPlan = null;
for (let i = 0; i < 12 && !ponderPlan; i++) {
  ctx.lastDoneAt = {};
  ctx.ACTIVITY_REGISTRY.forEach((e) => { if (e.id !== 'closet') ctx.lastDoneAt[e.id] = Date.now(); });
  await ctx.deliberate('mirror smoke battery');
  if (ctx.lastPlan && ctx.lastPlan.ponder) ponderPlan = ctx.lastPlan;
}
check(!!ponderPlan && ponderPlan.selected === 'closet',
  'deliberate: cycles ran (the closet won on recency) until one pondered');
check(!!ponderPlan && ponderPlan.ponder.subject === 'whether to visit the closet next'
  && ponderPlan.ponder.appearance === true,
  'deliberate: the ponder took up the being\u2019s appearance, the closet question the look left behind');
check(ctx.mirrorPonderPending === null,
  'deliberate: the appearance subject was spent by the ponder that used it');
const delibEv = lastX('deliberate');
check(!!delibEv && delibEv.data.ponderAppearance === true
  && delibEv.data.ponderSubject === 'whether to visit the closet next',
  'log: the deliberate event records the appearance ponder (ponderAppearance, subject)');
const ponderEv = lastX('ponder');
check(!!ponderEv && ponderEv.data.appearance === true && ponderEv.data.cat === false,
  'log: the ponder event itself is badged as the appearance subject, not the cat\u2019s');

/* ---- with nothing pending, a ponder is not about appearance ---- */
ctx.mirrorPonderPending = null;
ctx.lastDoneAt = {};
ctx.ACTIVITY_REGISTRY.forEach((e) => { if (e.id !== 'closet') ctx.lastDoneAt[e.id] = Date.now(); });
await ctx.deliberate('mirror smoke battery');
if (ctx.lastPlan && ctx.lastPlan.ponder) {
  check(ctx.lastPlan.ponder.appearance !== true
    && ctx.lastPlan.ponder.subject !== 'whether to visit the closet next',
    'deliberate: with no look pending, a ponder takes an ordinary subject, never the closet question');
} else {
  check(true, 'deliberate: the control cycle ran no ponder (nothing to misattribute)');
}

process.exit(check.finish() ? 0 : 1);
