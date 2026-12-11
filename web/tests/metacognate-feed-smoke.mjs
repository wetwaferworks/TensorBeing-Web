/* Metacognate text feed battery (JD's ruling, 2026-12-09).
 *
 * The ruling under test: any text string or chat message is fed to
 * the metacognate directly, whole; text does NOT go through
 * hemisphere interleave processing on the chat/text path; on
 * receipt the metacognate invokes deliberate in its string overload
 * form, deliberate(origin, { text, ponder: true }); the overload
 * evaluates whether the string requests one of the being's existing
 * activities (play / visit / change clothes / study, and the fuller
 * example set JD gave the same night: meditate, paint) and routes a
 * matched request through the existing activity machinery; and in
 * all cases it also ponders the string. Receipt, evaluation,
 * action and ponder all land in the page journal.
 *
 * What is asserted:
 *  (a) the evaluator: JD's example phrases match the activities he
 *      named, ordinary talk matches nothing, and the two soft
 *      patterns (meditate, study) require a request-shaped string;
 *  (b) a plain chat string reaches the metacognate whole (the
 *      journal receipt and the ponder subject are the string
 *      itself, not an interleaved half of it), is evaluated, and is
 *      pondered, in that journal order, while the chat reply keeps
 *      its existing scripted provenance;
 *  (c) the overload called directly with a paint request paints a
 *      painting that did not exist before, and ponders the string;
 *  (d) requests sent as chat are carried out: meditate, change
 *      outfit (closet), study (computer desk), play with the cat;
 *  (e) a request spoken in the room by JD (visitorSay) is received
 *      the same way and the visit is carried out while he is in;
 *  (f) the engine tree keeps the property the ruling names:
 *      pchie_it_split exists in interleave_text.c and has no
 *      callers anywhere else in the engine sources;
 *  (g) the scheduler form of deliberate() is untouched by the
 *      overload: a one-argument call starts an ordinary cycle.
 *
 * Run: node web/tests/metacognate-feed-smoke.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { loadApp, makeChecker, sleep, TESTS_DIR } from './harness.mjs';

const check = makeChecker('metacognate feed smoke');

/* ---- (a) the evaluator, at unit level ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const ev = (s) => ctx.evaluateTextRequest(s);
  check(ev('hey can you paint me a painting') && ev('hey can you paint me a painting').id === 'paint',
    'evaluator: "hey can you paint me a painting" asks for paint (JD\u2019s example)');
  check(ev("hey let's change your outfit") && ev("hey let's change your outfit").id === 'closet',
    'evaluator: "hey let\u2019s change your outfit" asks for the closet (JD\u2019s example)');
  check(ev("hey let's meditate") && ev("hey let's meditate").id === 'meditate',
    'evaluator: "hey let\u2019s meditate" asks for meditate (JD\u2019s example)');
  check(ev("let's play with the cat") && ev("let's play with the cat").id === 'catplay',
    'evaluator: "let\u2019s play with the cat" asks for catplay, not jdvisit (the specific beats the general)');
  check(ev('come visit me') && ev('come visit me').id === 'jdvisit',
    'evaluator: "come visit me" asks for a visit');
  check(ev('please study at the computer desk') && ev('please study at the computer desk').id === 'computer',
    'evaluator: "please study at the computer desk" asks for study (the computer desk)');
  check(ev('hello there') === null,
    'evaluator: ordinary talk asks for nothing');
  check(ev('I saw a painting at the museum yesterday') === null,
    'evaluator: a painting mentioned in passing is not a request to paint');
  check(ev('I meditate every morning, it is my favorite ritual') === null,
    'evaluator: talking ABOUT meditation is not a request to meditate (the soft patterns need a request shape)');
  check(ev('the shelf by the desk is dusty') === null,
    'evaluator: shelf talk without a request shape is not a study request');
}

/* ---- (b) plain chat: whole string in, evaluated, pondered ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const s = 'hello there, whole and entire, exactly as sent';
  const p = ctx.sendChat(s, null);
  const reply = await p;
  const res = await ctx.lastMetacognatePromise;
  await app.flushJournal();
  check(reply && reply.provenance === 'scripted',
    'chat: the reply path is unchanged (scripted provenance with no pack bound)');
  check(res && res.matched === null && res.acted === false && res.pondered === true && res.setAside === false,
    'chat: no activity was matched, no action was routed, and the ponder still ran');
  const receipt = app.journalOf('chat').find((e) => e.text.includes('Metacognate feed'));
  check(!!receipt && receipt.text.includes('"' + s + '"'),
    'receipt: the journal quotes the string whole, exactly as received');
  check(!!receipt && receipt.text.includes('no hemisphere interleave'),
    'receipt: the journal records that no hemisphere interleave was applied');
  check(ctx.lastPonder && ctx.lastPonder.subject === s,
    'ponder: the ponder subject is the string itself, whole');
  const halves = s.split('').filter((_, i) => i % 2 === 0).join('');
  check(ctx.lastPonder.subject !== halves && ctx.lastPonder.subject.length === s.length,
    'whole: the subject is not the every-other-character half an interleave would have produced');
  const delib = app.journalOf('deliberate').find((e) => e.text.includes('text overload'));
  check(!!delib && delib.text.includes('no activity request was found'),
    'evaluation: the deliberate entry records that no request was found in the string');
  const pond = app.journalOf('ponder').find((e) => e.text.includes('Ponder on a received string'));
  check(!!pond && pond.text.includes('"' + s + '"') && pond.text.includes('none is claimed'),
    'ponder entry: the journal ponder quotes the string whole and claims no generated reflection');
  check(receipt.seq < delib.seq && delib.seq < pond.seq,
    'sequence: receipt, then deliberate, then ponder, in the journal chain');
  const feed = app.xlogOf('metacognate_feed');
  check(feed.length === 1 && feed[0].data.text === s && feed[0].data.matched === null
    && feed[0].data.originClass === 'VISITOR_SUGGESTED',
    'xlog: the feed event carries the whole string, the null match, and the visitor class');
}

/* ---- (c) the overload directly: a paint request paints ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const artBefore = ctx.state.art.length;
  const res = await ctx.deliberate('visitor', { text: 'hey can you paint me a painting', ponder: true });
  await app.flushJournal();
  check(res && res.matched === 'paint' && res.acted === true && res.pondered === true,
    'paint: the overload matched paint, carried it out, and pondered');
  check(ctx.state.art.length === artBefore + 1,
    'paint: a painting exists that did not exist before (the act really ran through executeActivity)');
  const delib = app.journalOf('deliberate').find((e) => e.text.includes('text overload'));
  check(!!delib && delib.text.includes('Paint at the easel') && delib.text.includes('paint me'),
    'paint: the deliberate entry records the matched activity and the matched phrase');
  check(ctx.lastPonder && ctx.lastPonder.subject === 'hey can you paint me a painting',
    'paint: the ponder subject is the request string itself');
  const newArt = ctx.state.art[ctx.state.art.length - 1];
  const artEv = app.xlogOf('art_created').pop();
  check(!!newArt && newArt.origin === 'visitor' && newArt.originClass === 'VISITOR_SUGGESTED'
    && !!artEv && artEv.data.origin === 'visitor',
    'paint: the act journaled under the request\u2019s own origin (visitor / VISITOR_SUGGESTED), not the scheduler\u2019s');
}

/* ---- (d) requests sent as chat are carried out ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();

  ctx.sendChat("hey let's meditate", null);
  let res = await ctx.lastMetacognatePromise;
  await app.flushJournal();
  let delib = app.journalOf('deliberate').filter((e) => e.text.includes('text overload')).pop();
  check(res && res.matched === 'meditate' && res.acted === true && res.pondered === true,
    'meditate: the chat request was matched, carried out, and pondered');
  check(!!delib && delib.text.includes('Meditate on the cushion') && delib.text.includes('sat on the cushion'),
    'meditate: the deliberate entry records the cushion outcome');

  ctx.sendChat("hey let's change your outfit", null);
  res = await ctx.lastMetacognatePromise;
  await app.flushJournal();
  delib = app.journalOf('deliberate').filter((e) => e.text.includes('text overload')).pop();
  check(res && res.matched === 'closet' && res.acted === true,
    'outfit: the chat request was matched to the closet and carried out');
  check(!!delib && delib.text.includes('Browse the closet') && delib.text.includes('browsed the closet'),
    'outfit: the deliberate entry records the closet outcome');

  ctx.sendChat('please study at the computer desk', null);
  res = await ctx.lastMetacognatePromise;
  await app.flushJournal();
  delib = app.journalOf('deliberate').filter((e) => e.text.includes('text overload')).pop();
  check(res && res.matched === 'computer' && res.acted === true,
    'study: the chat request was matched to the computer desk and carried out');
  check(!!delib && delib.text.includes('Visit the computer desk'),
    'study: the deliberate entry records the computer desk activity');

  ctx.sendChat("let's play with the cat", null);
  res = await ctx.lastMetacognatePromise;
  await app.flushJournal();
  delib = app.journalOf('deliberate').filter((e) => e.text.includes('text overload')).pop();
  check(res && res.matched === 'catplay' && res.acted === true,
    'play: the chat request was matched to playing with the cat and carried out');
  check(!!delib && delib.text.includes('Play with the cat') && delib.text.includes('toy box'),
    'play: the deliberate entry records the toy box outcome');
  check(app.xlogOf('metacognate_feed').length === 4,
    'feed: all four chat strings were received by the metacognate');
}

/* ---- (e) speech in the room: the visit is carried out ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  /* A content, fed cat, so no care need outbids the door (the
   * jd-spawn battery's own setup). */
  ctx.state.cat = Object.assign(ctx.defaultCat(), { hunger: 20, litter: 10, happiness: 80 });
  ctx.lastDoneAt = {};
  ctx.jdKnock();
  await ctx.deliberate('metacognate-feed battery');
  check(ctx.VISITORS.jd.state === 'inroom', 'visit setup: JD is in the room');
  ctx.visitorSay('jd', 'come here, play with me');
  const res = await ctx.lastMetacognatePromise;
  await app.flushJournal();
  check(res && res.matched === 'jdvisit' && res.acted === true && res.pondered === true,
    'visit: the spoken request was matched, the being visited with JD, and the string was pondered');
  const receipt = app.journalOf('jd').find((e) => e.text.includes('Metacognate feed'));
  check(!!receipt && receipt.text.includes('come here, play with me'),
    'visit: the receipt is journaled under the room\u2019s own type (jd), quoting the string whole');
  const delib = app.journalOf('deliberate').filter((e) => e.text.includes('text overload')).pop();
  check(!!delib && delib.text.includes('Spend a moment with JD') && delib.text.includes('spent a moment with JD'),
    'visit: the deliberate entry records the visit and its outcome');
}

