/* Comparative experiment runner (Executive Integration Directive,
 * Dec 8 2026, Phase 6: Verification and Comparative Research; Crew D
 * reconciliation of the Crew G scaffold, which was worded from the
 * older section 18.2 framing).
 *
 * Conditions, in the directive's words (Phase 6):
 *   Condition A: Baseline scheduler.
 *   Condition B: Residential environment.
 *   Condition C: Residential environment with knowledge acquisition.
 *
 * Mapping from the Crew G scaffold scripts onto these conditions,
 * stated explicitly:
 *   A. The scaffold's "legacy single room" run IS the baseline
 *      scheduler presentation: the same starting state, the
 *      Deliberate scheduler runs its cycles, and the visitor script
 *      visits no residence station. Nothing else in A changed.
 *   B. The scaffold's "full residence" run IS the residential
 *      environment condition: the same cycles, plus the visitor
 *      script walks the being to stations across the residence
 *      (Art Studio, Study, Meditation Space).
 *   C. The scaffold's "residence plus mocked broker" run IS the
 *      residential environment with knowledge acquisition: B's
 *      script, plus a Knowledge Broker session against a FIXED
 *      mocked fetch (a deterministic Wikipedia fixture, reproducible
 *      offline): two topics fetched, one ingredient accepted into
 *      the pantry (a decided preference formed), one recipe cooked.
 *      The broker session runs in its own vm (knowledge.js and
 *      library.js are separate page scripts, loaded the same way
 *      the phase6 battery loads them); it is not the residence
 *      page's own broker, and the record says so.
 *
 * Equivalence: every condition loads from ONE starting snapshot
 * (created once, below, from a pinned-emotion default state; its id
 * and checksum are recorded in every run header), runs the same
 * controlled visitor script core, the same controlled seed for
 * Math.random, and the same pinned experimental clock.
 *
 * Controlled experimental clock (Phase 6 requirement): the
 * Deliberate scheduler derives its per-cycle seed from Date.now()
 * by design (app.js). The harness (web/tests/harness.mjs,
 * makePinnedClock) installs a Date subclass in the vm before the
 * app loads: Date.now() and new Date() read a virtual clock that
 * starts at CLOCK.startMs and advances by CLOCK.stepMs on every
 * read. The runner installs the controlled Math.random source
 * before load too. A run is therefore reproducible end to end, and
 * the runner PROVES it on every invocation: condition A is run
 * twice in-process under the same seed and clock, and the two
 * metrics records (including the journaled deliberate seeds and the
 * journal head hash) must be identical, or the run is marked
 * reproducibility: FAILED in its own record.
 * Time sources NOT controlled by the pin, recorded honestly:
 * setTimeout / setInterval stay real Node timers (the harness
 * captures setInterval and never fires it; setTimeout drives the
 * page's travel, ponder and rest beats at their real lengths). No
 * timestamp the page records comes from a timer: every recorded
 * timestamp goes through Date, which is pinned. performance.now()
 * is not provided by the harness and is used by app.js only on
 * converter paths these scripts never take.
 *
 * Immutable run records (Phase 6 requirement): every invocation
 * APPENDS one run block to web/tests/experiment-results-2026-12-08.md
 * under a unique run identifier (run-<UTC timestamp>-seed<seed>-
 * <first 8 hex of the starting snapshot checksum>) and NEVER
 * overwrites or edits a previous run's block. The pre-existing
 * records from the overwrite era were migrated, not destroyed:
 * they are preserved verbatim in this file under the run id
 * run-legacy-2026-12-08-overwrite-era, labeled with their original
 * date and provenance.
 *
 * Script per condition (identical core; B and C add the visits;
 * C adds the broker session):
 *   1 Deliberate cycle, a mid-run snapshot, 1 Deliberate cycle,
 *   the station visits (B, C), the broker session (C), an explicit
 *   restore of the mid-run snapshot, and 1 continuation Deliberate
 *   cycle. The restore rewinds page state and journal to the
 *   snapshot point by the page's own restore semantics; the number
 *   of xlog events rewound is recorded, not hidden. The headline
 *   tallies in each record describe the final, post-restore
 *   timeline; the rewound segment's own tallies are preserved in
 *   the record's preRestoreSegment, so the two join coherently.
 *
 * Measurements (the directive's Phase 6 list), per condition:
 *   activity selection distributions: tallied from the session
 *     xlog, by origin class AND by activity id (deliberate
 *     selections, with scheduler vs model selection kept apart).
 *   preference consistency: decided preferences (art hung by
 *     decision, wardrobe garment picks, being name and color, and
 *     for C the broker pantry) at start, at the mid-run snapshot,
 *     and at end; whether every mid-run preference survived the
 *     restore and continuation.
 *   knowledge retention and retrieval (C; A and B record the
 *     honest zero of their construction): records stocked during
 *     the broker session, the accepted record retrievable by id at
 *     end of run, listed in the pantry, and retrievable through
 *     the library browse read path.
 *   reflective continuity: dream, ponder and wake journal entries
 *     present in the run, with the journal chain verification
 *     result that chains them.
 *   task performance: the scripted visitor tasks attempted vs
 *     completed (deliberate cycles run, station visits arrived,
 *     broker fetches, acceptance, recipe).
 *   journal integrity: the page's own chain verifier result at
 *     end of run (pass or fail, with the head hash and entry
 *     count), and the same before the restore.
 *   stability across restoration: the restore was journaled as a
 *     restoration (not an initialization), the journal verifies
 *     after it, and pre / post metrics join in one record.
 *   inference throughput and memory consumption: NOT measured in
 *     these scripted condition runs; no pack is bound in them.
 *     The fields say so, in words, rather than inventing numbers.
 *
 * Usage: node web/tests/experiment-runner.mjs
 */
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto, createHash } from 'node:crypto';
import path from 'node:path';
import { loadApp, WEB_DIR, sleep } from './harness.mjs';

