/* Cat-rename smoke battery — the being may rename its cat (JD's ruling).
 *
 * Recreation of the lost /tmp/cat-rename-smoke.mjs (31 checks,
 * Dec 8 2026), rebuilt from the rename crew's handoff report and the
 * code's current behavior, and committed so it cannot be lost again.
 *
 * The ruling under test: the crew's name for her (Miso) stands, and
 * the only thing that can change it is the Tensor being itself, by its
 * own seeded draw from CAT_NAME_POOL, in a Deliberate activity whose
 * pull rises slowly with the name's tenure. A visitor may grant the
 * occasion; the visitor never picks the name. Keeping the drawn name
 * is a possible, journaled outcome, and her tenure clock is not
 * reset by a keep.
 *
 * This battery seeds localStorage with a cat record that predates
 * the nameSince field, to prove the load path patches it.
 *
 * Run: node web/tests/cat-rename-smoke.mjs [path/to/app.js]
 */
import { loadApp, makeChecker } from './harness.mjs';

const DAY = 86400000;
const storedState = {
  beingName: 'Qweno', color: '#A970FF', accessory: 'none', shape: 'orb',
  emotions: { Calmness: 150, Interest: 120, Joy: 105, Satisfaction: 110 }, pillars: {}, messages: [], chatCount: 0, shelf: [],
  cat: { name: 'Miso', hunger: 28, thirst: 20, happiness: 76, litter: 12, energy: 82, scratch: 10, lastTick: Date.now() },
  /* nameSince and renames deliberately absent: a pre-rename save */
  xlog: [], dreamCfg: { mode: 'DREAM-03', alpha: 0.35, window: 150 }, sleepCount: 0, dreamCount: 0,
};
const app = await loadApp({ storage: { 'tensorpets-web-state-v1': JSON.stringify(storedState) } });
const { ctx } = app;
const check = makeChecker('cat-rename smoke');
app.pinEmotions();

const xlog = (t) => app.xlogOf(t);
const lastX = (t) => { const l = xlog(t); return l[l.length - 1]; };
function resetCat(patch) {
  ctx.state.cat = Object.assign(ctx.defaultCat(), patch || {});
  ctx.catBehavior = 'idle';
  ctx.catBusyUntil = 0;
  ctx.catFx.length = 0;
  ctx.renderCat();
}
/* Find a seed whose first draw from the pool lands on `name`, using
 * the app's own seeded RNG (the original battery's self-calibration). */
function seedForName(name) {
  const idx = ctx.CAT_NAME_POOL.indexOf(name);
  for (let s = 1; s < 100000; s++) {
    if (Math.floor(ctx.rngFromSeed(s)() * ctx.CAT_NAME_POOL.length) === idx) return s;
  }
  throw new Error('no seed found for ' + name);
}
function renameScore(nameSince) {
  resetCat({ nameSince });
  const entry = ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'catrename');
  return ctx.scoreOne(entry, ctx.rngFromSeed(3), Date.now());
}

/* ---- the load path patches a pre-rename save ---- */
check(typeof ctx.state.cat.nameSince === 'number' && typeof ctx.state.cat.renames === 'number',
  'load: a save from before the rename system gains nameSince and renames fields');

/* ---- the pool ---- */
check(ctx.CAT_NAME_POOL.length === 16 && ctx.CAT_NAME_POOL[0] === 'Miso'
  && new Set(ctx.CAT_NAME_POOL).size === 16,
  'pool: 16 names, Miso first, no duplicates; her current name is in the pool');

/* ---- registry and scoring shape ---- */
const renEntry = ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'catrename');
check(!!renEntry && renEntry.place === 'catbed',
  'registry: catrename is a room-level activity, performed at her bed corner');
const fresh = renameScore(Date.now());
check(fresh.total < 48, 'scoring: a fresh name pulls weakly (total ' + fresh.total.toFixed(1) + ' < 48; the name is not a need)');
const aged = renameScore(Date.now() - 30 * DAY);
check(aged.total > fresh.total, 'scoring: the pull rises with tenure (30 days beats fresh)');
/* The rationale lives in the activity's scoring term; scoreOne's
 * one-line "why" only surfaces a term whose pull is strong (>= 3),
 * and the rename pull is deliberately weak, so the term text itself
 * is the honest place to assert the wording. */
resetCat({ nameSince: Date.now() - 30 * DAY });
const renTerm = ctx.ACTIVITY_DEFS.catrename.terms()[0];
check(renTerm.t.includes('Miso') && renTerm.t.includes('30 day'),
  'scoring: the rationale names her and her tenure in plain words');
const capped = renameScore(Date.now() - 365 * DAY);
check(Math.abs(capped.pull - aged.pull) < 1e-9, 'scoring: the tenure term is capped (a year pulls no harder than a month)');

/* ---- continuity: care before the rename is journaled under Miso ---- */
resetCat();
ctx.catCare('feed', 'visitor');
await app.flushJournal();
check(app.journalOf('cat').some((e) => e.text.includes('fed Miso')),
  'continuity: a pre-rename care act is journaled under the name she had then (Miso)');

