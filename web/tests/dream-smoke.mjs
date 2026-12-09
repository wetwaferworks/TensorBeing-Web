/* Dream smoke battery — Rest, Sleep & Dream, and the waking ponder.
 *
 * Recreation of the lost /tmp/dream-smoke.mjs (37 checks, Dec 8 2026),
 * rebuilt from the dream crew's handoff report and the code's current
 * behavior, with the dream-port crew's substitute battery
 * (/tmp/dream-wiring-smoke.mjs, 12 checks over the port seams) folded
 * in rather than duplicated: its four source-seam checks open this
 * battery, its engine-absent fail-soft checks run against the real
 * page functions, and its mock-engine cycle runs at integration
 * level through a real sleep at the end.
 *
 * Adaptations to the current tree, named per the house rule:
 *  - Since the native port, the room's rest/sleep/dream/wake beats
 *    ALSO call the wasm engine's ops when it is loaded, fail-soft
 *    when it is not. The original battery predates the port and
 *    asserted the page cycle alone. Here the page cycle is asserted
 *    with the engine absent (its behavior is unchanged — that is the
 *    port's fail-soft contract), and the engine linkage is asserted
 *    separately with a mock bridge, which is exactly the substitute
 *    battery's coverage, promoted into the room.
 *  - Sleep durations are shrunk through the module variables
 *    (SLEEP_DURATION_MS and friends), the same lever the original
 *    battery used; the ponder and rest beats keep their real lengths.
 *
 * Run: node web/tests/dream-smoke.mjs [path/to/app.js]
 */
import { readFileSync } from 'node:fs';
import { loadApp, makeChecker, sleep, APP_PATH } from './harness.mjs';

const check = makeChecker('dream smoke');

/* ---- the port seams (from the substitute battery, verbatim checks) ---- */
const src = readFileSync(APP_PATH, 'utf8');
check(src.includes('engineRestCall(6000)'), 'seam: restBeat calls the engine rest');
check(src.includes('engineSleepBegin(SLEEP_DURATION_MS)'), 'seam: startSleep calls the engine sleep');
check(src.includes('engineDreamCall(session, cfg)'), 'seam: runDream calls the engine dream');
const wakeIdx = src.indexOf('engineWakeCall();');
const ponderIdx = src.indexOf('Waking ponder (JD');
check(wakeIdx > 0 && ponderIdx > wakeIdx, 'seam: the engine wake call precedes the waking-ponder block');

/* ---- Phase 4 audit pins (Lane C4, 2026-12-09): source seams for the
 * seven-step sequence. These pin the shape of the code the behavioral
 * sections below then exercise. Protocol evidence only: the stub
 * bridges in this battery prove the page-layer protocol, not a real
 * model demonstration. ---- */
check((src.match(/runDream\(session, cfg\);/g) || []).length === 1
  && src.includes("if (!session.dream && cfg.mode !== 'DREAM-00'"),
  'phase4 A: runDream has exactly one call site, guarded by !session.dream, so at most one dream can run per sleep and the final dream is that dream');
check(src.includes('var dream = session.dream;'),
  'phase4 B: the wake captures the sleep session\u2019s own dream object, the very record runDream produced, before the session is released');

const app = await loadApp();
const { ctx } = app;
app.pinEmotions();
const xlog = (t) => app.xlogOf(t);
const lastX = (t) => { const l = xlog(t); return l[l.length - 1]; };

/* ---- engine absent: the helpers fail soft, the room is unchanged ---- */
check(ctx.engineRestCall(6000) === null && ctx.engineSleepBegin(24000) === null
  && ctx.engineDreamCall({ id: 'sleep-0', seed: 1, dream: null }, { mode: 'DREAM-03', alpha: 0.35, baseCount: 6 }) === null
  && ctx.engineWakeCall() === null,
  'fail-soft: with no engine loaded, all four engine helpers return null and nothing throws');
check(!ctx.state.xlog.some((e) => e.type.startsWith('engine_')),
  'fail-soft: with no engine loaded, nothing is logged as an engine act');

/* ---- fragment selection: the pure, seeded heart of SER ---- */
function ev(seq, type) { return { seq, ts: new Date().toISOString(), type, data: {} }; }
const snap = [ev(1, 'session'), ev(2, 'station_visit'), ev(3, 'cat_care'), ev(4, 'ponder'),
  ev(5, 'body_pose'), ev(6, 'deliberate'), ev(7, 'jd_say'), ev(8, 'cat_distract'),
  ev(9, 'reading'), ev(10, 'maze'), ev(11, 'knock'), ev(12, 'cat_box')];