const RESULTS_PATH = path.join(WEB_DIR, 'tests', 'experiment-results-2026-12-08.md');
const SEED = 20261208;
const CLOCK = { startMs: Date.UTC(2026, 11, 8, 12, 0, 0), stepMs: 1000 };
const SCRIPT = { deliberateCycles: 3, visitorOrigin: 'visitor button' };
const VISITS = ['easel', 'computer', 'cushion']; /* Art Studio, Study, Meditation Space */
const LEGACY_RUN_ID = 'run-legacy-2026-12-08-overwrite-era';
const NOT_MEASURED_NO_PACK = 'not measured: no pack bound in this condition run';

/* Deterministic Math.random replacement (mulberry32). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---- one equivalent starting snapshot for all conditions -------- */
const seedApp = await loadApp({ clock: CLOCK, random: mulberry32(SEED) });
seedApp.pinEmotions();
seedApp.ctx.saveNow();
const startSnapshot = await seedApp.ctx.createSnapshot('experiment-start (Phase 6)', 'system');
const startStorage = {
  'tensorpets-web-state-v1': seedApp.ctx.localStorage.getItem('tensorpets-web-state-v1'),
  'tensorpets-web-journal-v1': seedApp.ctx.localStorage.getItem('tensorpets-web-journal-v1'),
};

/* ---- helpers ------------------------------------------------------ */

/* The page's own journal chain verifier, read from its result
 * element, plus the head hash and entry count. */
async function verifyJournal(app) {
  await app.flushJournal();
  await app.ctx.verifyChain();
  const text = app.el('verifyResult').textContent;
  const j = app.ctx.journal;
  return {
    pass: /^PASS:/.test(text),
    detail: text,
    entries: j.length,
    headHash: j.length ? j[j.length - 1].hash : null,
  };
}

/* Decided preferences observable in the page state, as a sorted
 * list of stable strings: art hung by decision, the wardrobe's
 * garment picks, the being's name and color. */
