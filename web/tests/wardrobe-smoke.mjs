/* Wardrobe smoke battery: Crew A completion, Dec 8 2026.
 *
 * What is under test (directive sections 3.2, 20 Phase 1, 21):
 *  - The wardrobe exposes the ACTUAL available clothing: the garment
 *    vocabulary is read from the engine bridge (its own table), the
 *    page keeps no second copy, and the garment picks in the panel
 *    are exactly those words.
 *  - Every starter outfit stages a proposal in engine words, and a
 *    proposal staged by a visitor click can be proposed through the
 *    bridge (PROPOSED, event 25 in the real engine) while the body
 *    record still reads UNDECIDED... nothing is worn early.
 *  - Decide seals it: the body record then wears exactly the proposed
 *    garments, the page's worn outfit is those garments read through
 *    the render map, the body_worn event carries the engine outfit,
 *    and the mirror reflects the decided outfit.
 *  - The being's own path: a mirror look (UNDECIDED) leaves the
 *    closet question; a deliberate cycle that ponders it and chooses
 *    the closet stages and proposes an outfit from its own
 *    deliberation (origin 'deliberate', class SCHEDULER_SELECTED),
 *    and the proposal then decides through the same Decide act.
 *  - A garment word the engine does not hold is refused, at the
 *    bridge and therefore at the wardrobe.
 *
 * The bridge here is a mock in the real bridge's shape (the dream
 * and home batteries' pattern); the same loop against the real
 * engine.wasm is pinned in web/verify-engine.mjs (wardrobe section)
 * and in the engine's own selftest (session 6b).
 *
 * Run: node web/tests/wardrobe-smoke.mjs [path/to/app.js]
 */
import { loadApp, makeChecker } from './harness.mjs';

const VOCAB = ['shirt', 'tunic', 'trousers', 'dress', 'robe',
               'shoes', 'boots', 'gloves', 'hat', 'cloak'];

function mockBridge() {
  let state = -1; /* -1 none, 0 PROPOSED, 1 DECIDED */
  let proposed = null, decided = null;
  const snap = () => ({
    ok: true, isOpen: true,
    appearanceState: decided ? 1 : 0, appearance: decided ? 'DECIDED' : 'UNDECIDED',
    form: decided ? 'anthropomorphic' : '', digest: decided ? 'a'.repeat(64) : '0'.repeat(64),
    outfit: decided ? decided.slice() : [], accessories: [],
    position: { x: 50, y: 55 }, facing: 0, facingName: 'down',
    posture: 0, postureName: 'standing', activity: 0, activityName: 'idle',
    animation: 0, clipName: 'idle', frame: 0, tick: 0, clipTick: 0, components: [],
    expression: { topEmotion: -1, topEmotionName: null, topValue: 0 },
  });
  return {
    avatarState: () => state,
    avatarProposeDefault: () => { proposed = ['shirt', 'trousers', 'shoes']; state = 0; return { ok: true, state }; },
    avatarProposeGarments: (gs) => {
      if (!gs || !gs.length || gs.some((g) => !VOCAB.includes(g)))
        return { ok: false, error: 'avatar: a garment is not in the engine garment vocabulary' };
      proposed = gs.slice(); state = 0; return { ok: true, state, garments: gs.slice() };
    },
    avatarGarmentVocab: () => ({ ok: true, garments: VOCAB.slice() }),
    avatarDecide: () => { if (!proposed) return { ok: false, error: 'avatar: nothing proposed' };
      decided = proposed.slice(); state = 1; return { ok: true, state }; },
    bodySnapshot: () => snap(),
    bodyApply: () => ({ ok: true }), bodyStep: () => ({ ok: true }),
    bodyTick: () => ({ ok: true }), bodyUpdateExpression: () => ({ ok: true }),
    mirror: () => ({ ok: true, hasBody: true, hasSelfImage: !!decided,
      form: 'anthropomorphic', parts: 11, garments: decided ? decided.length : 0,
      digest: 'b'.repeat(64), body: snap() }),
    journalExport: () => ({ ok: true, entries: [], verify: { liveChain: 1, fileReplay: { ok: true, records: 0, head: 'abcdef0123' } } }),
    _decided: () => decided,
  };
}
const LIB = {
  BODY_FACING: { down: 0, left: 1, right: 2, up: 3 },
  BODY_POSTURE: { standing: 0, sitting: 1, kneeling: 2, lying: 3, seated_meditation: 4 },
  BODY_ACTIVITY: { idle: 0, changing: 8, inspecting: 9, feeding_cat: 10, petting_cat: 11, cleaning: 12, answering_door: 13 },
  BODY_CLIP: { idle: 0, change: 8, mirror: 9, feed_cat: 10, pet_cat: 11, clean: 12, door: 13 },
};
const deepEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ================= Phase A: the visitor path ================= */
const app = await loadApp();
const { ctx } = app;
const check = makeChecker('wardrobe smoke');
app.pinEmotions();
const lastX = (t) => { const l = app.xlogOf(t); return l[l.length - 1]; };