const cfgFor = (mode, extra) => Object.assign({ mode, window: 150, baseCount: 6, alpha: 0.35 }, extra || {});
const d01 = ctx.selectDreamFragments(snap, cfgFor('DREAM-01'), 42);
check(d01.eligibleCount === 10 && d01.fragments.map((f) => f.seq).join(',') === '7,8,9,10,11,12',
  'selection: DREAM-01 replays the window\u2019s most recent eligible fragments, in chronological order');
check(d01.fragments.find((f) => f.seq === 8).cls === 'emotion'
  && d01.fragments.every((f) => ['observation', 'activity', 'reading', 'gameplay', 'human', 'cat', 'ponder', 'emotion'].includes(f.cls)),
  'selection: fragments carry their addendum classes (the emotion-transition record serves the emotion class)');
const d02a = ctx.selectDreamFragments(snap, cfgFor('DREAM-02'), 42);
const d02b = ctx.selectDreamFragments(snap, cfgFor('DREAM-02'), 42);
check(JSON.stringify(d02a.fragments.map((f) => f.seq)) === JSON.stringify(d02b.fragments.map((f) => f.seq)),
  'selection: DREAM-02 is reproducible from its seed');
check(d02a.fragments.length === 6 && new Set(d02a.fragments.map((f) => f.seq)).size === 6
  && d02a.fragments.every((f) => f.seq !== 1 && f.seq !== 5),
  'selection: DREAM-02 draws its count without replacement, from eligible events only');
const snapJson = JSON.stringify(snap);
const d03a = ctx.selectDreamFragments(snap, cfgFor('DREAM-03'), 42);
const d03b = ctx.selectDreamFragments(snap, cfgFor('DREAM-03'), 42);
check(JSON.stringify(d03a.fragmentSeqs || d03a.fragments.map((f) => f.seq))
  === JSON.stringify(d03b.fragments.map((f) => f.seq)),
  'selection: DREAM-03 (randomized + alpha) is reproducible from its seed');
check(JSON.stringify(snap) === snapJson, 'selection: the snapshot is read-only; selection never mutates it');
const dWin = ctx.selectDreamFragments(snap, cfgFor('DREAM-01', { window: 5 }), 42);
check(dWin.windowUsed === 5 && dWin.eligibleCount === 5,
  'selection: the lookback window bounds what a dream may draw from');

/* ---- the bed is in the being's Deliberate world ---- */
check(ctx.ACTIVITY_REGISTRY.some((e) => e.id === 'sleep' && e.place === 'beingbed'),
  'registry: Sleep in its bed is a Deliberate activity at the being\u2019s own bed');

/* Shrink the sleep machinery (the original battery's lever). The
 * ponder (4.2 s) and rest (6 s) beats keep their real lengths. */
ctx.SLEEP_DURATION_MS = 3000;
ctx.SLEEP_DREAM_AT_MS = 800;
ctx.SLEEP_POLL_MS = 100;
ctx.WAKE_BEAT_MS = 60;

function engineerWin(winner) {
  ctx.lastRestEndAt = Date.now() - 10 * 3600000;
  ctx.state.emotions.Calmness = 40;
  ctx.lastDoneAt = {};
  ctx.ACTIVITY_REGISTRY.forEach((e) => { if (e.id !== winner) ctx.lastDoneAt[e.id] = Date.now(); });
}

/* ---- rest, chosen by a real deliberate cycle ---- */
engineerWin('rest');
await ctx.deliberate('smoke battery');
check(ctx.lastPlan && ctx.lastPlan.selected === 'rest',
  'rest: a real deliberate cycle selects Rest when rest is due and its rivals are fresh');
check(ctx.sleepState === 'awake' && Date.now() - ctx.lastRestEndAt < 60000,
  'rest: the rest beat ran and ended; the being is awake and its rest clock restarted');

/* ---- sleep, chosen by a real deliberate cycle, with a dream ---- */
engineerWin('sleep');
await ctx.deliberate('smoke battery');
check(ctx.lastPlan && ctx.lastPlan.selected === 'sleep',
  'sleep: a real deliberate cycle selects Sleep in its bed');
