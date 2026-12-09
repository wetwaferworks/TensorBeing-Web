/* Phase 6 battery: Crew G (Continuity and Evaluation), 2026-12-08;
 * extended by Crew D for the Executive Integration Directive's
 * Phase 6 (Verification and Comparative Research).
 * Covers directive section 13 (snapshots, restore, quarantine),
 * section 14 (caps, budgets, concurrency), sections 13/20 (offline
 * operation), section 17 (honest paused and recovery states), and
 * the VERIFICATION-2026-12-08 findings F-3, F-4 and F-5 fixes.
 * The Crew D sections pin the comparative experiment runner's new
 * behavior: the pinned experimental clock (identical Deliberate
 * seeds and journal head hashes across loads), immutable run
 * records (unique run ids, prior records byte-identical after
 * later runs, the overwrite-era records preserved as the legacy
 * run), and cross-process reproducibility of the preserved runs.
 *
 * Run: node web/tests/phase6-smoke.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import path from 'node:path';
import { loadApp, makeChecker, WEB_DIR } from './harness.mjs';

const check = makeChecker('phase6 smoke');

/* ================= F-4: quarantine and salvage ================= */
{
  const corrupt = '{"beingName":"Broken","emotions":{corrupt here';
  const a = await loadApp({ storage: { 'tensorpets-web-state-v1': corrupt } });
  check(a.ctx.localStorage.getItem('tensorpets-web-state-quarantine-v1') === corrupt,
    'F-4: the corrupt payload survives a full load and session byte for byte under its quarantine key');
  check(a.ctx.state.beingName === 'Qweno' && a.ctx.loadRecovery.kind === 'quarantine'
    && /preserved aside/.test(a.el('saveRecoveryNotice').textContent),
    'F-4: the page starts clean only after quarantine, and the visitor notice names the preservation and where it lives');
  check(a.ctx.journal.some((e) => e.type === 'session' && /Recovery at load \(quarantine\)/.test(e.text)),
    'F-4: the quarantine is journaled as a recovery, not as a fresh initialization');
  /* A second corrupt load in the same profile must not overwrite
   * the first quarantine. */
  const corrupt2 = '### also broken ###';
  const b = await loadApp({ storage: {
    'tensorpets-web-state-v1': corrupt2,
    'tensorpets-web-state-quarantine-v1': corrupt,
  } });
  check(b.ctx.localStorage.getItem('tensorpets-web-state-quarantine-v1') === corrupt
    && b.ctx.localStorage.getItem('tensorpets-web-state-quarantine-v1-2') === corrupt2,
    'F-4: a second damaged save quarantines into the next slot; the first quarantine is never overwritten');
}
{
  const partial = { beingName: 'PartialName', color: '#FF9A3C', schemaVersion: 2,
    emotions: 'not-an-object', chatCount: 7, genCount: ' NaN-ish' };
  const a = await loadApp({ storage: { 'tensorpets-web-state-v1': JSON.stringify(partial) } });
  check(a.ctx.state.beingName === 'PartialName' && a.ctx.state.color === '#FF9A3C' && a.ctx.state.chatCount === 7,
    'F-4: a partial save salvages every field that validates (beingName, color, chatCount kept)');
  check(a.ctx.state.emotions && typeof a.ctx.state.emotions.Joy === 'number' && typeof a.ctx.state.genCount === 'number',
    'F-4: invalid fields fall back individually (emotions and genCount default; the rest of the save is untouched)');
  check(a.ctx.loadRecovery.kind === 'salvage' && a.ctx.loadRecovery.dropped.includes('emotions')
    && a.ctx.journal.some((e) => e.type === 'session' && /Recovery at load/.test(e.text)),
    'F-4: the salvage names the dropped fields in the recovery record and is journaled as a recovery');
}

/* ================= F-3: migration archive ================= */
{
  const app0 = await loadApp();
  const v1 = JSON.parse(JSON.stringify(app0.ctx.defaultState()));
  delete v1.schemaVersion;
  v1.artHung = Array.from({ length: 17 }, (_, i) => 'art-' + i);
  v1.artHungAt = Array.from({ length: 17 }, (_, i) => 100 + i);
  const a = await loadApp({ storage: { 'tensorpets-web-state-v1': JSON.stringify(v1) } });
  check(a.ctx.state.artHung.length === 15 && a.ctx.state.artOverflowArchive.length === 2
    && a.ctx.state.artOverflowArchive[1].artId === 'art-16',
    'F-3: migration archives overflow hangings (17 stored, 15 slotted, 2 archived) instead of dropping them');
}

