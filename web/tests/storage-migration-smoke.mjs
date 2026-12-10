/* Storage migration battery: Crew W1 (Gizmo review W-H3), 2026-12-09.
 *
 * The first boot of the transactional page against a legacy
 * profile must carry the visitor's state and journal from
 * localStorage into IndexedDB intact, verify the migration
 * against the journal hash chain, and only then retire the legacy
 * copies. A journal whose chain does not verify refuses the
 * migration: nothing is retired, nothing is overwritten, and the
 * session runs on the legacy records with the refusal surfaced.
 * A pre-existing quarantine record is the visitor's too and must
 * survive. Writer ownership is exclusive: a second tab learns it
 * is not the writer and its commits are refused, not raced.
 *
 * Run: node web/tests/storage-migration-smoke.mjs
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import path from 'node:path';
import { loadApp, makeChecker, createFakeIndexedDB, WEB_DIR } from './harness.mjs';

const check = makeChecker('storage migration smoke');
const STATE_KEY = 'tensorpets-web-state-v1';
const JOURNAL_KEY = 'tensorpets-web-journal-v1';
const QUARANTINE_KEY = 'tensorpets-web-state-quarantine-v1';
const SLOTS_KEY = 'tensorbeing-snapshots-v1';
const DB_NAME = 'tensorbeing-web-store-v1';

/* ---------- module-level: storage.js on its own ---------- */
async function sha256hex(str) {
  const buf = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
const ZERO = '0'.repeat(64);
async function verifyJournalEntries(entries) {
  if (!Array.isArray(entries)) return { ok: false, detail: 'not an array' };
  let prevHash = ZERO;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e || e.seq !== i + 1) return { ok: false, detail: 'Sequence gap at entry ' + (e && e.seq) };
    if (e.prevHash !== prevHash) return { ok: false, detail: 'Entry ' + e.seq + ' does not point at the previous hash.' };
    const h = await sha256hex(e.prevHash + e.seq + '|' + e.ts + '|' + e.type + '|' + e.text);
    if (h !== e.hash) return { ok: false, detail: 'Entry ' + e.seq + ' hash mismatch.' };
    prevHash = e.hash;
  }
  return { ok: true };
}
async function makeJournal(texts) {
  const entries = [];
  let prevHash = ZERO;
  for (let i = 0; i < texts.length; i++) {
    const e = { seq: i + 1, ts: '2026-12-09T12:00:0' + i + '.000Z', type: 'session', text: texts[i], prevHash };
    e.hash = await sha256hex(e.prevHash + e.seq + '|' + e.ts + '|' + e.type + '|' + e.text);
    prevHash = e.hash;
    entries.push(e);
  }
  return entries;
}
function loadStorageOnly({ storage = {}, idb, navigator } = {}) {
  const store = new Map(Object.entries(storage));
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const c = { console, TextEncoder, TextDecoder, setTimeout, clearTimeout, Promise, JSON, Math, Date, Map, Object, Array, String, Number, Error, RegExp, crypto: webcrypto, localStorage, indexedDB: idb, navigator: navigator || {} };
  vm.createContext(c);
  c.window = c;
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'storage.js'), 'utf8'), c, { filename: 'storage.js' });
  return { TS: c.TensorStorage, store, localStorage };
}
const MANAGED = [STATE_KEY, JOURNAL_KEY, SLOTS_KEY];