const dream1 = ctx.lastDream;
check(!!dream1 && dream1.classification === 'dream' && dream1.mode === 'DREAM-03'
  && dream1.rng === 'mulberry32' && typeof dream1.seed === 'number',
  'dream: the cycle\u2019s dream is recorded as its own class, with its RNG and seed');
check(dream1.alpha === 0.35 && Array.isArray(dream1.fragmentSeqs) && !!dream1.termination,
  'dream: alpha, the fragment sequence, and the termination reason are all on the record');

/* ---- a manual sleep: suspension, the knock, the cat, the guard ---- */
const prefixJson = JSON.stringify(ctx.state.xlog);
const prefixLen = ctx.state.xlog.length;
ctx.SLEEP_DURATION_MS = 6000;
ctx.SLEEP_DREAM_AT_MS = 1000;
const sleepPromise = ctx.startSleep('smoke battery', 12345);
for (let i = 0; i < 60 && ctx.sleepState !== 'sleeping'; i++) await sleep(50);
check(ctx.sleepState === 'sleeping' && !!ctx.sleepSession, 'sleep: the manual sleep is live');
const sessId = ctx.sleepSession.id, sessSeed = ctx.sleepSession.seed;
const planBefore = ctx.lastPlan;
await ctx.deliberate('smoke battery');
check(ctx.lastPlan === planBefore && app.el('delibStatus').textContent.includes('mid-'),
  'suspension: deliberation waits while the being sleeps (the cycle is refused, politely)');
check((await ctx.startSleep('smoke battery', 999)) === 'already asleep in its bed',
  'guard: a second sleep cannot start inside a sleep');
ctx.jdKnock();
check(lastX('knock') && lastX('knock').data.outcome === 'unanswered-asleep' && !!ctx.sleepSession,
  'knock: a knock during sleep does not wake the being (and the sleeper sleeps on)');
ctx.knockCooldownUntil = 0;
ctx.state.cat = Object.assign(ctx.defaultCat(), { hunger: 20, litter: 10, happiness: 76, energy: 82 });
ctx.catBehavior = 'idle';
ctx.catBusyUntil = 0;
app.queueRandom([0.05, 0.3]); /* take the bed-visit roll, choose the nap form */
ctx.catThink();
app.setRandom(Math.random);
const disturb = lastX('cat_sleep_disturbance');
check(!!disturb && disturb.data.didNotWake === true && !!ctx.sleepSession,
  'cat: she naps beside the sleeping being\u2019s bed; the event records that it did not wake it');
const outcome = await sleepPromise;
check(outcome.includes('slept in its bed') && outcome.includes('the bounded interval elapsed'),
  'sleep: the interval completes on its own bound');
const dreamsOfSession = xlog('dream').filter((e) => e.data.sleepId === sessId);
check(dreamsOfSession.length === 1, 'dream: exactly one dream cycle runs per sleep');
const dream2 = dreamsOfSession[0].data;
check(dream2.seed === sessSeed && dream2.sleepId === sessId,
  'dream: the dream carries its sleep\u2019s id and the sleep\u2019s seed');
const rebuilt = ctx.state.xlog.filter((e) => e.seq <= dream2.snapshotTipSeq);
const replayed = ctx.selectDreamFragments(rebuilt, ctx.dreamCfg(), dream2.seed);
check(JSON.stringify(replayed.fragments.map((f) => f.seq)) === JSON.stringify(dream2.fragmentSeqs),
  'reproducibility: re-running the recorded seed over the rebuilt snapshot reproduces the dream\u2019s exact fragments');
check(JSON.stringify(ctx.state.xlog.slice(0, prefixLen)) === prefixJson,
  'immutability: the experiential log\u2019s pre-sleep prefix is byte-identical after the dream (read-only means read-only)');
let chainOk = ctx.journal.length > 3;
for (let i = 0; i < ctx.journal.length && chainOk; i++) {
  const e = ctx.journal[i];
  const h = await ctx.sha256hex(e.prevHash + e.seq + '|' + e.ts + '|' + e.type + '|' + e.text);
  if (h !== e.hash) chainOk = false;
}
check(chainOk, 'immutability: the page journal\u2019s hash chain still recomputes end to end');
await app.flushJournal();
check(app.journalOf('wake').some((e) => e.text.includes('A dream occurred: ' + dream2.dreamId)),
  'wake: the journal\u2019s wake entry names the dream that occurred');