/* ================= snapshots: create, verify, restore ================= */
{
  const a = await loadApp();
  a.ctx.state.beingName = 'SnapName';
  a.ctx.saveNow();
  const made = await a.ctx.storeSnapshotInSlot('Before the rename', 'visitor');
  check(made.ok && a.ctx.listSnapshotSlots().length === 1
    && made.snapshot.format === 'tensorbeing-residence-snapshot-v1'
    && typeof made.snapshot.checksum === 'string' && made.snapshot.checksum.length === 64,
    'snapshots: a named, versioned, checksummed snapshot is stored in a slot');
  const v = await a.ctx.verifySnapshot(made.snapshot);
  check(v.ok, 'snapshots: a fresh snapshot verifies against its checksum');

  a.ctx.state.beingName = 'ChangedName';
  a.ctx.saveNow();
  await a.flushJournal();
  const journalBefore = a.ctx.journal.length;
  const r = await a.ctx.restoreSnapshot(made.snapshot, 'visitor');
  await a.flushJournal();
  check(r.ok && a.ctx.state.beingName === 'SnapName',
    'snapshots: restore replaces current state with the snapshot state, through the explicit restore call only');
  const restores = a.xlogOf('session').filter((e) => e.data.action === 'snapshot-restored');
  check(restores.length === 1 && restores[0].data.snapshotId === made.snapshot.id
    && restores[0].data.snapshotCreatedAt === made.snapshot.createdAt
    && restores[0].data.originClass === 'VISITOR_SUGGESTED',
    'snapshots: the restoration is logged as a restoration (snapshot id and creation time, origin class VISITOR_SUGGESTED)');
  check(a.ctx.journal.length > journalBefore
    && a.ctx.journal.some((e) => e.type === 'session' && /Restoration:/.test(e.text) && e.text.includes(made.snapshot.id)),
    'snapshots: the page journal gains a Restoration entry naming the snapshot, distinct from any genesis entry');
  check(r.safetySnapshotId && a.ctx.listSnapshotSlots().some((s) => s.id === r.safetySnapshotId),
    'snapshots: a safety snapshot of the pre-restore state is stored first when a slot is free');

  /* Tampered snapshot: refused plainly, nothing changes. */
  const tampered = JSON.parse(JSON.stringify(made.snapshot));
  tampered.stores['tensorpets-web-state-v1'].value.beingName = 'ForgedName';
  const before = a.ctx.state.beingName;
  const rr = await a.ctx.restoreSnapshot(tampered, 'visitor');
  check(!rr.ok && /checksum mismatch/.test(rr.error) && a.ctx.state.beingName === before,
    'snapshots: a snapshot whose checksum fails is refused plainly and restores nothing');

  /* Older schema inside a snapshot restores through migration. */
  const app0 = await loadApp();
  const v1 = JSON.parse(JSON.stringify(app0.ctx.defaultState()));
  delete v1.schemaVersion;
  v1.beingName = 'OldSchema';
  v1.xlog = [{ seq: 1, ts: new Date().toISOString(), type: 'cat_care', data: { origin: 'visitor' } }];
  const old = await loadApp({ storage: { 'tensorpets-web-state-v1': JSON.stringify(v1) } });
  const snapV1 = await old.ctx.createSnapshot('crafted under schema v1', 'visitor');
  /* createSnapshot captured the migrated in-memory state; rebuild a
   * genuinely v1 snapshot by swapping the stored state entry back. */
  snapV1.stores['tensorpets-web-state-v1'] = { encoding: 'json', value: v1 };
  snapV1.pageSchemaVersion = 1;
  delete snapV1.checksum;
  snapV1.checksum = await old.ctx.snapshotChecksum(snapV1);
  const target = await loadApp();
  const rv = await target.ctx.restoreSnapshot(snapV1, 'visitor');
  check(rv.ok && target.ctx.state.beingName === 'OldSchema' && target.ctx.state.schemaVersion === 2
    && target.ctx.state.xlog[0].data.originClass === 'VISITOR_SUGGESTED',
    'snapshots: a snapshot taken under schema v1 restores through the v1 to v2 migration path, not around it');

  /* Slot cap: refusal, never silent eviction. */
  const c = await loadApp();
  let refused = null;
  for (let i = 0; i < 10 && !refused; i++) {
    const res = await c.ctx.storeSnapshotInSlot('slot ' + i, 'visitor');
    if (!res.ok) refused = res;
  }
  check(refused && c.ctx.listSnapshotSlots().length === c.ctx.SNAPSHOT_SLOT_MAX
    && /never evicted silently/.test(refused.error),
    'snapshots: the slot list refuses a new snapshot at its cap (' + 8 + ') instead of evicting an earlier one');
}

