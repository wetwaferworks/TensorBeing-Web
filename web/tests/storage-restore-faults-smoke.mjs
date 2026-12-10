/* Storage fault-injection battery: Crew W1 (Gizmo review W-H4),
 * 2026-12-09.
 *
 * Gizmo's acceptance test for snapshot restore, implemented as
 * written: inject a storage failure at every write position of a
 * restore. The resulting persisted state must be either the
 * complete original state or the complete restored state, never
 * a mixture, and a failed restore must be reported as a failure
 * (and journaled as one), never as a restoration. The companion
 * W-H4 claim is covered too: a snapshot whose slot storage fails
 * is not claimed to exist.
 *
 * Write positions, in the restore's own order: each module-store
 * write (localStorage, in SNAPSHOT_STORE_KEYS order), then the
 * managed state+journal commit (one IndexedDB transaction).
 * The safety snapshot is taken out of the matrix on purpose: the
 * matrix runs fill the slot list first, so a restore proceeds
 * without one (and says so); the safety path has its own checks
 * at the end of this battery.
 *
 * Run: node web/tests/storage-restore-faults-smoke.mjs
 */
import { loadApp, makeChecker, createFakeIndexedDB } from './harness.mjs';

const check = makeChecker('storage restore fault-injection smoke');
const STATE_KEY = 'tensorpets-web-state-v1';
const JOURNAL_KEY = 'tensorpets-web-journal-v1';
const SLOTS_KEY = 'tensorbeing-snapshots-v1';
const MANAGED = [STATE_KEY, JOURNAL_KEY, SLOTS_KEY];
const ART_KEY = 'tensorbeing-artstudio-v1';
const PANTRY_KEY = 'tensorbeing-pantry-v1';

/* Build the scenario: a snapshot of the Alpha residence, then the
 * residence changed to Beta (different state bytes, a changed art
 * store, the pantry store deleted). Returns everything the checks
 * need, including the full persisted maps of both generations. */
async function buildScenario() {
  const idb = createFakeIndexedDB();
  const a = await loadApp({ idb });
  const ctx = a.ctx;
  ctx.state.beingName = 'Alpha';
  ctx.localStorage.setItem(ART_KEY, JSON.stringify({ pieces: ['alpha-piece'] }));
  ctx.localStorage.setItem(PANTRY_KEY, JSON.stringify({ items: ['alpha-item'] }));
  ctx.saveNow();
  await ctx.TensorStorage.flush();
  await a.flushJournal();
  const snap = await ctx.createSnapshot('Alpha snapshot', 'visitor');
  /* Fill the slots so the restore takes no safety snapshot (its
   * own checks live at the end of this battery). */
  for (let i = 0; i < ctx.SNAPSHOT_SLOT_MAX; i++) {
    const r = await ctx.storeSnapshotInSlot('filler ' + i, 'visitor');
    if (!r.ok) throw new Error('scenario setup failed at filler ' + i + ': ' + r.error);
  }
  const alphaMap = await persistedMap(a);
  ctx.state.beingName = 'Beta';
  ctx.localStorage.setItem(ART_KEY, JSON.stringify({ pieces: ['beta-piece'] }));
  ctx.localStorage.removeItem(PANTRY_KEY);
  ctx.saveNow();
  await ctx.TensorStorage.flush();
  await a.flushJournal();
  const betaMap = await persistedMap(a);
  return { a, ctx, idb, snap, alphaMap, betaMap };
}
async function persistedMap(a) {
  const out = {};
  for (const k of a.ctx.SNAPSHOT_STORE_KEYS) {
    out[k] = MANAGED.includes(k)
      ? await a.ctx.TensorStorage.readCommitted(k)
      : a.ctx.localStorage.getItem(k);
  }
  return out;
}
function mapsEqual(x, y) {
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  for (const k of keys) if (x[k] !== y[k]) return false;
  return true;
}
function mapDiff(x, y) {
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].filter((k) => x[k] !== y[k]);
}
/* Wrap the app's localStorage so the Nth write (setItem or
 * removeItem) to a module store throws, as storage pressure
 * would. Managed keys are not counted: they do not travel through
 * localStorage writes in the restore. */
function armLocalStorageFault(a, n) {
  const ls = a.ctx.localStorage;
  const origSet = ls.setItem, origDel = ls.removeItem;
  let count = 0;
  const counted = (fn) => (k, v) => {
    if (!MANAGED.includes(k)) {
      if (count === n) { count++; throw new Error('injected storage failure at module write ' + n); }
      count++;
    }
    return fn(k, v);
  };
  ls.setItem = counted(origSet);
  ls.removeItem = counted(origDel);
  return () => { ls.setItem = origSet; ls.removeItem = origDel; };
}