/* ---- a forced change: Miso -> Nori, by the being's own draw ---- */
resetCat();
const noriSeed = seedForName('Nori');
const sinceBefore = ctx.state.cat.nameSince;
ctx.beingRenameCat('being-deliberate', ctx.rngFromSeed(noriSeed), noriSeed);
check(ctx.state.cat.name === 'Nori', 'rename: the seeded draw renamed her Miso -> Nori');
check(ctx.state.cat.renames === 1, 'rename: the rename counter moves to 1');
check(ctx.state.cat.nameSince >= sinceBefore, 'rename: her tenure clock restarts with the new name');
check(ctx.house.catPlate === 'Nori \u00B7 Chief Purring Officer',
  'rename: the gold nameplate over her bed follows (house.catPlate, the canvas scene\'s record)');
check(app.el('catCardName').textContent === 'Nori', 'rename: the cat card follows');
check(ctx.catSVG().includes('aria-label="Nori the cat'), 'rename: her sprite\u2019s aria-label follows');
check(ctx.catEl().title.includes('Nori'), 'rename: her room tooltip follows');
check(ctx.house.catPlate.includes('Nori') && ctx.catSVG().includes('Nori'),
  'rename: the living scene record (nameplate + sprite aria) is re-rendered under the new name');
const renEv = lastX('cat_rename');
check(renEv && renEv.data.from === 'Miso' && renEv.data.to === 'Nori' && renEv.data.kept === false
  && renEv.data.seed === noriSeed && renEv.data.origin === 'being-deliberate',
  'log: the rename event carries from, to, kept, the seed, and the being-deliberate origin');
await app.flushJournal();
check(app.journalOf('cat').some((e) => e.text.includes('renamed the cat "Miso" \u2192 "Nori"')
  && e.text.includes('the tensor being (deliberate)')),
  'journal: the rename is journaled with its origin');
check(ctx.ACTIVITY_DEFS.catshoo.label().includes('Nori'),
  'labels: even "shoo her gently" calls her by her current name (no frozen name in the code paths)');

/* ---- the keep outcome: a choice, with the tenure left unbroken ---- */
resetCat({ name: 'Nori', nameSince: Date.now() - 5 * DAY, renames: 1 });
const keepSeed = seedForName('Nori');
const keepSince = ctx.state.cat.nameSince;
ctx.beingRenameCat('being-deliberate', ctx.rngFromSeed(keepSeed), keepSeed);
const keepEv = lastX('cat_rename');
check(keepEv && keepEv.data.kept === true && keepEv.data.from === 'Nori' && keepEv.data.to === 'Nori',
  'keep: drawing her current name is logged as a kept choice');
check(ctx.state.cat.name === 'Nori' && ctx.state.cat.renames === 1,
  'keep: the name and the rename counter do not move');
check(ctx.state.cat.nameSince === keepSince,
  'keep: her tenure with the name is genuinely unbroken (nameSince untouched)');

/* ---- the visitor grants the occasion; the choice stays the being's ---- */
resetCat();
const renamesBefore = xlog('cat_rename').length;
await ctx.grantCatRename();
const occEv = lastX('cat_rename');
check(xlog('cat_rename').length === renamesBefore + 1 && occEv && occEv.data.origin === 'being-visitor-occasion',
  'occasion: the visitor\u2019s button produces a rename act with origin being-visitor-occasion');
await app.flushJournal();
check(app.journalOf('cat').some((e) => e.text.includes('granted the occasion')),
  'occasion: the journal says the occasion was granted and the choice was the being\u2019s');
check(!!app.el('catRenameBtn'), 'occasion: the "Let the being rename her" control exists in the cat card');

/* ---- the engineered deliberate cycle: the being chooses to rename ---- */
resetCat({ name: 'Miso', nameSince: Date.now() - 30 * DAY, renames: 0, hunger: 20, litter: 10 });
ctx.lastDoneAt = {};
ctx.ACTIVITY_REGISTRY.forEach((e) => { if (e.id !== 'catrename') ctx.lastDoneAt[e.id] = Date.now(); });
await ctx.deliberate('smoke battery');
check(ctx.lastPlan && ctx.lastPlan.selected === 'catrename',
  'deliberate: with every rival freshly done and a 30-day name, the cycle selects Rename the cat');
const cycleEv = lastX('deliberate');
check(cycleEv && cycleEv.data.seed === ctx.lastPlan.seed && cycleEv.data.selected === 'catrename'
  && cycleEv.data.catSelected === true,
  'deliberate: the log\u2019s seed matches the plan\u2019s seed, and the selection is the rename');
const cycleRen = lastX('cat_rename');
check(cycleRen && cycleRen.data.seed === ctx.lastPlan.seed && cycleRen.data.origin === 'being-deliberate',
  'deliberate: the rename the cycle performed carries the plan seed and the being-deliberate origin');

/* ---- after a rename, the living labels move and the past does not ---- */
const current = ctx.catName();
ctx.catCare('feed', 'visitor');
await app.flushJournal();
const catEntries = app.journalOf('cat');
check(catEntries.some((e) => e.text.includes('fed ' + current)),
  'after: new care is journaled under her current name (' + current + ')');
check(catEntries.some((e) => e.text.includes('fed Miso')),
  'after: the old entries still say Miso; history keeps the name she had');

process.exit(check.finish() ? 0 : 1);