check(app.journalOf('dream').some((e) => e.text.includes('classification: Dream') && e.text.includes('not an experience')),
  'classification: the dream\u2019s journal entry declares what it is, and what it is not');

/* ---- JD's amendment: the waking ponder takes the dream as input ---- */
const dreamPonders = xlog('ponder').filter((e) => e.data.dreamId === dream2.dreamId);
check(dreamPonders.length === 1, 'amendment: exactly one ponder takes the dream as its input');
const wakeEv = xlog('wake').filter((e) => e.data.sleepId === sessId).pop();
check(!!wakeEv && dreamPonders[0].seq > wakeEv.seq,
  'amendment: the dream-ponder is sequenced after the wake');
check(!xlog('deliberate').some((e) => e.seq > dreamsOfSession[0].seq && e.seq < wakeEv.seq),
  'amendment: the dream itself produced no action while the being slept (no deliberation between dream and wake)');
check(lastX('dream_pondered') && lastX('dream_pondered').data.dreamId === dream2.dreamId
  && ctx.lastDream.ponderedOnWaking === true,
  'amendment: the dream record gains its pondered-on-waking back-reference');
ctx.lastDoneAt = {};
ctx.ACTIVITY_REGISTRY.forEach((e) => { ctx.lastDoneAt[e.id] = Date.now(); });
ctx.lastRestEndAt = Date.now();
await ctx.deliberate('smoke battery');
const postDelib = lastX('deliberate');
check(!!postDelib && dreamPonders[0].seq < postDelib.seq,
  'amendment: the dream-ponder precedes the first ordinary deliberation after waking');

/* ---- DREAM-00: the control mode dreams nothing ---- */
ctx.state.dreamCfg = { mode: 'DREAM-00', alpha: 0.35, window: 150 };
ctx.SLEEP_DURATION_MS = 1500;
ctx.SLEEP_DREAM_AT_MS = 400;
const pondersBefore = xlog('ponder').length;
const outcome00 = await ctx.startSleep('smoke battery', 777);
const sess00 = 'sleep-' + ctx.state.sleepCount;
check(outcome00.includes('DREAM-00 ran') && outcome00.includes('no dream cycle ran'),
  'DREAM-00: the sleep reports itself as the control (rest, no dream inference)');
check(!xlog('dream').some((e) => e.data.sleepId === sess00) && xlog('ponder').length === pondersBefore,
  'DREAM-00: no dream is recorded and no ponder is forced on waking');
check(!xlog('dream_pondered').some((e) => e.data.sleepId === sess00)
  && !xlog('dream_ponder_model').some((e) => e.data.sleepId === sess00),
  'phase4 E: the DREAM-00 sleep makes no ponder claim of any kind (no dream_pondered, no dream_ponder_model, not even a not-run record)');
ctx.state.dreamCfg = { mode: 'DREAM-03', alpha: 0.35, window: 150 };

/* ---- the sky Wake control: the one interruption a sleep accepts ---- */
ctx.SLEEP_DURATION_MS = 30000;
ctx.SLEEP_DREAM_AT_MS = 60000;
const longSleep = ctx.startSleep('smoke battery', 31337);
for (let i = 0; i < 60 && ctx.sleepState !== 'sleeping'; i++) await sleep(50);
ctx.wakeBeingVisitor();
const outcomeW = await longSleep;
check(outcomeW.includes('woken early') && lastX('wake_request') && lastX('wake_request').data.origin === 'visitor',
  'wake control: the visitor\u2019s instrument ends a sleep early, journaled with origin visitor');
check(ctx.sleepState === 'awake' && !ctx.sleepSession, 'wake control: the being is awake and ordinary life resumes');
ctx.SLEEP_DURATION_MS = 3000;
ctx.SLEEP_DREAM_AT_MS = 800;

/* ---- Phase 4 audit (Lane C4): the full-form waking ponder, pinned
 * with a stub generation bridge (protocol evidence, not a real model
 * demonstration). The stub implements the engine.js generation
 * contract exactly as the phase5 battery's stub does. ---- */