const bridge = mockBridge();
ctx.window.TensorBeingsEngine = bridge;
ctx.window.TensorBeingsEngineLib = LIB;
ctx.engineReady = true;

/* ---- the wardrobe exposes the engine's actual clothing ---- */
check(!!app.el('wardrobeBox') && !!app.el('garmentPicks') && !!app.el('wardrobeProposeBtn'),
  'page: the wardrobe panel exists (vocab box, garment picks, propose button)');
ctx.refreshGarmentVocab();
check(deepEq(ctx.engineGarmentVocab, VOCAB),
  'vocab: the page reads the garment vocabulary from the engine bridge, all ten words');
check(app.el('garmentPicks').children.length === VOCAB.length,
  'vocab: the garment picks are exactly the engine words, no decorative extras');
check(app.el('wardrobeBox').textContent.includes('shirt, tunic, trousers, dress, robe, shoes, boots, gloves, hat, cloak'),
  'vocab: the panel prints the actual available clothing');

/* ---- every starter outfit stages a proposal in engine words ---- */
let allStaged = true;
for (const o of ctx.STARTER_OUTFITS) {
  const g = ctx.engineGarmentsForOutfit(o);
  if (!g || !g.length || g.some((w) => !VOCAB.includes(w))) allStaged = false;
}
check(allStaged, 'outfits: every starter outfit maps to garments the body record can really wear');
check(ctx.engineGarmentsForOutfit(ctx.OUTFITS[0]) === null,
  'outfits: a look with no modular wardrobe stages no engine proposal (nothing invented)');

/* ---- stage, propose, decide: the full visitor loop ---- */
const overalls = ctx.STARTER_OUTFITS.find((o) => o.name === 'Starter: Signal sky overalls');
ctx.applyOutfit(overalls);
check(!!ctx.stagedProposal && ctx.stagedProposal.origin === 'visitor'
  && deepEq(ctx.stagedProposal.garments, ['shirt', 'trousers', 'boots', 'hat']),
  'stage: staging the overalls outfit stages its engine proposal (shirt, trousers, boots, hat)');
ctx.refreshEngineBody();
check(ctx.wornOutfit() === ctx.BOOTSTRAP_OUTFIT,
  'stage: staging alone wears nothing; the bootstrap set still stands');
const propRes = ctx.onWardrobePropose();
check(propRes.ok && bridge.avatarState() === 0,
  'propose (visitor): the staged outfit is PROPOSED through the engine bridge');
const propEv = lastX('appearance_proposal');
check(!!propEv && propEv.data.origin === 'visitor' && propEv.data.originClass === 'VISITOR_SUGGESTED'
  && deepEq(propEv.data.garments, ['shirt', 'trousers', 'boots', 'hat']),
  'propose (visitor): the proposal event carries its origin and its garments');
ctx.refreshEngineBody();
check(ctx.engineBody.appearance === 'UNDECIDED' && ctx.wornOutfit() === ctx.BOOTSTRAP_OUTFIT,
  'propose: a PROPOSED record dresses nobody; the body record still reads UNDECIDED');
ctx.onAvatarDecide();
check(bridge.avatarState() === 1 && deepEq(bridge._decided(), ['shirt', 'trousers', 'boots', 'hat']),
  'decide: the decision seals the proposed garments in the engine');