/* ================= generation budget (section 14) ================= */
{
  const a = await loadApp();
  check(a.ctx.SESSION_GENERATE_BUDGET === 30 && a.ctx.genBudgetRemaining() === 30,
    'budgets: the session generation budget is a named cap (30 GENERATE acts per session)');
  a.ctx.sessionGenCount = 29;
  const seed = a.ctx.nextGenSeed();
  check(typeof seed === 'number' && a.ctx.nextGenSeed() === null && a.ctx.genBudgetExhausted(),
    'budgets: the last act in the budget still seeds; the next is refused (paused), not silently run');
  a.ctx.renderGenBudgetStatus();
  check(/budget reached/.test(a.el('genBudgetStatus').textContent) && /paused/.test(a.el('genBudgetStatus').textContent),
    'budgets: the exhausted state is presented honestly as paused / budget reached, never as active cognition');
}

/* ================= knowledge caps, offline, concurrency ================= */
function loadKitchenLib(fetchImpl) {
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const c = { console, URL, TextEncoder, TextDecoder, setTimeout, clearTimeout, AbortController, Promise, JSON, Math, Date, Map, WeakMap, Object, Array, String, Number, Error, RegExp, crypto: webcrypto, localStorage: storage, fetch: fetchImpl };
  vm.createContext(c);
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'procgen.js'), 'utf8'), c, { filename: 'procgen.js' });
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'knowledge.js'), 'utf8'), c, { filename: 'knowledge.js' });
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'library.js'), 'utf8'), c, { filename: 'library.js' });
  let t = 0;
  const journalTexts = [], xlogEvents = [];
  c.TensorKitchen.configure({ now: () => (t += 1000), journal: (type, text) => journalTexts.push(text), xlog: (type, data) => xlogEvents.push({ type, data }) });
  c.TensorLibrary.configure({ journal: (type, text) => journalTexts.push(text), xlog: (type, data) => xlogEvents.push({ type, data }) });
  return { K: c.TensorKitchen, L: c.TensorLibrary, P: c.TensorProcgen, journalTexts, xlogEvents, storage };
}
const noFetch = async () => { throw new Error('fetch failed: network unreachable'); };