function decidedPreferencesOf(ctx) {
  const out = [];
  (ctx.state.artHung || []).forEach((id, slot) => { if (id) out.push('art-hung:slot' + slot + ':' + id); });
  const w = ctx.state.wardrobe || {};
  for (const k of Object.keys(w).sort()) out.push('wardrobe:' + k + '=' + w[k]);
  out.push('being-name:' + ctx.state.beingName);
  out.push('being-color:' + ctx.state.color);
  return out.sort();
}

/* ---- the broker session for condition C (fixed mocked fetch) ---- */
function runBrokerSession() {
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const c = { console, URL, TextEncoder, TextDecoder, setTimeout, clearTimeout, AbortController, Promise, JSON, Math, Date, Map, WeakMap, Object, Array, String, Number, Error, RegExp, crypto: webcrypto, localStorage: storage,
    fetch: async (url) => {
      const title = /titles=([^&]+)/.test(url) ? decodeURIComponent(RegExp.$1) : 'Topic';
      const body = JSON.stringify({ query: { pages: [{ title, lastrevid: 7, canonicalurl: 'https://en.wikipedia.org/wiki/' + title, extract: 'A fixed fixture extract about ' + title + ', served by the experiment mock.' }] } });
      return { ok: true, status: 200, headers: { get: (n) => (n === 'content-type' ? 'application/json' : null) }, text: async () => body };
    } };
  vm.createContext(c);
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'procgen.js'), 'utf8'), c, { filename: 'procgen.js' });
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'knowledge.js'), 'utf8'), c, { filename: 'knowledge.js' });
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'library.js'), 'utf8'), c, { filename: 'library.js' });
  let t = CLOCK.startMs;
  const now = () => (t += CLOCK.stepMs);
  c.TensorKitchen.configure({ now });
  c.TensorLibrary.configure({ now });
  return (async () => {
    const K = c.TensorKitchen;
    const L = c.TensorLibrary;
    const r1 = await K.fetchIntro('Geometry', { origin: 'visitor' });
    const r2 = await K.fetchIntro('Botany', { origin: 'visitor' });
    const accepted = K.acceptIngredient(r1.ingredient_id, 'visitor');
    const recipe = await K.cook([r1.ingredient_id], 'Experiment synthesis', 'visitor');
    /* Retention and retrieval, measured at end of run through the
     * library / pantry read paths, not from the write results. */
    const held = K.getRecord(r1.ingredient_id);
    const pantryIds = K.listPantry().map((e) => e.ingredient_id);
    const browse = L.browseLibrary({});
    return {
      knowledgeRecordsHeld: K.allRecords().length,
      decidedPreferencesFormed: (accepted ? 1 : 0),
      recipesCooked: recipe ? 1 : 0,
      tasks: { attempted: 4, completed: 2 + (accepted ? 1 : 0) + (recipe ? 1 : 0) },
      retentionAndRetrieval: {
        stockedRecordIds: [r1.ingredient_id, r2.ingredient_id],
        acceptedRecordId: r1.ingredient_id,
        retrievableByIdAtEnd: !!held,
        listedInPantryAtEnd: pantryIds.includes(r1.ingredient_id),
        retrievableViaLibraryBrowseAtEnd: browse.entries.some((e) => e.ingredient_id === r1.ingredient_id),
      },
      decidedPreferenceIds: pantryIds.map((id) => 'pantry:' + id),
    };
  })();
}