/* ---- (f) the engine tree: the splitter exists, uncalled ---- */
{
  const pchieDir = path.join(TESTS_DIR, '..', '..', 'engine-wasm', 'src', 'pchie');
  const files = [];
  (function walk(d) {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(c|h)$/.test(e.name)) files.push(p);
    }
  })(pchieDir);
  const splitter = files.find((f) => /interleave_text\.c$/.test(f));
  check(!!splitter && readFileSync(splitter, 'utf8').includes('pchie_it_split'),
    'engine: the interleave splitter exists in the tree (the property is non-vacuous)');
  const callers = files.filter((f) => !/interleave_text\.(c|h)$/.test(f)
    && readFileSync(f, 'utf8').includes('pchie_it_split'));
  check(callers.length === 0,
    'engine: pchie_it_split has no callers outside interleave_text.c/.h; no text path interleaves');
}

/* ---- (g) the scheduler form of deliberate() is untouched ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const feedBefore = app.xlogOf('metacognate_feed').length;
  const cyclePromise = ctx.deliberate('scheduler');
  for (let i = 0; i < 100 && !ctx.lastPlan; i++) await sleep(100);
  check(!!ctx.lastPlan && ctx.lastPlan.origin === 'scheduler',
    'scheduler form: a one-argument deliberate() starts an ordinary scheduler cycle');
  check(app.xlogOf('metacognate_feed').length === feedBefore,
    'scheduler form: the cycle was not routed through the text overload');
  await Promise.race([cyclePromise, sleep(45000)]);
}

process.exit(check.finish() ? 0 : 1);
