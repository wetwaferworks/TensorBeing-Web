/* Cat smoke battery — Miso, Chief Purring Officer (scripted companion).
 *
 * Recreation of the lost /tmp/cat-smoke.mjs (42 checks, Dec 8 2026),
 * rebuilt from the cat crew's handoff report and the code's current
 * behavior, and committed so it cannot be lost with /tmp again.
 *
 * Adaptations to the current tree, named per the house rule:
 *  - Care acts now also drive the modular body's pose (Brief v0.1:
 *    feed -> 'feed', scoop -> 'scoop', play/visit -> 'petcat'). The
 *    original battery predates the body; two checks assert the pose
 *    wiring instead of treating it as noise.
 *  - Everything else the original asserted still exists and is
 *    asserted here in the same terms: measured drift, care resets,
 *    registry membership, the feeding deliberation, the distraction
 *    snapshot/delta method, the response cycle, sprite geometry,
 *    the laser, the log shape, and the export.
 *
 * Run: node web/tests/cat-smoke.mjs [path/to/app.js]
 */
import { loadApp, makeChecker } from './harness.mjs';

const app = await loadApp();
const { ctx } = app;
const check = makeChecker('cat smoke');
app.pinEmotions();

function resetCat(patch) {
  ctx.state.cat = Object.assign(ctx.defaultCat(), patch || {});
  ctx.catBehavior = 'idle';
  ctx.catBusyUntil = 0;
  ctx.catFx.length = 0;
  ctx.catDistractPending = null;
  ctx.catShooAt = 0;
  ctx.catPurrTicks = 0;
  ctx.catPurrLogged = false;
  ctx.laserOn = false;
  ctx.laserPos = null;
  ctx.renderCat();
}
const xlog = (t) => app.xlogOf(t);
const lastX = (t) => { const l = xlog(t); return l[l.length - 1]; };

/* ---- registry: the cat's care is in the being's Deliberate world ---- */
resetCat();
const regIds = ctx.ACTIVITY_REGISTRY.map((e) => e.id);
check(regIds.includes('catfeed') && regIds.includes('catscoop') && regIds.includes('catplay'),
  'registry: catfeed, catscoop and catplay are Deliberate activities');
check(ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'catfeed').place === 'catbowl'
  && ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'catscoop').place === 'catlitter'
  && ctx.ACTIVITY_REGISTRY.find((e) => e.id === 'catplay').place === 'cattoys',
  'registry: the care activities sit at the bowl, the litter box and the toy box');

/* ---- measured drift (the original battery's 10-minute numbers) ---- */
resetCat();
ctx.state.cat.lastTick = Date.now() - 600000;
ctx.catDrift();
check(ctx.state.cat.hunger === 48, 'drift: hunger 28 -> 48 over 10 min (rate 2.0/min)');
check(Math.abs(ctx.state.cat.litter - 20.5) < 1e-9, 'drift: litter 12 -> 20.5 over 10 min (rate 0.85/min)');
resetCat({ energy: 97 });
ctx.catBehavior = 'nap';
ctx.state.cat.lastTick = Date.now() - 600000;
ctx.catDrift();
check(ctx.state.cat.energy === 100, 'drift: nap regen caps at 100 (97 + 7/min in a nap, clamped)');
resetCat({ energy: 50 });
ctx.state.cat.lastTick = Date.now() - 600000;
ctx.catDrift();
check(ctx.state.cat.energy === 37, 'drift: awake energy 50 -> 37 over 10 min (rate -1.3/min)');

/* ---- care acts: resets, deltas, origins, the log ---- */
resetCat({ hunger: 90, happiness: 50 });
ctx.catCare('feed', 'visitor');
check(ctx.state.cat.hunger === 5, 'care: feed resets hunger 90 -> 5');
check(ctx.state.cat.happiness === 56, 'care: feed raises happiness by 6 (50 -> 56)');
resetCat({ litter: 90 });
ctx.catCare('scoop', 'visitor');
check(ctx.state.cat.litter === 0, 'care: scoop resets litter 90 -> 0');
resetCat({ happiness: 50, energy: 80 });
app.setRandom(() => 0.99); /* the toy draw lands on the toy mouse, not the laser */
ctx.catCare('play', 'visitor');
app.setRandom(Math.random);
check(ctx.state.cat.happiness === 62 && ctx.state.cat.energy === 72,
  'care: play is happiness +12 / energy -8 (50 -> 62, 80 -> 72)');
const careEv = lastX('cat_care');
check(careEv && ['hunger', 'thirst', 'happiness', 'litter', 'energy', 'scratch']
  .every((k) => typeof careEv.data.before[k] === 'number' && typeof careEv.data.after[k] === 'number'),
  'log: a care act records full six-need before/after snapshots');
await app.flushJournal();
check(app.journalOf('cat').some((e) => e.text.includes('origin: a visitor, directly')),
  'journal: care acts are journaled with their origin named');