/* ---- one condition's scripted session ----------------------------- */
async function runCondition(condition) {
  const app = await loadApp({ storage: { ...startStorage }, clock: CLOCK, random: mulberry32(SEED) });
  app.pinEmotions();
  const { ctx } = app;
  const xlogStart = ctx.state.xlog.length;
  const artHungStart = (ctx.state.artHung || []).filter(Boolean).length;
  const prefsAtStart = decidedPreferencesOf(ctx);
  let steps = 0;
  const tasks = { attempted: 0, completed: 0 };

  /* Phase 1: first Deliberate cycle, then the mid-run snapshot. */
  tasks.attempted++; await ctx.deliberate(SCRIPT.visitorOrigin); steps++; tasks.completed++;
  const xlogLenAtSnapshot = ctx.state.xlog.length;
  const midSnapshot = await ctx.createSnapshot('experiment-mid-run (' + condition + ')', 'system');
  steps++;
  const prefsAtMid = decidedPreferencesOf(ctx);

  /* Phase 2: second cycle, the residence visits (B, C), broker (C). */
  tasks.attempted++; await ctx.deliberate(SCRIPT.visitorOrigin); steps++; tasks.completed++;
  if (condition === 'B' || condition === 'C') {
    for (const place of VISITS) {
      tasks.attempted++;
      await ctx.goToStation(place, false);
      steps++;
      for (let i = 0; i < 40 && !(ctx.beingPlace === place && !ctx.traveling); i++) await sleep(50);
      if (ctx.beingPlace === place) tasks.completed++;
    }
  }
  let broker = { knowledgeRecordsHeld: 0, decidedPreferencesFormed: 0, recipesCooked: 0,
    tasks: { attempted: 0, completed: 0 }, retentionAndRetrieval: null, decidedPreferenceIds: [] };
  if (condition === 'C') { broker = await runBrokerSession(); steps += 4; }
  tasks.attempted += broker.tasks.attempted; tasks.completed += broker.tasks.completed;

  const journalBeforeRestore = await verifyJournal(app);
  const xlogLenBeforeRestore = ctx.state.xlog.length;
  /* The segment the restore is about to rewind, tallied now so the
   * record holds the pre-restore metrics alongside the final
   * (post-restore timeline) metrics and the two join coherently. */
  const preEvents = ctx.state.xlog.slice(xlogStart);
  const preByClass = {};
  for (const ev of preEvents) {
    const cls = ev.data && ev.data.originClass ? ev.data.originClass : '(unclassified)';
    preByClass[cls] = (preByClass[cls] || 0) + 1;
  }
  const preDeliberate = preEvents.filter((e) => e.type === 'deliberate');
  const preRestoreSegment = {
    xlogEvents: preEvents.length,
    activityCountsByOriginClass: preByClass,
    deliberateSelections: preDeliberate.map((e) => e.data.selected),
    deliberateSeedsJournaled: preDeliberate.map((e) => e.data.seed),
  };

  /* Phase 3: explicit restore of the mid-run snapshot, then a
   * continuation cycle. The restore is the page's own explicit
   * restore call; its journaling is checked below. */
  const restore = await ctx.restoreSnapshot(midSnapshot, 'visitor');
  steps++;
  await app.flushJournal();
  const journalAfterRestore = await verifyJournal(app);
  tasks.attempted++; await ctx.deliberate(SCRIPT.visitorOrigin); steps++; tasks.completed++;
  await app.flushJournal();

  const sessionEvents = ctx.state.xlog.slice(xlogStart);
  const byClass = {};
  const byActivity = {};
  for (const ev of sessionEvents) {
    const cls = ev.data && ev.data.originClass ? ev.data.originClass : '(unclassified)';
    byClass[cls] = (byClass[cls] || 0) + 1;
    if (ev.type === 'deliberate') byActivity[ev.data.selected] = (byActivity[ev.data.selected] || 0) + 1;
  }
  const artHungEnd = (ctx.state.artHung || []).filter(Boolean).length;
  const prefsAtEnd = decidedPreferencesOf(ctx)
    .concat(condition === 'C' ? broker.decidedPreferenceIds : []).sort();
  const prefsMidFull = prefsAtMid.concat(condition === 'C' ? broker.decidedPreferenceIds : []).sort();
  const midRetained = prefsMidFull.filter((p) => prefsAtEnd.includes(p));
  const journalFinal = await verifyJournal(app);
  const journalTypes = {};
  for (const e of ctx.journal) journalTypes[e.type] = (journalTypes[e.type] || 0) + 1;
  const deliberateEvents = sessionEvents.filter((e) => e.type === 'deliberate');
  const restorationLogged = ctx.state.xlog.some((e) => e.type === 'session' && e.data && e.data.action === 'snapshot-restored'
      && e.data.snapshotId === midSnapshot.id)
    && ctx.journal.some((e) => e.type === 'session' && /Restoration:/.test(e.text) && e.text.includes(midSnapshot.id));

  return {
    condition,
    conditionDefinition: condition === 'A' ? 'Baseline scheduler'
      : condition === 'B' ? 'Residential environment'
      : 'Residential environment with knowledge acquisition',
    seed: SEED,
    experimentalClock: { startMs: CLOCK.startMs, stepMs: CLOCK.stepMs, readsConsumed: app.clock.reads() },
    scriptSteps: steps,
    deliberateCycles: SCRIPT.deliberateCycles,
    activityCountsByOriginClass: byClass,
    activityCountsByActivityId: byActivity,
    deliberateSelections: deliberateEvents.map((e) => e.data.selected),
    deliberateSeedsJournaled: deliberateEvents.map((e) => e.data.seed),
    decidedPreferencesFormed: broker.decidedPreferencesFormed + Math.max(0, artHungEnd - artHungStart),
    decidedPreferencesAtStart: prefsAtStart,
    decidedPreferencesAtMidSnapshot: prefsMidFull,
    decidedPreferencesAtEnd: prefsAtEnd,
    preferenceConsistencyAcrossRestore: {
      midRunCount: prefsMidFull.length,
      retainedAfterRestoreAndContinuation: midRetained.length,
      allRetained: midRetained.length === prefsMidFull.length,
    },
    artworksCreated: ctx.state.art.length,
    knowledgeRecordsHeld: broker.knowledgeRecordsHeld,
    knowledgeRetentionAndRetrieval: broker.retentionAndRetrieval,
    inactivityOutcomesTaken: sessionEvents.filter((e) => e.type === 'inactivity').length,
    recipesCooked: broker.recipesCooked,
    reflectiveContinuity: {
      dreamJournalEntries: journalTypes.dream || 0,
      ponderJournalEntries: journalTypes.ponder || 0,
      wakeJournalEntries: journalTypes.wake || 0,
      sleepJournalEntries: journalTypes.sleep || 0,
      chainedByJournalVerification: journalFinal.pass,
    },
    taskPerformance: tasks,
    journalIntegrity: journalFinal,
    preRestoreSegment,
    restorationStability: {
      snapshotId: midSnapshot.id,
      snapshotChecksum: midSnapshot.checksum,
      restoreOk: !!restore.ok,
      journaledAsRestorationNotInitialization: restorationLogged,
      journalVerifyBeforeRestore: journalBeforeRestore,
      journalVerifyAfterRestore: journalAfterRestore,
      xlogEventsRewoundByRestore: xlogLenBeforeRestore - xlogLenAtSnapshot,
      continuationCycleRanAfterRestore: deliberateEvents.length >= 1,
    },
    inferenceThroughput: NOT_MEASURED_NO_PACK,
    memoryConsumption: NOT_MEASURED_NO_PACK,
  };
}