function makeGenStub(words) {
  const stub = {
    _state: 0, _idx: 0, _text: '', words: words || ['stub ponder text'],
    calls: [], prompt: null, seed: null, memfs: {},
    genAvailable() { return true; },
    genMissingExports() { return []; },
    genState() { return this._state; },
    memfsAdd(name, bytes) { this.memfs[name] = bytes; return { ok: true, name, bytes: bytes.length }; },
    genInit(pack, tok) { this.calls.push(['genInit', pack, tok]); this._state = 1; return { ok: true, state: 1 }; },
    genBegin(prompt, o) {
      this.calls.push(['genBegin']);
      this.prompt = prompt; this.seed = o && o.seed; this._idx = 0; this._text = ''; this._state = 2;
      return { ok: true, state: 2, seed: this.seed };
    },
    genNext() {
      if (this._idx >= this.words.length) { this._state = 3; return { ok: true, token: -1, done: true, state: 3 }; }
      this._text += this.words[this._idx];
      const tok = 100 + this._idx;
      this._idx++;
      return { ok: true, token: tok, done: false, state: 2 };
    },
    genOutputText() { return { ok: true, text: this._text, length: this._text.length }; },
  };
  return stub;
}
function gistsInOrder(prompt, fragments) {
  let last = -1;
  for (const f of fragments) {
    const i = prompt.indexOf(f.gist);
    if (i < 0 || i < last) return false;
    last = i;
  }
  return true;
}
{
  const appP = await loadApp();
  const ctxP = appP.ctx;
  appP.pinEmotions();

  /* C, unit level: the prompt builder must carry the dream's OWN
   * output, the full ordered fragment chain, however long it runs.
   * A synthetic record with long gists forces a chain well past any
   * short cap: every gist must survive, in order, with the dream id. */
  const longFrags = [];
  for (let i = 0; i < 8; i++) longFrags.push({ seq: 100 + i, type: 'reading', cls: 'reading',
    gist: 'phase4-fragment-' + i + ' ' + 'y'.repeat(160) });
  const synthPrompt = ctxP.buildDreamPonderPrompt({ id: 'dream-phase4-synth', fragments: longFrags });
  check(gistsInOrder(synthPrompt, longFrags) && synthPrompt.includes('dream-phase4-synth'),
    'phase4 C: buildDreamPonderPrompt carries EVERY fragment gist of the dream, in order, plus the dream id (no truncation of the chain)');

  /* A real dreamt sleep with a pack bound (the stub). A marker event
   * goes into the log first so the dream has a uniquely identifiable
   * fragment for the classification pin below. */
  const stubP = makeGenStub(['The dream felt like ', 'rain on warm tensors.']);
  ctxP.window.TensorBeingsEngine = stubP;
  await ctxP.genLoadLocalBytes(new Uint8Array([1]), new Uint8Array([2]), {});
  ctxP.state.dreamCfg = { mode: 'DREAM-01', alpha: 0.35, window: 150 };
  ctxP.xlog('jd_say', { text: 'an ordinary remark before sleep' });
  ctxP.xlog('jd_say', { text: 'ZEBRAQUARTZ marker remark, said just before sleep, remembered' });
  ctxP.SLEEP_DURATION_MS = 3000; ctxP.SLEEP_DREAM_AT_MS = 800; ctxP.SLEEP_POLL_MS = 100; ctxP.WAKE_BEAT_MS = 60;
  await ctxP.startSleep('visitor', 90210);
  const dreamP = ctxP.lastDream;
  check(!!dreamP && appP.xlogOf('dream').filter((e) => e.data.sleepId === dreamP.sleepId).length === 1,
    'phase4 A: exactly one dream event for this sleep, and lastDream is its record');
  check(!!dreamP && JSON.stringify(appP.xlogOf('dream')[0].data.fragments) === JSON.stringify(dreamP.fragments)
    && JSON.stringify(appP.xlogOf('dream')[0].data.fragmentSeqs) === JSON.stringify(dreamP.fragmentSeqs),
    'phase4 B: the dream event in the experiment log carries the identical fragment chain the cycle produced (nothing dropped, truncated or replaced)');
  check(!!stubP.prompt && gistsInOrder(stubP.prompt, dreamP.fragments) && stubP.prompt.includes(dreamP.id),
    'phase4 C: the waking ponder\u2019s GENERATE prompt carries every fragment gist of that sleep\u2019s dream, in order, plus the dream id');
  const ponderEvP = appP.xlogOf('ponder').filter((e) => e.data.dreamId === dreamP.id);
  check(ponderEvP.length === 1 && ponderEvP[0].data.subject.includes(dreamP.id),
    'phase4 C: the citation-only ponder\u2019s subject cites the same dream id');
  const seqP = ctxP.state.xlog.map((e) => e.type)
    .filter((t) => ['sleep', 'dream', 'wake', 'ponder', 'dream_pondered', 'dream_ponder_model'].includes(t));
  check(JSON.stringify(seqP) === JSON.stringify(['sleep', 'dream', 'wake', 'ponder', 'dream_pondered', 'dream_ponder_model']),
    'phase4 D: experiment log order for a dreamt sleep with a pack bound is sleep, dream, wake, ponder, dream_pondered, dream_ponder_model');
  check(dreamP.fragments.some((f) => f.gist.includes('ZEBRAQUARTZ')),
    'phase4 F setup: the marker remark really is one of the dream\u2019s fragments');
  const genCtxP = ctxP.buildGenContext('dream-ponder');
  check(!genCtxP.text.includes('ZEBRAQUARTZ')
    && genCtxP.memoryRefs.every((r) => !r.startsWith('dream')),
    'phase4 F: dream material never enters buildGenContext\u2019s decided memory references or its text (the dream is not decided memory)');
  await appP.flushJournal();
  const modelJournalP = appP.journalOf('ponder').find((e) => e.text.includes('MODEL_INFERENCE'));
  check(!!modelJournalP && modelJournalP.text.includes('classified as a Ponder over a Dream')
    && modelJournalP.text.includes('neither is an Experience'),
    'phase4 F: the page journal\u2019s model ponder entry classifies the material as a Ponder over a Dream, never an Experience');
  ctxP.state.dreamCfg = { mode: 'DREAM-03', alpha: 0.35, window: 150 };
}