check(ctx.engineBody && ctx.engineBody.appearance === 'DECIDED'
  && deepEq(ctx.engineBody.outfit, ['shirt', 'trousers', 'boots', 'hat']),
  'decide: the body record matches the committed state exactly');
check(deepEq(ctx.wornOutfit(), { hair: 'tuft', shirt: 'tee', pants: 'jeans', shoes: 'boots', hat: 'cap' }),
  'renderer: the worn outfit is the decided record read through the render map (shirt as tee, trousers as jeans, boots, hat as cap)');
const wornEv = lastX('body_worn');
check(!!wornEv && deepEq(wornEv.data.engineOutfit, ['shirt', 'trousers', 'boots', 'hat']),
  'renderer: the body_worn event carries the engine outfit, not a page copy');
const mirLine = ctx.onMirror();
check(mirLine.includes('wearing shirt, trousers, boots, hat'),
  'mirror: the reflection after the decision wears the decided outfit');

/* ---- a word the engine does not hold is refused ---- */
ctx.stageWardrobeProposal(['sweater'], 'visitor', 'an impossible outfit');
const badRes = ctx.onWardrobePropose();
check(badRes && badRes.ok === false && bridge.avatarState() === 1,
  'refusal: a garment outside the vocabulary is refused and the decided record stands');

/* ================= Phase B: the being's own path ================= */
const app2 = await loadApp();
const ctx2 = app2.ctx;
app2.pinEmotions();
const bridge2 = mockBridge();
ctx2.window.TensorBeingsEngine = bridge2;
ctx2.window.TensorBeingsEngineLib = LIB;
ctx2.engineReady = true;
ctx2.refreshGarmentVocab();

ctx2.state.cat.hunger = 10;
ctx2.state.cat.litter = 5;
ctx2.onMirror(); /* UNDECIDED look: leaves the closet question */
check(!!ctx2.appearancePonderSubject()
  && ctx2.appearancePonderSubject().subject === 'whether to visit the closet next',
  'deliberate path: the mirror look leaves the closet question, as before');
let plan = null;
for (let i = 0; i < 12 && !(plan && plan.wardrobeProposal); i++) {
  ctx2.lastDoneAt = {};
  ctx2.ACTIVITY_REGISTRY.forEach((e) => { if (e.id !== 'closet') ctx2.lastDoneAt[e.id] = Date.now(); });
  await ctx2.deliberate('wardrobe smoke battery');
  if (ctx2.lastPlan && ctx2.lastPlan.wardrobeProposal) plan = ctx2.lastPlan;
}
check(!!plan && plan.selected === 'closet' && plan.ponder && plan.ponder.appearance === true,
  'deliberate path: a cycle pondered the closet question and chose the closet');
check(!!plan && deepEq(plan.wardrobeProposal, ['shirt', 'trousers', 'shoes']),
  'deliberate path: the visit became a wardrobe proposal in engine words (shirt, trousers, shoes)');
check(bridge2.avatarState() === 0,
  'deliberate path: the being proposed it itself; the record sits PROPOSED, undecided');
const propEv2 = (() => { const l = app2.xlogOf('appearance_proposal'); return l[l.length - 1]; })();
check(!!propEv2 && propEv2.data.origin === 'deliberate' && propEv2.data.originClass === 'SCHEDULER_SELECTED',
  'deliberate path: the proposal event is badged with its true origin (deliberate, SCHEDULER_SELECTED)');
const delibEv2 = (() => { const l = app2.xlogOf('deliberate'); return l[l.length - 1]; })();
check(!!delibEv2 && deepEq(delibEv2.data.wardrobeProposal, ['shirt', 'trousers', 'shoes']),
  'deliberate path: the deliberate event records the wardrobe proposal it produced');
ctx2.onAvatarDecide();
check(bridge2.avatarState() === 1 && deepEq(bridge2._decided(), ['shirt', 'trousers', 'shoes'])
  && ctx2.engineBody && deepEq(ctx2.engineBody.outfit, ['shirt', 'trousers', 'shoes']),
  'deliberate path: the same Decide act seals the being-proposed outfit; the body record matches');

process.exit(check.finish() ? 0 : 1);