/* ---- reproducibility proof: condition A, twice, same everything -- */
const proofA1 = await runCondition('A');
const proofA2 = await runCondition('A');
const reproducibility = {
  condition: 'A',
  runsCompared: 2,
  identical: JSON.stringify(proofA1) === JSON.stringify(proofA2),
  deliberateSeedsRun1: proofA1.deliberateSeedsJournaled,
  deliberateSeedsRun2: proofA2.deliberateSeedsJournaled,
  journalHeadHashRun1: proofA1.journalIntegrity.headHash,
  journalHeadHashRun2: proofA2.journalIntegrity.headHash,
};
console.log('reproducibility proof (condition A x2): ' + (reproducibility.identical ? 'IDENTICAL' : 'DIFFERENT'));

/* ---- the run itself: A (the proof's first run), B, C -------------- */
const records = [proofA1];
for (const condition of ['B', 'C']) {
  records.push(await runCondition(condition));
  console.log('condition ' + condition + ' done');
}

/* ---- immutable results writing ------------------------------------ */
const runId = 'run-' + new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)
  + '-seed' + SEED + '-' + startSnapshot.checksum.slice(0, 8);

function fileHeader() {
  return [
    '# Comparative Experiment Results (Phase 6, Executive Integration Directive, Dec 8 2026)',
    '',
    'Produced by web/tests/experiment-runner.mjs. Conditions, in the',
    'directive\'s words: A = baseline scheduler, B = residential',
    'environment, C = residential environment with knowledge',
    'acquisition. Every run is appended under its own immutable run',
    'identifier; no run block is ever overwritten or edited after it',
    'is written.',
    '',
    '## Discipline (the directive, Phase 6, in its words)',
    '',
    'Negative and null results shall remain publishable.',
    '',
    'No conclusion concerning consciousness, subjective experience, or',
    'cognitive improvement shall be drawn solely from residential',
    'activity. This file draws no comparative conclusion between the',
    'conditions; it records measurements only.',
    '',
  ].join('\n');
}