/* ---- Phase 4 E: a sleep the visitor ends before the dream point
 * produces no ponder and no ponder claim of any kind ---- */
{
  const appW = await loadApp();
  const ctxW = appW.ctx;
  appW.pinEmotions();
  ctxW.SLEEP_DURATION_MS = 30000; ctxW.SLEEP_DREAM_AT_MS = 60000; ctxW.SLEEP_POLL_MS = 100; ctxW.WAKE_BEAT_MS = 60;
  const longSleepW = ctxW.startSleep('visitor', 5150);
  for (let i = 0; i < 60 && ctxW.sleepState !== 'sleeping'; i++) await sleep(50);
  ctxW.wakeBeingVisitor();
  const outcomeW2 = await longSleepW;
  await appW.flushJournal();
  check(outcomeW2.includes('woken early') && appW.xlogOf('dream').length === 0
    && appW.xlogOf('ponder').length === 0 && appW.xlogOf('dream_pondered').length === 0
    && appW.xlogOf('dream_ponder_model').length === 0 && appW.journalOf('ponder').length === 0,
    'phase4 E: a visitor-woken sleep with no dream produces NO waking ponder and no ponder claim of any kind');
}

/* ---- Phase 4 B: what preservation survives a reload. The saved page
 * state (experiment log) and the saved page journal are captured
 * exactly as saveNow wrote them, and a fresh page loads from them. ---- */
{
  const appR = await loadApp();
  const ctxR = appR.ctx;
  appR.pinEmotions();
  ctxR.state.dreamCfg = { mode: 'DREAM-01', alpha: 0.35, window: 150 };
  ctxR.xlog('jd_say', { text: 'a remark the reload test will dream about, kept whole' });
  ctxR.xlog('reading', { action: 'read', title: 'A Reloadable Title' });
  ctxR.SLEEP_DURATION_MS = 2500; ctxR.SLEEP_DREAM_AT_MS = 600; ctxR.SLEEP_POLL_MS = 100; ctxR.WAKE_BEAT_MS = 60;
  await ctxR.startSleep('visitor', 60606);
  await appR.flushJournal();
  const dreamR = ctxR.lastDream;
  const savedState = ctxR.localStorage.getItem('tensorpets-web-state-v1');
  const savedJournal = ctxR.localStorage.getItem('tensorpets-web-journal-v1');
  const appR2 = await loadApp({ storage: {
    'tensorpets-web-state-v1': savedState,
    'tensorpets-web-journal-v1': savedJournal,
  }});
  const reloadedDream = appR2.xlogOf('dream').find((e) => e.data.dreamId === dreamR.id);
  check(!!reloadedDream && JSON.stringify(reloadedDream.data.fragments) === JSON.stringify(dreamR.fragments)
    && JSON.stringify(reloadedDream.data.fragmentSeqs) === JSON.stringify(dreamR.fragmentSeqs),
    'phase4 B: across a reload, the persisted experiment log preserves the dream\u2019s full fragment chain byte for byte');
  check(appR2.journalOf('dream').some((e) => e.text.includes(dreamR.id))
    && appR2.journalOf('wake').some((e) => e.text.includes('A dream occurred: ' + dreamR.id))
    && appR2.journalOf('ponder').some((e) => e.text.includes(dreamR.id)),
    'phase4 B: across a reload, the persisted page journal preserves the dream entry, the wake entry naming it, and the waking ponder citing it');
}