/* Control: an unfaulted restore lands the complete Alpha
 * generation. The persisted state and journal afterwards are
 * the snapshot's, plus exactly the restoration's own records
 * (the snapshot-restored event and the Restoration journal
 * entry), which is what a restoration is supposed to add. */
{
  const { a, ctx, snap, alphaMap } = await buildScenario();
  const r = await ctx.restoreSnapshot(snap, 'visitor');
  await a.flushJournal();
  await ctx.TensorStorage.flush();
  const after = await persistedMap(a);
  const moduleKeys = ctx.SNAPSHOT_STORE_KEYS.filter((k) => !MANAGED.includes(k));
  const modulesMatch = moduleKeys.every((k) => after[k] === alphaMap[k]);
  const aState = JSON.parse(alphaMap[STATE_KEY]);
  const bState = JSON.parse(after[STATE_KEY]);
  const stripLog = (s) => { const c = { ...s }; delete c.xlog; return c; };
  const aJournal = JSON.parse(alphaMap[JOURNAL_KEY]);
  const bJournal = JSON.parse(after[JOURNAL_KEY]);
  check(r.ok && ctx.state.beingName === 'Alpha' && modulesMatch
    && JSON.stringify(stripLog(aState)) === JSON.stringify(stripLog(bState))
    && bState.xlog.some((e) => e.type === 'session' && e.data.action === 'snapshot-restored')
    && bJournal.length === aJournal.length + 1
    && JSON.stringify(bJournal.slice(0, aJournal.length)) === JSON.stringify(aJournal)
    && /Restoration:/.test(bJournal[bJournal.length - 1].text),
    'control: an unfaulted restore lands the complete snapshot generation (state, journal, and module stores), plus only the restoration\'s own records');
  check(r.safetySnapshotId === null
    && ctx.journal.some((e) => e.type === 'session' && /Restoration:/.test(e.text) && /No safety snapshot could be stored first/.test(e.text)),
    'control: with the slot list full, the restoration journal says plainly that no safety snapshot could be stored first');
}

/* The matrix: a failure at every module-store write position. */
{
  const moduleWrites = 16; /* SNAPSHOT_STORE_KEYS minus state, journal, and the slots key */
  let allHeld = true;
  let detail = '';
  for (let pos = 0; pos < moduleWrites; pos++) {
    const { a, ctx, snap, betaMap } = await buildScenario();
    const disarm = armLocalStorageFault(a, pos);
    const r = await ctx.restoreSnapshot(snap, 'visitor');
    disarm();
    const after = await persistedMap(a);
    const held = !r.ok && mapsEqual(after, betaMap) && ctx.state.beingName === 'Beta'
      && a.xlogOf('session').some((e) => e.data.action === 'snapshot-restore-failed')
      && !a.xlogOf('session').some((e) => e.data.action === 'snapshot-restored');
    if (!held) {
      allHeld = false;
      detail = 'position ' + pos + ': ok=' + r.ok + ', name=' + ctx.state.beingName
        + ', differing stores: ' + mapDiff(after, betaMap).join(', ');
      break;
    }
  }
  check(allHeld, 'fault matrix: a failure at any of the ' + moduleWrites + ' module-store write positions leaves the complete original generation, reports failure, and journals a failure (never a restoration)' + (detail ? ' [' + detail + ']' : ''));
}

/* The managed commit itself fails (the IndexedDB transaction
 * aborts): the module stores written before it roll back, and the
 * original generation survives whole. */
{
  const { a, ctx, idb, snap, betaMap } = await buildScenario();
  idb.failPutsWhen((k) => k === STATE_KEY);
  const r = await ctx.restoreSnapshot(snap, 'visitor');
  idb.clearPutFaults();
  const after = await persistedMap(a);
  check(!r.ok && mapsEqual(after, betaMap) && ctx.state.beingName === 'Beta'
    && a.xlogOf('session').some((e) => e.data.action === 'snapshot-restore-failed'),
    'fault matrix: a failure inside the managed state+journal transaction aborts it and rolls the module stores back to the complete original generation');
}

/* The safety snapshot's own storage fails: the restore still
 * succeeds (the visitor ordered it), claims no safety snapshot,
 * and the journal entry says storage refused it. */
{
  const idb = createFakeIndexedDB();
  const a = await loadApp({ idb });
  const ctx = a.ctx;
  ctx.state.beingName = 'Alpha';
  ctx.saveNow();
  await ctx.TensorStorage.flush();
  const snap = await ctx.createSnapshot('Alpha snapshot', 'visitor');
  ctx.state.beingName = 'Beta';
  ctx.saveNow();
  await ctx.TensorStorage.flush();
  await a.flushJournal();
  idb.failPutsWhen((k) => k === SLOTS_KEY);
  const r = await ctx.restoreSnapshot(snap, 'visitor');
  idb.clearPutFaults();
  await a.flushJournal();
  check(r.ok && r.safetySnapshotId === null && ctx.state.beingName === 'Alpha'
    && ctx.journal.some((e) => e.type === 'session' && /Restoration:/.test(e.text) && /No safety snapshot could be stored first/.test(e.text)),
    'safety snapshot: when its storage fails, the restore proceeds, claims no safety snapshot, and the journal says storage refused it');
}

/* The slot-claim half of W-H4: when the slot list cannot be
 * stored, storeSnapshotInSlot reports failure and no snapshot is
 * claimed to exist. */
{
  const idb = createFakeIndexedDB();
  const a = await loadApp({ idb });
  const ctx = a.ctx;
  await ctx.TensorStorage.flush();
  idb.failNextPuts(1000);
  const r = await ctx.storeSnapshotInSlot('Doomed snapshot', 'visitor');
  idb.clearPutFaults();
  check(!r.ok && /could not be stored/.test(r.error) && ctx.listSnapshotSlots().length === 0
    && a.xlogOf('session').some((e) => e.data.action === 'snapshot-store-failed'),
    'slot claim: a snapshot whose slot storage fails is reported as a failure and is not claimed to exist');
}

process.exit(check.finish() ? 0 : 1);
