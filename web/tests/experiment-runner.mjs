/* Comparative experiment scaffold (directive section 18.2, Phase 6,
 * Crew G). This runner builds the HARNESS for the comparison Gizmo's
 * directive describes, anchored on engine-wasm/BASELINE-2026-12-08.md.
 * It does not draw, and must not be read as drawing, any conclusion
 * about the conditions.
 *
 * Conditions (the task's Phase 6 definitions):
 *   A. The baseline configuration: the same starting state presented
 *      as the legacy single room; the scheduler runs its Deliberate
 *      cycles and no residence room is visited by the visitor script.
 *   B. The full residence: the same cycles, plus the visitor script
 *      walks the being to stations across the residence's rooms
 *      (Art Studio, Study, Meditation Space) through the doorway
 *      navigation.
 *   C. The residence plus broker knowledge enabled: condition B's
 *      script, plus a Knowledge Broker session against a FIXED
 *      mocked fetch (a deterministic Wikipedia fixture, so the run
 *      is reproducible offline): two topics fetched, one ingredient
 *      accepted into the pantry (a decided preference formed), one
 *      recipe cooked.
 *
 * Equivalence: every condition loads from ONE starting snapshot
 * (created once, below, from a pinned-emotion default state; its id
 * and checksum are recorded in the results header), runs the same
 * controlled visitor script core (SCRIPT below: a fixed number of
 * Deliberate cycles with a fixed visitor origin), and uses the same
 * controlled seed for the harness's replaceable Math.random. The
 * Deliberate scheduler derives its own per-cycle seed from the wall
 * clock by design; that seed is journaled by the page itself in
 * every deliberate event, so each run's actual seeds are part of the
 * record, not hidden. Tick count is reported as script steps run.
 *
 * Each condition emits ONE comparable metrics record:
 *   activityCountsByOriginClass  (tallied from the session xlog)
 *   decidedPreferencesFormed     (pantry acceptances + reading
 *                                 intentions + artworks hung by
 *                                 decision during the session)
 *   artworksCreated              (page easel artworks at end)
 *   knowledgeRecordsHeld         (broker records at end; the page
 *                                 conditions without the broker
 *                                 report 0 by construction)
 *   inactivityOutcomesTaken      (xlog 'inactivity' events)
 *   scriptSteps, deliberateCycles
 *
 * Usage: node web/tests/experiment-runner.mjs
 * Writes web/tests/experiment-results-2026-12-08.md (dated results
 * file; rerunning overwrites it with the new run's records and says
 * so in the header).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import path from 'node:path';
import { loadApp, WEB_DIR } from './harness.mjs';

const RESULTS_PATH = path.join(WEB_DIR, 'tests', 'experiment-results-2026-12-08.md');
const SCRIPT = { deliberateCycles: 2, visitorOrigin: 'visitor button' };
const VISITS = ['easel', 'computer', 'cushion']; /* Art Studio, Study, Meditation Space */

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

/* ---- one equivalent starting snapshot for all three conditions -- */
const seedApp = await loadApp();
seedApp.pinEmotions();
seedApp.ctx.saveNow();
const startSnapshot = await seedApp.ctx.createSnapshot('experiment-start (section 18.2)', 'system');
const startStorage = {
  'tensorpets-web-state-v1': seedApp.ctx.localStorage.getItem('tensorpets-web-state-v1'),
  'tensorpets-web-journal-v1': seedApp.ctx.localStorage.getItem('tensorpets-web-journal-v1'),
};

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
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'knowledge.js'), 'utf8'), c, { filename: 'knowledge.js' });
  let t = 0;
  c.TensorKitchen.configure({ now: () => (t += 1000) });
  return (async () => {
    const K = c.TensorKitchen;
    const r1 = await K.fetchIntro('Geometry', { origin: 'visitor' });
    const r2 = await K.fetchIntro('Botany', { origin: 'visitor' });
    const accepted = K.acceptIngredient(r1.ingredient_id, 'visitor');
    const recipe = await K.cook([r1.ingredient_id], 'Experiment synthesis', 'visitor');
    return {
      knowledgeRecordsHeld: K.allRecords().length,
      decidedPreferencesFormed: (accepted ? 1 : 0),
      recipesCooked: recipe ? 1 : 0,
    };
  })();
}