function migrateLegacy(existing) {
  const original = existing.replace(/^# Comparative Experiment Scaffold Results, 2026-12-08\n/, '');
  return fileHeader() + '---\n\n## Run ' + LEGACY_RUN_ID + '\n\n'
    + 'Provenance: these are the Crew G scaffold records of 2026-12-08, '
    + 'produced under the overwrite scheme (rerunning the runner replaced '
    + 'the file). They are preserved verbatim below, unedited, as the first '
    + 'preserved run in the immutable scheme. Their original header said '
    + 'rerunning overwrites the file; that was true when they were written '
    + 'and the admission is kept as part of the record.\n\n'
    + '# Comparative Experiment Scaffold Results, 2026-12-08\n' + original;
}

let existing = existsSync(RESULTS_PATH) ? readFileSync(RESULTS_PATH, 'utf8') : null;
if (existing === null) {
  writeFileSync(RESULTS_PATH, fileHeader());
  existing = fileHeader();
} else if (!existing.includes(LEGACY_RUN_ID)) {
  writeFileSync(RESULTS_PATH, migrateLegacy(existing));
  existing = readFileSync(RESULTS_PATH, 'utf8');
  console.log('migrated the overwrite-era records into the immutable scheme as ' + LEGACY_RUN_ID);
}
if (existing.includes('## Run ' + runId + '\n')) {
  throw new Error('run id collision: ' + runId + ' is already recorded; refusing to overwrite it');
}

const block = [
  '',
  '---',
  '',
  '## Run ' + runId,
  '',
  'Starting snapshot: ' + startSnapshot.id + ' (created ' + startSnapshot.createdAt
    + ', checksum ' + startSnapshot.checksum + ', format ' + startSnapshot.format + ').',
  'Controlled seed for the harness random source: ' + SEED + ' (installed before page load).',
  'Pinned experimental clock: start ' + new Date(CLOCK.startMs).toISOString()
    + ', advancing ' + CLOCK.stepMs + ' ms per read; installed before page load.',
  'Visitor script core: ' + SCRIPT.deliberateCycles + ' Deliberate cycles at origin "'
    + SCRIPT.visitorOrigin + '" per condition, with a mid-run snapshot and an explicit',
  'restore between the second and third cycles; conditions B and C add the same station',
  'visits (' + VISITS.join(', ') + '); condition C adds the broker session (two fixture',
  'fetches, one acceptance, one recipe) in a separate knowledge.js / library.js vm.',
  '',
  'Reproducibility proof (condition A run twice in this invocation, same seed,',
  'same pinned clock):',
  '',
  '```json',
  JSON.stringify(reproducibility, null, 2),
  '```',
  '',
  '## Metrics records',
  '',
  records.map((r) => '```json\n' + JSON.stringify(r, null, 2) + '\n```').join('\n\n'),
  '',
].join('\n');
appendFileSync(RESULTS_PATH, block);
console.log('appended run ' + runId + ' to ' + RESULTS_PATH);
for (const r of records) console.log(JSON.stringify({
  condition: r.condition, deliberateSeeds: r.deliberateSeedsJournaled,
  journalPass: r.journalIntegrity.pass, restoreOk: r.restorationStability.restoreOk,
  prefsAllRetained: r.preferenceConsistencyAcrossRestore.allRetained,
}));