{
  /* A legacy profile migrates: bytes carried, chain verified,
   * legacy copies retired only after verification. */
  const journal = await makeJournal(['Journal opened.', 'A visit.']);
  const stateRaw = JSON.stringify({ beingName: 'Legacy', schemaVersion: 2 });
  const journalRaw = JSON.stringify(journal);
  const idb = createFakeIndexedDB();
  const { TS, store } = loadStorageOnly({
    idb,
    storage: { [STATE_KEY]: stateRaw, [JOURNAL_KEY]: journalRaw },
  });
  const st = await TS.open({ managedKeys: MANAGED, verifyJournal: verifyJournalEntries });
  check(st.backend === 'indexeddb' && st.migration === 'migrated' && st.writer === 'owner',
    'migration: a legacy profile migrates on first boot (backend indexeddb, writer owner)');
  const dump = idb.dump(DB_NAME, 'kv');
  check(dump.get(STATE_KEY) === stateRaw && dump.get(JOURNAL_KEY) === journalRaw,
    'migration: the state and journal land in IndexedDB byte for byte');
  check(!store.has(STATE_KEY) && !store.has(JOURNAL_KEY),
    'migration: the legacy localStorage copies are retired only after the verified copy exists');
  check(TS.getRaw(STATE_KEY) === stateRaw && TS.getRaw(JOURNAL_KEY) === journalRaw,
    'migration: reads after the migration serve the carried bytes');
  await TS.close();
}
{
  /* A journal whose chain does not verify refuses the migration.
   * Nothing is retired, nothing is overwritten, and the session
   * runs on the legacy records with the refusal in its status. */
  const journal = await makeJournal(['Journal opened.', 'A visit.']);
  journal[1].text = 'A forged visit.';
  const stateRaw = JSON.stringify({ beingName: 'Legacy', schemaVersion: 2 });
  const journalRaw = JSON.stringify(journal);
  const idb = createFakeIndexedDB();
  const { TS, store } = loadStorageOnly({
    idb,
    storage: { [STATE_KEY]: stateRaw, [JOURNAL_KEY]: journalRaw },
  });
  const st = await TS.open({ managedKeys: MANAGED, verifyJournal: verifyJournalEntries });
  check(st.migration === 'refused' && st.backend === 'legacy' && /hash chain/.test(st.migrationDetail || ''),
    'migration: a journal that fails its hash chain refuses the migration, with the reason in the status');
  check(store.get(STATE_KEY) === stateRaw && store.get(JOURNAL_KEY) === journalRaw,
    'migration refused: the legacy records are left exactly as they were (nothing retired, nothing overwritten)');
  check(TS.getRaw(STATE_KEY) === stateRaw,
    'migration refused: the session still reads the legacy state in place');
  await TS.close();
}
{
  /* Writer ownership (lease path): a second opener over the same
   * profile is not the writer, and its commit is refused with the
   * reason, not raced. After the owner closes, a new opener can
   * take over. */
  const idb = createFakeIndexedDB();
  const a = loadStorageOnly({ idb });
  const sta = await a.TS.open({ managedKeys: MANAGED, verifyJournal: verifyJournalEntries });
  const b = loadStorageOnly({ idb });
  const stb = await b.TS.open({ managedKeys: MANAGED, verifyJournal: verifyJournalEntries });
  check(sta.writer === 'owner' && stb.writer === 'contended',
    'ownership: the first tab owns the records; the second tab is told it is not the writer');
  let refused = '';
  try { await b.TS.commit({ [STATE_KEY]: '{"beingName":"Racer"}' }, []); } catch (e) { refused = e.message; }
  check(/not the writer/.test(refused) && a.TS.getRaw(STATE_KEY) === null,
    'ownership: the second tab\'s commit is refused plainly and writes nothing');
  await a.TS.close();
  const c = loadStorageOnly({ idb });
  const stc = await c.TS.open({ managedKeys: MANAGED, verifyJournal: verifyJournalEntries });
  check(stc.writer === 'owner',
    'ownership: once the owner closes, a new tab can take over the records');
  await c.TS.close();
}
{
  /* Writer ownership (Web Locks path): the same exclusivity when
   * the platform lock is available. */
  const held = new Set();
  const locks = {
    request: (name, opts, cb) => {
      if (opts && opts.ifAvailable && held.has(name)) return Promise.resolve(cb(null));
      held.add(name);
      return Promise.resolve(cb({ name }));
    },
  };
  const idb = createFakeIndexedDB();
  const a = loadStorageOnly({ idb, navigator: { locks } });
  const sta = await a.TS.open({ managedKeys: MANAGED, verifyJournal: verifyJournalEntries });
  const b = loadStorageOnly({ idb, navigator: { locks } });
  const stb = await b.TS.open({ managedKeys: MANAGED, verifyJournal: verifyJournalEntries });
  check(sta.writer === 'owner' && stb.writer === 'contended',
    'ownership (Web Locks): the lock holder writes; the second tab is contended, by the platform lock');
  await a.TS.close();
  await b.TS.close();
}