resetCat({ hunger: 90 });
ctx.state.emotions.Satisfaction = 100;
ctx.catCare('feed', 'being-deliberate');
check(ctx.state.emotions.Satisfaction === 104,
  'care: being-performed care nudges the being (Satisfaction +4, demo mechanics)');
check(ctx.bodyPose === 'feed' || ctx.AvatarState.Posture === 'reach',
  'body (adaptation): a feed care act puts the modular body in its feeding pose');
resetCat();
ctx.catCare('scoop', 'visitor');
check(ctx.bodyPose === 'scoop', 'body (adaptation): a scoop puts the body in its cleaning pose');

/* ---- pressing needs and the feeding deliberation ---- */
resetCat({ hunger: 95 });
check(ctx.pressingCatNeed() && ctx.pressingCatNeed().activityId === 'catfeed',
  'needs: hunger 95 is a pressing need, and it is the feeding one');
resetCat({ litter: 80 });
check(ctx.pressingCatNeed() && ctx.pressingCatNeed().activityId === 'catscoop',
  'needs: litter 80 (hunger low) is the pressing scooping need');
resetCat({ hunger: 95 });
ctx.lastDoneAt = {};
const scores = ctx.scoreActivities(ctx.rngFromSeed(7)).sort((a, b) => b.total - a.total);
check(scores[0].id === 'catfeed', 'scoring: at hunger 95, Feed the cat tops the table');
check(scores[0].why.includes('95/100'), 'scoring: the rationale says so in plain words (hunger 95/100)');

resetCat({ hunger: 95 });
await ctx.deliberate('smoke battery');
check(ctx.state.cat.hunger === 5, 'deliberate: a full cycle chose to feed her (hunger 95 -> 5)');
const delibEv = lastX('deliberate');
check(delibEv && delibEv.data.ponderCat === true
  && delibEv.data.ponderSubject === 'whether to feed the cat now',
  'deliberate: the cycle\u2019s one directed ponder took the cat as its subject');
check(lastX('cat_care') && lastX('cat_care').data.origin === 'being-deliberate',
  'deliberate: the feeding care act carries origin being-deliberate');

/* ---- distraction: the controlled stimulus, measured ---- */
resetCat();
ctx.beingPlace = 'computer';
app.pinEmotions();
const anger0 = ctx.state.emotions.Anger, sat0 = ctx.state.emotions.Satisfaction,
  amu0 = ctx.state.emotions.Amusement;
ctx.catDistract('screen');
const dEv = lastX('cat_distract');
check(dEv && dEv.data.deltas.Anger === 12, 'distract: recorded Anger delta is exactly +12');
check(dEv && dEv.data.deltas.Satisfaction === -7, 'distract: recorded Satisfaction delta is exactly -7');
check(dEv && dEv.data.deltas.Amusement === 9, 'distract: recorded Amusement delta is exactly +9');
check(dEv && Object.keys(dEv.data.emotionsBefore).length === 34
  && Object.keys(dEv.data.emotionsAfter).length === 34
  && dEv.data.emotionsBefore.Anger === anger0 && dEv.data.emotionsAfter.Satisfaction === sat0 - 7
  && dEv.data.emotionsAfter.Amusement === amu0 + 9,
  'distract: both full 34-emotion vectors are recorded, and the deltas are computed from them');
check(ctx.catDistractPending && ctx.catDistractPending.target === 'screen',
  'distract: the interruption stands unanswered until the being deliberates');
check(xlog('cat_distract_start').length >= 1, 'distract: the start of the interruption is its own event');

await ctx.deliberate('smoke battery');
check(ctx.catDistractPending === null, 'response: the next deliberate cycle answers the interruption (clears it)');
check(lastX('distract_response') && typeof lastX('distract_response').data.choice === 'string',
  'response: what the being chose to do about her is recorded as data');
check(ctx.lastPlan && ctx.lastPlan.scores.some((s) => s.id === 'catshoo'),
  'response: "shoo her gently" was scored into that cycle\u2019s table');

/* ---- behavior machine: naps, moods, the sprite's body language ---- */
resetCat({ energy: 15 });
ctx.catThink();
check(['nap', 'boxnap', 'sunbathe'].includes(ctx.catBehavior),
  'behavior: a cat at energy 15 naps (bed, sunbeam or box)');
resetCat({ happiness: 20 });
check(ctx.catMood() === 'miffed' && ctx.catSVG().includes('72,38 60,31 75,27'),
  'sprite: a miffed cat flattens her ears (the miffed ear geometry is in the SVG)');
resetCat();
ctx.catBehavior = 'nap';
check(ctx.catSVG().includes('cat-zzz'), 'sprite: a sleeping cat wears her Z\u2019s');
resetCat({ hunger: 95 });
check(ctx.catMoodWord() === 'Asking', 'mood: a hungry cat is Asking');
resetCat({ hunger: 95 });
ctx.catThink();
check(ctx.catBehavior === 'seekfood' && ctx.catPos.x === ctx.CAT_SPOTS.bowl.x && ctx.catPos.y === ctx.CAT_SPOTS.bowl.y,
  'behavior: a hungry cat goes to her bowl and waits there');