{
  const { K, xlogEvents } = loadKitchenLib(noFetch);
  K.LIMITS.maxFridgeEntries = 3;
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await K.stageVisitorMaterial('Item ' + i, 'text ' + i, 'visitor')).ingredient_id);
  check(K.listFridge().length === 3 && K.listFridge()[0].ingredient_id === ids[4]
    && xlogEvents.some((e) => e.type === 'knowledge_eviction' && e.data.action === 'fridge-evicted'),
    'F-5: the fridge cap evicts oldest cache-class entries first and journals the eviction in aggregate');
}
{
  const { K } = loadKitchenLib(noFetch);
  K.LIMITS.maxKnowledgeRecords = 6;
  const aRec = await K.stageVisitorMaterial('Decided A', 'a', 'visitor');
  const bRec = await K.stageVisitorMaterial('Cache B', 'b', 'visitor');
  K.acceptIngredient(aRec.ingredient_id, 'visitor');
  for (const n of ['C', 'D', 'E', 'F']) await K.stageVisitorMaterial('Cache ' + n, 'x', 'visitor');
  check(K.allRecords().length === 6, 'F-5: the record store holds at the cap while it fills');
  await K.stageVisitorMaterial('Cache G', 'g', 'visitor');
  check(K.getRecord(aRec.ingredient_id) && !K.getRecord(bRec.ingredient_id) && K.allRecords().length === 6,
    'F-5: at the record cap the oldest CACHE-class record evicts; the decided (accepted) record is never evicted');
  for (const id of K.listFridge().map((e) => e.ingredient_id)) K.acceptIngredient(id, 'visitor');
  let refused = '';
  try { await K.stageVisitorMaterial('One Too Many', 'x', 'visitor'); } catch (e) { refused = e.message; }
  check(/decided material/.test(refused) && /refusing a new cache entry/.test(refused),
    'F-5: when decided material alone fills the store, a new cache entry is refused plainly instead of evicting decided content');
}
{
  const { K, xlogEvents } = loadKitchenLib(noFetch);
  K.LIMITS.maxPantryEntries = 2;
  const r1 = await K.stageVisitorMaterial('P1', 'x', 'visitor');
  const r2 = await K.stageVisitorMaterial('P2', 'x', 'visitor');
  const r3 = await K.stageVisitorMaterial('P3', 'x', 'visitor');
  check(K.acceptIngredient(r1.ingredient_id, 'visitor') && K.acceptIngredient(r2.ingredient_id, 'visitor')
    && K.acceptIngredient(r3.ingredient_id, 'visitor') === false && K.listPantry().length === 2
    && xlogEvents.some((e) => e.data && e.data.action === 'refused-cap'),
    'F-5: the pantry cap refuses a new decided entry and says so; decided entries are never evicted to make room');
}
{
  /* Offline: fetch always rejects. Flows fail fast, the outage is
   * journaled once, cached records stay browsable, procgen works. */
  const { K, L, P, journalTexts, xlogEvents } = loadKitchenLib(noFetch);
  const held = await K.stageVisitorMaterial('Held Offline', 'cached text', 'visitor');
  let e1 = '', e2 = '';
  try { await K.fetchIntro('Geometry', { origin: 'visitor' }); } catch (e) { e1 = e.message; }
  try { await K.fetchIntro('Algebra', { origin: 'visitor' }); } catch (e) { e2 = e.message; }
  check(e1 && e2, 'offline: broker calls fail fast into errors the caller can present, never hang');
  check(journalTexts.filter((t) => /offline/.test(t)).length === 1
    && xlogEvents.filter((e) => e.type === 'knowledge_broker' && e.data.action === 'offline').length === 1,
    'offline: the outage is journaled once per outage, not per click');
  check(K.brokerStatus().offline === true, 'offline: the broker status reports the outage honestly');
  const browse = L.browseLibrary({});
  check(browse.entries.some((e) => e.ingredient_id === held.ingredient_id),
    'offline: cached records remain browsable in the Study while the network is down');
  const set = P.generateSet(42, 1);
  check(Array.isArray(set) && set.length >= 1,
    'offline: procedural exercises remain available with no network at all');
}
{
  /* Concurrency: one broker request in flight. */
  let release;
  const gate = new Promise((res) => { release = res; });
  const slowFetch = async () => {
    await gate;
    return { ok: true, status: 200,
      headers: { get: (n) => (n === 'content-type' ? 'application/json' : null) },
      text: async () => JSON.stringify({ query: { pages: [{ title: 'Slow', lastrevid: 1, canonicalurl: 'https://en.wikipedia.org/wiki/Slow', extract: 'Slow text.' }] } }) };
  };
  const { K } = loadKitchenLib(slowFetch);
  const p1 = K.fetchIntro('Slow', { origin: 'visitor' });
  await new Promise((res) => setTimeout(res, 20));
  let refused = '';
  try { await K.brokerFetch('https://en.wikipedia.org/w/api.php?action=query&format=json'); } catch (e) { refused = e.message; }
  check(/already in flight/.test(refused) && K.brokerStatus().inFlight === 1,
    'budgets: a second broker request while one is in flight is refused plainly (concurrency limit 1)');
  release();
  const rec = await p1;
  check(rec && rec.title === 'Slow' && K.brokerStatus().inFlight === 0,
    'budgets: the in-flight request completes normally once released, and the slot frees');
}