/* ---------- app-level: the page against legacy profiles ---------- */
async function buildLegacySave() {
  const a = await loadApp();
  a.ctx.state.beingName = 'Migrant';
  a.ctx.saveNow();
  await a.ctx.TensorStorage.flush();
  await a.flushJournal();
  return {
    stateRaw: a.ctx.localStorage.getItem(STATE_KEY),
    journalRaw: a.ctx.localStorage.getItem(JOURNAL_KEY),
  };
}
{
  const { stateRaw, journalRaw } = await buildLegacySave();
  const idb = createFakeIndexedDB();
  const a = await loadApp({ idb, storage: { [STATE_KEY]: stateRaw, [JOURNAL_KEY]: journalRaw } });
  check(a.ctx.storageBoot.migration === 'migrated' && a.ctx.state.beingName === 'Migrant',
    'app migration: the page boots a legacy profile through the migration and loads the being (Migrant)');
  const dump = idb.dump(DB_NAME, 'kv');
  check(dump.get(STATE_KEY) === stateRaw && dump.get(JOURNAL_KEY) === journalRaw,
    'app migration: the carried records in IndexedDB are the legacy bytes, unchanged');
  const chain = await a.ctx.verifyJournalEntries(a.ctx.journal);
  check(chain.ok && /carried into transactional storage/.test(a.el('saveRecoveryNotice').textContent),
    'app migration: the loaded journal verifies against its chain, and the visitor notice names the carry');
  /* The orphan test: with the legacy copies retired, a reload
   * that finds localStorage empty must still find the being in
   * IndexedDB. */
  const b = await loadApp({ idb, storage: {} });
  check(b.ctx.state.beingName === 'Migrant' && b.ctx.storageBoot.migration === 'not-needed',
    'app migration: after retirement, a reload with an empty localStorage still loads the being from IndexedDB (no orphaned save)');
}
{
  /* A pre-existing quarantine record is the visitor's too: it
   * survives the migration byte for byte, and a corrupt legacy
   * state quarantines into the next slot exactly as before. */
  const earlier = '{"beingName":"Earlier","emotions":{broken';
  const corrupt = '{"beingName":"Broken","emotions":{corrupt here';
  const idb = createFakeIndexedDB();
  const a = await loadApp({ idb, storage: { [STATE_KEY]: corrupt, [QUARANTINE_KEY]: earlier } });
  check(a.ctx.localStorage.getItem(QUARANTINE_KEY) === earlier
    && a.ctx.localStorage.getItem(QUARANTINE_KEY + '-2') === corrupt,
    'app migration: the pre-existing quarantine record survives byte for byte, and the corrupt legacy state quarantines into the next slot');
  check(a.ctx.state.beingName === 'Qweno' && a.ctx.loadRecovery.kind === 'quarantine',
    'app migration: the corrupt legacy state still starts clean through the quarantine path, as a recovery');
}
{
  /* A tampered journal at app level: the migration refuses, the
   * legacy copies stay, the being still loads from them, and the
   * refusal is on the visitor's notice. */
  const { stateRaw, journalRaw } = await buildLegacySave();
  const entries = JSON.parse(journalRaw);
  entries[entries.length - 1].text = entries[entries.length - 1].text + ' (edited)';
  const idb = createFakeIndexedDB();
  const a = await loadApp({ idb, storage: { [STATE_KEY]: stateRaw, [JOURNAL_KEY]: JSON.stringify(entries) } });
  check(a.ctx.storageBoot.migration === 'refused' && a.ctx.state.beingName === 'Migrant',
    'app migration refused: the being still loads from the legacy records in place');
  check(a.ctx.localStorage.getItem(STATE_KEY) !== null
    && /NOT carried into transactional storage/.test(a.el('saveRecoveryNotice').textContent),
    'app migration refused: the legacy state copy is not retired (the session runs on it in place), and the refusal is on the visitor notice');
}

process.exit(check.finish() ? 0 : 1);
