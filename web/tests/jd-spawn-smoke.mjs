/* JD-spawn smoke battery — the front door, the knock, the visit.
 *
 * Recreation of the lost /tmp/jd-spawn-smoke.mjs (36 checks,
 * Dec 8 2026), rebuilt from the spawn crew's handoff report and the
 * code's current behavior, and committed so it cannot be lost again.
 *
 * The design under test (JD's direction): he does not teleport in
 * and he is not the voice in the sky when he visits. He knocks; the
 * knock is a first-class event with origin jd-at-door; the being's
 * Deliberate machinery decides whether to answer; a closed door is
 * a legitimate, recorded outcome; and everything he does inside
 * carries origin jd-in-room, distinct from sky actions.
 *
 * No adaptations were needed: the door system survived the modular
 * body and the dream port unchanged (the body even gained a 'door'
 * pose for the answering, asserted below as a bonus check).
 *
 * Pixel House Engine campaign (2026-12-09): the scene is a canvas
 * now, so the checks that read JD's DOM element read the scene
 * records instead (house.jdVisible, house.doorOpen, and, at
 * integration, house.jdPos for the movement check, whose DOM
 * reference the integration lane missed; the assertion's meaning
 * is unchanged: logic position and rendered position agree).
 *
 * Run: node web/tests/jd-spawn-smoke.mjs [path/to/app.js]
 */
import { loadApp, makeChecker, sleep } from './harness.mjs';

const app = await loadApp();
const { ctx } = app;
const check = makeChecker('jd-spawn smoke');
app.pinEmotions();
/* A content, fed cat, so no care need outbids the door below. */
ctx.state.cat = Object.assign(ctx.defaultCat(), { hunger: 20, litter: 10, happiness: 80 });
ctx.lastDoneAt = {};

const xlog = (t) => app.xlogOf(t);
const lastX = (t) => { const l = xlog(t); return l[l.length - 1]; };
const regIds = () => ctx.ACTIVITY_REGISTRY.map((e) => e.id);
const roomLogHas = (s) => ctx.roomLogItems.some((it) => it.text.includes(s));

/* ---- baseline: away means away ---- */
check(ctx.VISITORS.jd.state === 'away' && !ctx.jdInRoom(), 'baseline: JD starts away, not in the room');
check(!regIds().includes('jdvisit') && !regIds().includes('door'),
  'baseline: no presence activity and no door activity in the registry while he is away');
check(ctx.visitorSVG('jd').includes('>JD<') && ctx.visitorSVG('jd').includes('#6B7280'),
  'avatar: JD\u2019s figure carries his nameplate and his grey hoodie');
check(ctx.visitorSVG('elfie') === '', 'reserved: Elfie has no avatar; the door was built for her, she has not walked through it');

/* ---- a knock does not wake a sleeping being ---- */
ctx.resting = true; /* the knock code treats a resting being as asleep */
ctx.jdKnock();
check(lastX('knock') && lastX('knock').data.outcome === 'unanswered-asleep',
  'asleep: the knock is logged as unanswered-asleep');
check(ctx.VISITORS.jd.state === 'away' && !ctx.knockPending,
  'asleep: no pending knock is created and nobody is let in');
await app.flushJournal();
check(app.journalOf('knock').some((e) => e.text.includes('did not wake it')),
  'asleep: the journal records that the knock did not wake the being');
ctx.resting = false;
ctx.knockCooldownUntil = 0;

/* ---- the knock, pending ---- */
ctx.jdKnock();
check(ctx.VISITORS.jd.state === 'atdoor' && !!ctx.knockPending,
  'knock: JD is at the door and the knock is pending');
check(lastX('knock').data.outcome === 'pending' && lastX('knock').data.origin === 'jd-at-door',
  'knock: the event carries origin jd-at-door');
check(Math.abs(ctx.knockPending.expiresAt - ctx.knockPending.at - 45000) < 5,
  'knock: the window is the built 45 seconds');
check(app.el('jdStatus').textContent.includes('at the front door, waiting'),
  'knock: his side of the screen says he is at the door, waiting');
const pendingAt = ctx.knockPending.at;
ctx.jdKnock(); /* knocking again while waiting */
check(ctx.knockPending && ctx.knockPending.at === pendingAt
  && xlog('knock').filter((e) => e.data.outcome === 'pending').length === 1,
  'knock: a second knock while waiting is a no-op');

/* ---- the being chooses to answer ---- */
await ctx.deliberate('smoke battery');
check(ctx.VISITORS.jd.state === 'inroom' && ctx.jdInRoom(),
  'answer: the deliberate cycle let him in; he is in the room');
check(lastX('jd_spawn') && lastX('jd_spawn').data.origin === 'jd-in-room',
  'answer: the spawn event carries origin jd-in-room');
check(lastX('knock_answered') && lastX('knock_answered').data.cycleOrigin === 'smoke battery',
  'answer: the answered knock is recorded against the cycle that answered it');
const ansEv = lastX('deliberate');
check(ansEv && ansEv.data.knockPending === true && ansEv.data.answeredKnock === true
  && ansEv.data.jdInRoom === true,
  'answer: the answering cycle\u2019s log record flags the knock, the answer, and his presence');
check(ctx.house.jdVisible === true && ctx.VISITORS.jd.pos.x === 39 && ctx.VISITORS.jd.pos.y === 47,
  'answer: his avatar stands just inside the door, visible (house.jdVisible: his engine actor is spawned)');
check(ctx.house.doorOpen === true,
  'answer: the door stands open (the front-door piece\'s open state)');