/* ================= pinned experimental clock ================= */
{
  /* Two independent page loads under the same pinned clock and the
   * same controlled random source must produce the same Deliberate
   * seed (app.js derives it from Date.now()) and the same journal
   * head hash. This is the Phase 6 controlled-clock requirement,
   * pinned at harness level. */
  const CLOCK = { startMs: Date.UTC(2026, 11, 8, 12, 0, 0), stepMs: 1000 };
  const mulberry32 = (seed) => {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const runOnce = async () => {
    const a = await loadApp({ clock: CLOCK, random: mulberry32(20261208) });
    a.pinEmotions();
    await a.ctx.deliberate('visitor button');
    await a.flushJournal();
    const ev = a.xlogOf('deliberate')[0];
    return { seed: ev && ev.data.seed, selected: ev && ev.data.selected,
      head: a.ctx.journal.length ? a.ctx.journal[a.ctx.journal.length - 1].hash : null,
      clockReads: a.clock.reads() };
  };
  const r1 = await runOnce();
  const r2 = await runOnce();
  check(typeof r1.seed === 'number' && r1.seed === r2.seed && r1.selected === r2.selected,
    'clock: two loads under the pinned experimental clock produce identical journaled Deliberate seeds (' + r1.seed + ')');
  check(r1.head && r1.head === r2.head && r1.clockReads === r2.clockReads,
    'clock: the journal head hash and the clock read count are identical across the two pinned loads');
}

/* ================= experiment results: immutable run records ===== */
{
  const resultsPath = path.join(WEB_DIR, 'tests', 'experiment-results-2026-12-08.md');
  check(existsSync(resultsPath), 'experiment: the results file exists');
  if (existsSync(resultsPath)) {
    const text = readFileSync(resultsPath, 'utf8');
    const flat = text.replace(/\s+/g, ' ');
    check(/Negative and null results shall remain publishable/.test(flat)
      && /No conclusion concerning consciousness, subjective experience, or cognitive improvement/.test(flat),
      'experiment: the results header carries the directive discipline, in its words (negative and null results remain publishable; no conclusion about consciousness, subjective experience, or cognitive improvement)');
    const runIds = [...text.matchAll(/^## Run (\S+)$/gm)].map((m) => m[1]);
    check(runIds.includes('run-legacy-2026-12-08-overwrite-era'),
      'experiment: the overwrite-era records are preserved as the legacy run, not destroyed');
    check(new Set(runIds).size === runIds.length && runIds.length >= 3,
      'experiment: every run has a unique run identifier (' + runIds.length + ' runs recorded, all ids unique)');
    const dated = runIds.filter((id) => id.startsWith('run-2026'));
    check(dated.every((id) => /-seed20261208-[0-9a-f]{8}$/.test(id)),
      'experiment: run identifiers carry the controlled seed and the starting snapshot checksum prefix');
    /* The two most recent runs must hold identical A/B/C metrics:
     * cross-process reproducibility under the pinned clock. */
    const blocks = text.split(/^## Run /m).slice(1);
    const metricsOf = (block) => [...block.matchAll(/```json\n(\{[\s\S]*?\})\n```/g)]
      .map((m) => JSON.parse(m[1])).filter((o) => o.conditionDefinition);
    const latest = blocks.filter((b) => b.startsWith('run-2026')).slice(-2).map(metricsOf);
    check(latest.length === 2 && latest.every((recs) => recs.length === 3
      && recs.map((r) => r.conditionDefinition).join('|')
        === 'Baseline scheduler|Residential environment|Residential environment with knowledge acquisition'),
      'experiment: each preserved run holds one metrics record per condition, defined in the directive\'s words (A baseline scheduler, B residential environment, C residential environment with knowledge acquisition)');
    check(latest.length === 2 && JSON.stringify(latest[0]) === JSON.stringify(latest[1]),
      'experiment: the two most recent runs are metrically identical (reproducible end to end under the pinned clock and controlled seed)');
    check(latest.length === 2 && latest[0].every((r) => r.experimentalClock
      && r.experimentalClock.startMs === Date.UTC(2026, 11, 8, 12, 0, 0)
      && r.inferenceThroughput === 'not measured: no pack bound in this condition run'),
      'experiment: records show the pinned experimental clock, and inference throughput is honestly not measured where no pack was bound');
    check(latest.length === 2 && latest[0].every((r) => r.journalIntegrity.pass
      && r.restorationStability.restoreOk && r.restorationStability.journaledAsRestorationNotInitialization),
      'experiment: every condition record shows a verified journal and a restoration journaled as a restoration');
  }
}
{
  /* Immutability, pinned behaviorally without touching the real
   * results file: copy the web tree to a temp dir, run the runner
   * there twice, and require the first run's bytes to survive the
   * second run untouched (the file only ever grows by appends). */
  const { mkdtempSync, cpSync, rmSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const tmp = mkdtempSync(path.join(tmpdir(), 'p6-runner-'));
  try {
    cpSync(WEB_DIR, path.join(tmp, 'web'), { recursive: true });
    const runnerPath = path.join(tmp, 'web', 'tests', 'experiment-runner.mjs');
    const resPath = path.join(tmp, 'web', 'tests', 'experiment-results-2026-12-08.md');
    const runIt = () => spawnSync(process.execPath, [runnerPath], { encoding: 'utf8', timeout: 300000 });
    const first = runIt();
    check(first.status === 0, 'experiment: the runner completes in a copied tree (exit 0)');
    const afterFirst = readFileSync(resPath);
    const second = runIt();
    const afterSecond = readFileSync(resPath);
    check(second.status === 0 && afterSecond.length > afterFirst.length
      && afterSecond.subarray(0, afterFirst.length).equals(afterFirst),
      'experiment: a second run appends a new run block and leaves every prior record byte-identical (never overwrites)');
    const ids = [...afterSecond.toString('utf8').matchAll(/^## Run (\S+)$/gm)].map((m) => m[1]);
    check(new Set(ids).size === ids.length,
      'experiment: run identifiers stay unique across repeated runs (' + ids.length + ' runs, all unique)');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

process.exit(check.finish() ? 0 : 1);