/* ---- one condition's scripted session ---- */
async function runCondition(condition) {
  const app = await loadApp({ storage: { ...startStorage } });
  app.pinEmotions();
  app.setRandom(mulberry32(20261208));
  const { ctx } = app;
  const xlogStart = ctx.state.xlog.length;
  const artHungStart = (ctx.state.artHung || []).filter(Boolean).length;
  let steps = 0;
  for (let i = 0; i < SCRIPT.deliberateCycles; i++) { await ctx.deliberate(SCRIPT.visitorOrigin); steps++; }
  if (condition === 'B' || condition === 'C') {
    for (const place of VISITS) { await ctx.goToStation(place, false); steps++; }
  }
  let broker = { knowledgeRecordsHeld: 0, decidedPreferencesFormed: 0, recipesCooked: 0 };
  if (condition === 'C') { broker = await runBrokerSession(); steps += 4; }
  await app.flushJournal();
  const sessionEvents = ctx.state.xlog.slice(xlogStart);
  const byClass = {};
  for (const ev of sessionEvents) {
    const cls = ev.data && ev.data.originClass ? ev.data.originClass : '(unclassified)';
    byClass[cls] = (byClass[cls] || 0) + 1;
  }
  const artHungEnd = (ctx.state.artHung || []).filter(Boolean).length;
  return {
    condition,
    seed: 20261208,
    scriptSteps: steps,
    deliberateCycles: SCRIPT.deliberateCycles,
    activityCountsByOriginClass: byClass,
    decidedPreferencesFormed: broker.decidedPreferencesFormed + Math.max(0, artHungEnd - artHungStart),
    artworksCreated: ctx.state.art.length,
    knowledgeRecordsHeld: broker.knowledgeRecordsHeld,
    inactivityOutcomesTaken: sessionEvents.filter((e) => e.type === 'inactivity').length,
    deliberateSelections: sessionEvents.filter((e) => e.type === 'deliberate').map((e) => e.data.selected),
    recipesCooked: broker.recipesCooked,
  };
}

const records = [];
for (const condition of ['A', 'B', 'C']) {
  records.push(await runCondition(condition));
  console.log('condition ' + condition + ' done');
}

const header = [
  '# Comparative Experiment Scaffold Results, 2026-12-08',
  '',
  'Produced by web/tests/experiment-runner.mjs (directive section 18.2,',
  'anchored on engine-wasm/BASELINE-2026-12-08.md). Rerunning the runner',
  'overwrites this file with the new run\'s records.',
  '',
  'Starting snapshot: ' + startSnapshot.id + ' (created ' + startSnapshot.createdAt
    + ', checksum ' + startSnapshot.checksum + ', format ' + startSnapshot.format + ').',
  'Controlled seed for the harness random source: 20261208. Visitor script core:',
  SCRIPT.deliberateCycles + ' Deliberate cycles at origin "' + SCRIPT.visitorOrigin + '" per condition;',
  'conditions B and C add the same station visits (' + VISITS.join(', ') + '); condition C adds',
  'the broker session (two fixture fetches, one acceptance, one recipe).',
  '',
  '## Section 18.4 discipline',
  '',
  'These are scaffold outputs, not success claims. Negative or null results',
  'are publishable and stay in the file. No condition is declared better by',
  'the harness, and no conclusion about consciousness, subjective emotion',
  'or condition superiority is drawn from these numbers (directive',
  'sections 18.3 and 18.4). The numbers below are execution evidence:',
  'the scaffold ran, from one equivalent starting snapshot, and emitted',
  'one comparable metrics record per condition.',
  '',
  '## Metrics records',
  '',
];
const body = records.map((r) => '```json\n' + JSON.stringify(r, null, 2) + '\n```').join('\n\n');
writeFileSync(RESULTS_PATH, header.join('\n') + '\n' + body + '\n');
console.log('wrote ' + RESULTS_PATH);
for (const r of records) console.log(JSON.stringify(r));