/* ---- the engine, present: the port's linkage (substitute battery, integrated) ---- */
function mockEngine() {
  let st = 0, sleepId = 0, dreamId = 0, dreamed = false;
  const calls = [];
  return {
    calls,
    dreamState: () => st,
    rest: () => { calls.push('rest'); if (st !== 0) return { ok: false, error: 'rest: already resting' }; st = 1; return { ok: true }; },
    sleep: () => { calls.push('sleep'); if (st !== 1) return { ok: false, error: 'sleep: must rest first' }; st = 2; dreamed = false; return { ok: true, sleepId: ++sleepId }; },
    dream: () => { calls.push('dream'); if (st !== 2 || dreamed) return { ok: false, error: 'dream: refused' }; dreamed = true; return { ok: true, dreamId: ++dreamId, sleepId, eligible: 9, fragments: [1, 2, 3], generatedTokens: 0 }; },
    wake: () => { calls.push('wake'); if (st !== 1 && st !== 2) return { ok: false, error: 'wake: nothing to wake from' }; const was = dreamed; st = 0; return { ok: true, sleepId, dreamt: was, ponderOwed: was, dreamId: was ? dreamId : 0 }; },
    journalExport: () => ({ ok: true, entries: [], verify: { liveChain: 1, fileReplay: { ok: true, records: 0, head: 'abcdef0123' } } }),
  };
}
const mock = mockEngine();
ctx.window.TensorBeingsEngine = mock;
ctx.engineReady = true;
await ctx.startSleep('smoke battery', 2024);
const eSleep = lastX('engine_sleep'), eDream = lastX('engine_dream'), eWake = lastX('engine_wake');
check(!!eSleep && eSleep.data.ok === true && eSleep.data.engineSleepId === 1,
  'engine: the room\u2019s sleep seals an engine sleep alongside (event 28\u2019s web echo)');
check(!!eDream && eDream.data.pageDreamId === ctx.lastDream.id
  && ctx.lastDream.engineDreamId === 'engine-dream-1',
  'engine: the engine dream annotates the page dream record (two ledgers, two dreams, one seed)');
check(!!eWake && eWake.data.ponderOwed === true && eWake.data.dreamt === true,
  'engine: the engine wake reports the dream and the OWED ponder (event 31\u2019s citation)');
check(ctx.engineWakeCall() === null && lastX('engine_wake').data.skipped,
  'engine: a second engine wake is skipped honestly (the dreamer is already awake)');
const dreamCalls = mock.calls.filter((c) => c === 'dream').length;
check(ctx.engineDreamCall({ id: 'sleep-x', seed: 1, dream: null }, { mode: 'DREAM-00', alpha: 0.35, baseCount: 6 }) === null
  && mock.calls.filter((c) => c === 'dream').length === dreamCalls,
  'engine: DREAM-00 never calls the engine dream');

/* ---- Phase 4 D: the engine-side ordering, at the page seam. The
 * mock bridge stands in for the engine journal: its call order is
 * the order the page asked the engine to seal, SLEEP (28) then
 * DREAM (29) then WAKE (30), and the wake's own return carries the
 * PONDER_OWED citation (31) for the same dream. The engine journal's
 * internal seal order is engine-side and is covered by the engine's
 * own verification, not by this page battery. ---- */
check(mock.calls.indexOf('sleep') >= 0 && mock.calls.indexOf('sleep') < mock.calls.indexOf('dream')
  && mock.calls.indexOf('dream') < mock.calls.indexOf('wake'),
  'phase4 D: the page drives the engine in seal order: sleep (28) before dream (29) before wake (30)');
check(eSleep.seq < eDream.seq && eDream.seq < eWake.seq && eWake.data.ponderOwed === true,
  'phase4 D: the experiment log\u2019s engine echoes stand in the same order, and the wake echo carries the PONDER_OWED citation (31)');

process.exit(check.finish() ? 0 : 1);