resetCat({ happiness: 20 });
app.queueRandom([0.1]);
ctx.catThink();
app.setRandom(Math.random);
check(ctx.catBehavior === 'hide' && xlog('cat_hide').length >= 1,
  'behavior: a miffed cat hides in the closet, and the hiding is logged');
resetCat({ energy: 90, happiness: 80 });
app.queueRandom([0.5, 0.01]); /* pass the company roll, make the zoomies roll */
ctx.catThink();
app.setRandom(Math.random);
check(ctx.catBehavior === 'zoomies' && xlog('cat_zoomies').length >= 1,
  'behavior: a rested, happy cat gets the zoomies');
resetCat();
app.setRandom(() => 0.1);
ctx.catNap();
app.setRandom(Math.random);
await app.flushJournal();
check(ctx.catBehavior === 'boxnap' && app.journalOf('cat').some((e) => e.text.includes('Box report')),
  'behavior: she naps in the cardboard box over her bed, and the journal tells the joke plainly');

/* ---- the furniture casualty: a neglected scratching urge ---- */
resetCat({ scratch: 80, happiness: 76 });
ctx.state.emotions.Satisfaction = 100;
app.queueRandom([0.1]); /* under the 0.25 furniture threshold at her happiness */
ctx.catThink();
app.setRandom(Math.random);
check(ctx.catBehavior === 'scratchfurniture', 'scratch: urge 80 with a bad roll sends her to the furniture');
ctx.catFx.forEach((f) => { f.at = 0; });
ctx.catTick();
check(ctx.state.cat.scratch === 5 && xlog('cat_scratch_furniture').length >= 1,
  'scratch: the casualty is logged and the urge is spent (80 -> 5)');
check(ctx.state.emotions.Satisfaction === 98, 'scratch: the being feels the casualty (Satisfaction -2, demo mechanics)');

/* ---- company, petting, visiting, shooing ---- */
resetCat({ happiness: 50 });
ctx.petTheCat();
check(ctx.state.cat.happiness === 55 && lastX('cat_care').data.kind === 'petting',
  'petting: a visitor\u2019s hand is +5 happiness, logged as petting');
resetCat({ happiness: 50 });
ctx.catVisit('being-visitor');
check(ctx.state.cat.happiness === 53 && lastX('cat_care').data.kind === 'visit',
  'visit: the being visiting her corner is +3 happiness, logged as a visit');
resetCat({ happiness: 50 });
ctx.catShoo('visitor');
check(ctx.state.cat.happiness === 46 && ctx.catBehavior === 'idle' && xlog('cat_shoo').length >= 1,
  'shoo: she is sent back to her corner, briefly miffed (-4), and it is logged');
resetCat({ happiness: 60 });
ctx.catVisit('being-visitor');
ctx.catBusyUntil = Date.now() + 60000;
const satBefore = ctx.state.emotions.Satisfaction;
for (let i = 0; i < 4; i++) ctx.catThink();
check(ctx.state.emotions.Satisfaction === satBefore + 1,
  'purr: four ticks of purring beside the being nudge Satisfaction +1 (demo mechanics)');

/* ---- the laser ---- */
resetCat({ energy: 50, happiness: 50 });
ctx.setLaser(true, false);
ctx.laserPos = { x: 50, y: 60 };
ctx.chaseLaser();
check(ctx.catBehavior === 'laser' && ctx.catPos.x === 50 && ctx.catPos.y === 60,
  'laser: she chases the visitor\u2019s dot to where it sits');
check(Math.abs(ctx.state.cat.energy - 49.6) < 1e-9 && Math.abs(ctx.state.cat.happiness - 50.5) < 1e-9,
  'laser: chasing costs energy (-0.4) and buys happiness (+0.5)');
ctx.setLaser(false, false);

/* ---- the experiment log's shape, and its export ---- */
check(ctx.state.xlog.every((e) => typeof e.seq === 'number' && typeof e.ts === 'string'
  && typeof e.type === 'string' && e.data && typeof e.data === 'object'),
  'log shape: every experiment event is {seq, ts, type, data}');
const blobsBefore = app.blobs.length;
ctx.exportXlog();
check(app.blobs.length === blobsBefore + 1, 'export: the log export produces a downloadable file');
const payload = JSON.parse(await app.blobs[app.blobs.length - 1].text());
check(payload.events.length === ctx.state.xlog.length && payload.experiment === 'tensorpets-web room log'
  && typeof payload.note === 'string' && payload.note.includes('scripted stimulus'),
  'export: the JSON carries every event and its honest header note');

process.exit(check.finish() ? 0 : 1);