check(roomLogHas('answered the door'), 'answer: the greeting is in the room log');
check(ctx.bodyPose === 'door' || ctx.AvatarState.Posture === 'reach',
  'answer (bonus, post-body): the being\u2019s body takes the door pose as it opens the door');

/* ---- presence in the being's deliberation ---- */
check(regIds().includes('jdvisit'), 'presence: "Spend a moment with JD" joins the registry while he is in');
const jdScore = ctx.scoreOne({ id: 'jdvisit', place: 'jd' }, ctx.rngFromSeed(5), Date.now());
check(jdScore.why.includes('JD is in the room'), 'presence: its rationale says why, in plain words');

/* ---- movement: targets land, the floor clamps ---- */
ctx.moveVisitor('jd', 60, 60);
check(ctx.VISITORS.jd.pos.x === 60 && ctx.VISITORS.jd.pos.y === 60 && ctx.house.jdPos && ctx.house.jdPos.x === 60 && ctx.house.jdPos.y === 60,
  'movement: a walk target lands where it was given');
ctx.moveVisitor('jd', 200, 0);
check(ctx.VISITORS.jd.pos.x === 96 && ctx.VISITORS.jd.pos.y === 29,
  'movement: the floor band clamps him (x <= 96, y >= 29); he does not climb the walls');
ctx.moveVisitor('jd', -5, 200);
check(ctx.VISITORS.jd.pos.x === 4 && ctx.VISITORS.jd.pos.y === 95,
  'movement: the clamp holds at the other corners too (x >= 4, y <= 95)');

/* ---- speech in the room ---- */
ctx.moveVisitor('jd', 85, 88); /* far corner: speaking makes the being come over */
const sayBefore = xlog('jd_say').length;
ctx.visitorSay('jd', 'Hello from inside the room');
/* The being's reply is asynchronous by design (beingSay lands it after
 * 450 ms, a typing pause); give it room before asserting on it. The
 * walk over is polled for separately below. */
await sleep(700);
check(app.el('jdCaption').textContent === 'Hello from inside the room' && app.el('jdCaption').hidden === false,
  'speech: his words appear over his head in the room');
check(xlog('jd_say').length === sayBefore + 1 && lastX('jd_say').data.origin === 'jd-in-room'
  && lastX('jd_say').data.text === 'Hello from inside the room',
  'speech: the utterance is logged with origin jd-in-room and its full text');
await app.flushJournal();
check(app.journalOf('jd').some((e) => e.text.includes('origin: jd-in-room')),
  'speech: the page journal keeps the jd-in-room origin distinct from sky actions');
const jdMsg = ctx.state.messages.filter((m) => m.from === 'jd');
const beingAfter = ctx.state.messages[ctx.state.messages.indexOf(jdMsg[jdMsg.length - 1]) + 1];
check(jdMsg.length >= 1 && beingAfter && beingAfter.from === 'being',
  'speech: the chat shows his line as JD (in the room), and the being\u2019s scripted reply follows');
/* The walk takes real time under the stroll law (route length at
 * 48 px/s; a brisk glide under the harness's reduced motion), so
 * poll for the arrival instead of assuming the old instant hop. */
for (let i = 0; i < 80 && ctx.beingPlace !== 'jd'; i++) await sleep(100);
check(ctx.beingPlace === 'jd', 'speech: the being comes over to where he is standing');

/* ---- stepping out ---- */
ctx.jdStepOut();
check(ctx.VISITORS.jd.state === 'away' && ctx.house.jdVisible === false && lastX('jd_despawn'),
  'leave: he steps out, the avatar despawns, and the leaving is logged');
check(!regIds().includes('jdvisit'), 'leave: the presence activity leaves the registry with him');
check(ctx.house.doorOpen === false,
  'leave: the door is closed again behind him');

/* ---- while away, his in-room powers are gone ---- */
const sayAway = xlog('jd_say').length;
const awayPos = { ...ctx.VISITORS.jd.pos };
ctx.visitorSay('jd', 'anyone there?');
ctx.moveVisitor('jd', 50, 50);
check(xlog('jd_say').length === sayAway
  && ctx.VISITORS.jd.pos.x === awayPos.x && ctx.VISITORS.jd.pos.y === awayPos.y,
  'away: no speech and no movement from the sky; the voice in the room requires being in it');

/* ---- a knock that expires: no answer, no forced entry ---- */
ctx.knockCooldownUntil = 0;
ctx.jdKnock();
check(ctx.VISITORS.jd.state === 'atdoor', 'expiry: he knocks again and waits');
ctx.knockPending.expiresAt = Date.now() - 1;
ctx.knockTick();
check(ctx.VISITORS.jd.state === 'away' && !ctx.knockPending && !ctx.jdInRoom(),
  'expiry: the window closes, he steps back, and no entry was forced');
check(lastX('knock').data.outcome === 'expired-unanswered',
  'expiry: the log records expired-unanswered');
await app.flushJournal();
check(app.journalOf('knock').some((e) => e.text.includes('went unanswered')),
  'expiry: the journal records the unanswered knock too; a closed door is data');
ctx.jdKnock();
check(ctx.VISITORS.jd.state === 'away' && !ctx.knockPending,
  'expiry: the door rests after a knock (cooldown); he cannot hammer on it');

/* ---- stepping away from the door ---- */
ctx.knockCooldownUntil = 0;
ctx.jdKnock();
ctx.jdStepAway();
check(ctx.VISITORS.jd.state === 'away' && lastX('knock').data.outcome === 'withdrawn',
  'withdraw: stepping away from the door is its own recorded outcome');

process.exit(check.finish() ? 0 : 1);
