/* ================= TensorStorage =================
 * Transactional persistence for the Tensor Being web edition
 * (Gizmo engineering review, 2026-12-09: W-H3 and W-H4).
 *
 * Before this module, the page state and the page journal lived in
 * two separate localStorage entries written independently
 * (app.js saveNow): a quota failure, an interruption, or a second
 * tab could leave them describing different moments of the same
 * being. This module is now the single owner of the managed
 * records (the page state, the page journal, and the snapshot slot
 * list; the exact key names are passed in by app.js and are NOT
 * renamed... a record keeps the key it has always had).
 *
 * The guarantees, stated as plainly as they hold:
 *
 *  - IndexedDB is the store of record. A commit writes every key
 *    it carries in ONE readwrite transaction: the state and the
 *    journal checkpoint land together or not at all. A crash
 *    mid-commit leaves the previous committed generation intact,
 *    never a mixture.
 *  - localStorage survives only as a synchronous write-through
 *    MIRROR of the managed records (older tooling and manual
 *    rescue read it), and as the legacy home the migration reads.
 *    Once IndexedDB holds a generation, the mirror is never the
 *    source a load trusts.
 *  - Migration: on the first boot where IndexedDB holds no
 *    generation but localStorage holds managed records, the legacy
 *    bytes are copied into IndexedDB in one transaction, re-read
 *    and compared byte for byte, and the journal is verified
 *    against its hash chain (the verifier is injected by app.js).
 *    Only after all of that passes are the legacy copies retired
 *    (deleted). If verification fails, nothing is retired and
 *    nothing is copied over: the session runs on the legacy
 *    records, the refusal is part of this module's status, and
 *    the next visit tries again. A damaged journal whose bytes
 *    cannot even be parsed is carried byte for byte (the load
 *    path already tolerates it); a journal that parses but whose
 *    chain does not verify refuses the migration.
 *  - Writer ownership: exactly one tab may write. With the Web
 *    Locks API the lock is held for the page's lifetime and a
 *    second tab learns immediately that it is not the writer.
 *    Without it, a lease record with an expiry stands in: a tab
 *    that cannot confirm the lease is its own refuses to commit
 *    and says so (status.writer === 'contended', and the refusal
 *    is reported through onError), rather than racing silently.
 *    The lease is weaker than the lock (it is checked before each
 *    commit, not held by the platform), and this header does not
 *    pretend otherwise.
 *  - If IndexedDB itself is unavailable (or refuses to open),
 *    the module degrades to the legacy localStorage backend, or
 *    to a memory-only backend when even that is gone. The
 *    degradation is never silent: status() names the backend and
 *    the reason, and app.js surfaces it to the visitor and the
 *    journal. In those backends a commit is NOT atomic across
 *    keys; that is exactly what the status is for.
 *
 * Reads of managed records are served from an in-memory mirror
 * populated at open(), so the page's synchronous load path keeps
 * working; durability is the asynchronous commit behind it.
 */
(function(){
'use strict';

var DB_NAME = 'tensorbeing-web-store-v1';
var STORE_NAME = 'kv';
var META_KEY = 'tensorbeing-storage-meta-v1';
var LEASE_KEY = 'tensorbeing-writer-lease-v1';
var LOCK_NAME = 'tensorbeing-web-writer-v1';
var LEASE_TTL_MS = 30000;

var S = {
  opened: false,
  backend: 'none', /* 'indexeddb' | 'legacy' | 'memory' */
  backendReason: null,
  db: null,
  managedKeys: [],
  mirror: {},
  dirty: {},
  writer: 'unknown', /* 'owner' | 'contended' */
  ownerId: null,
  lockRelease: null,
  migration: 'not-needed', /* 'migrated' | 'refused' | 'not-needed' */
  migrationDetail: null,
  lastError: null,
  verifyJournal: null,
  onError: null,
  commitChain: Promise.resolve(),
  stageGen: {}
};
function stageGenOf(k){ return S.stageGen[k] || 0; }

function lsGet(k){
  try { return localStorage.getItem(k); } catch (e) { return null; }
}
function lsSet(k, v){
  try { localStorage.setItem(k, v); return true; } catch (e) { return false; }
}
function lsDel(k){
  try { localStorage.removeItem(k); return true; } catch (e) { return false; }
}
function noteError(kind, err){
  S.lastError = { kind: kind, message: err && err.message ? err.message : String(err), at: new Date().toISOString() };
  if (typeof S.onError === 'function') {
    try { S.onError(kind, S.lastError); } catch (e) { /* the reporter never breaks storage */ }
  }
}

/* ---------- IndexedDB plumbing (promise-wrapped) ---------- */
function reqP(req){
  return new Promise(function(resolve, reject){
    req.onsuccess = function(){ resolve(req.result); };
    req.onerror = function(){ reject(req.error || new Error('IndexedDB request failed')); };
  });
}
function txP(tx){
  return new Promise(function(resolve, reject){
    tx.oncomplete = function(){ resolve(); };
    tx.onerror = function(){ reject(tx.error || new Error('IndexedDB transaction failed')); };
    tx.onabort = function(){ reject(tx.error || new Error('IndexedDB transaction aborted')); };
  });
}
function idbGet(key){
  var tx = S.db.transaction(STORE_NAME, 'readonly');
  return reqP(tx.objectStore(STORE_NAME).get(key));
}
function idbGetMany(keys){
  var tx = S.db.transaction(STORE_NAME, 'readonly');
  var store = tx.objectStore(STORE_NAME);
  return Promise.all(keys.map(function(k){ return reqP(store.get(k)); })).then(function(vals){
    var out = {};
    keys.forEach(function(k, i){ out[k] = vals[i] === undefined ? null : vals[i]; });
    return out;
  });
}
function idbCommit(puts, deletes){
  var tx = S.db.transaction(STORE_NAME, 'readwrite');
  var store = tx.objectStore(STORE_NAME);
  Object.keys(puts).forEach(function(k){ store.put(puts[k], k); });
  (deletes || []).forEach(function(k){ store.delete(k); });
  return txP(tx);
}

/* ---------- writer ownership ---------- */
async function acquireOwnership(){
  S.ownerId = 'tab-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e9).toString(36);
  var locks = (typeof navigator !== 'undefined' && navigator.locks) ? navigator.locks : null;
  if (locks && typeof locks.request === 'function') {
    var got = await new Promise(function(resolve){
      var held;
      try {
        held = locks.request(LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, function(lock){
          if (!lock) { resolve(false); return undefined; }
          resolve(true);
          return new Promise(function(res){ S.lockRelease = res; });
        });
      } catch (e) { resolve(null); return; }
      if (held && typeof held.catch === 'function') held.catch(function(){ resolve(null); });
    });
    if (got === true) { S.writer = 'owner'; return; }
    if (got === false) { S.writer = 'contended'; return; }
    /* got === null: the locks call itself failed; fall through to the lease. */
  }
  await acquireLease();
}
async function readLease(){
  var raw = null;
  if (S.backend === 'indexeddb' && S.db) { try { raw = await idbGet(LEASE_KEY); } catch (e) { raw = null; } }
  else raw = lsGet(LEASE_KEY);
  if (!raw) return null;
  try { var l = JSON.parse(raw); return (l && typeof l.owner === 'string') ? l : null; } catch (e) { return null; }
}
async function writeLease(){
  var raw = JSON.stringify({ owner: S.ownerId, expires: Date.now() + LEASE_TTL_MS });
  if (S.backend === 'indexeddb' && S.db) { await idbCommit(leasePut(raw), []); }
  else lsSet(LEASE_KEY, raw);
}
function leasePut(raw){ var p = {}; p[LEASE_KEY] = raw; return p; }
async function acquireLease(){
  var lease = await readLease();
  var now = Date.now();
  if (!lease || lease.owner === S.ownerId || (typeof lease.expires === 'number' && lease.expires <= now)) {
    try { await writeLease(); S.writer = 'owner'; }
    catch (e) { S.writer = 'contended'; noteError('lease', e); }
  } else {
    S.writer = 'contended';
  }
}
async function confirmOwnership(){
  if (S.writer !== 'owner') return false;
  var locks = (typeof navigator !== 'undefined' && navigator.locks) ? navigator.locks : null;
  if (locks && S.lockRelease) return true; /* the platform holds it for us */
  var lease = await readLease();
  if (!lease) { try { await writeLease(); } catch (e) { /* recorded below by the caller */ } return true; }
  if (lease.owner === S.ownerId) { try { await writeLease(); } catch (e) { /* renewal is best effort */ } return true; }
  if (typeof lease.expires === 'number' && lease.expires <= Date.now()) {
    try { await writeLease(); return true; } catch (e) { return false; }
  }
  S.writer = 'contended';
  return false;
}

/* ---------- open, migration, boot ---------- */
function openDb(){
  return new Promise(function(resolve, reject){
    var req;
    try { req = indexedDB.open(DB_NAME, 1); }
    catch (e) { reject(e); return; }
    req.onupgradeneeded = function(){
      var db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    req.onsuccess = function(){ resolve(req.result); };
    req.onerror = function(){ reject(req.error || new Error('IndexedDB open failed')); };
  });
}
async function runMigration(legacyRaws){
  /* legacyRaws: {key: raw} for every managed key present in
   * localStorage. Verify BEFORE anything is retired: the journal
   * must parse and its chain must verify (an unparseable journal
   * is carried byte for byte; the load path tolerates it today). */
  var journalKey = S.managedKeys.indexOf('tensorpets-web-journal-v1') >= 0
    ? 'tensorpets-web-journal-v1' : null;
  if (journalKey && typeof legacyRaws[journalKey] === 'string' && S.verifyJournal) {
    var entries = null;
    try { entries = JSON.parse(legacyRaws[journalKey]); } catch (e) { entries = null; }
    if (Array.isArray(entries) && entries.length) {
      var verdict = await S.verifyJournal(entries);
      if (!verdict || !verdict.ok) {
        return { ok: false, detail: 'the stored journal does not verify against its hash chain ('
          + (verdict && verdict.detail ? verdict.detail : 'no detail') + '), so the migration was refused' };
      }
    }
  }
  var puts = {};
  Object.keys(legacyRaws).forEach(function(k){ puts[k] = legacyRaws[k]; });
  puts[META_KEY] = JSON.stringify({ v: 1, migratedAt: new Date().toISOString(), from: 'localStorage' });
  await idbCommit(puts, []);
  var back = await idbGetMany(Object.keys(legacyRaws));
  for (var k in back) {
    if (back[k] !== legacyRaws[k]) {
      try { await idbCommit({}, Object.keys(legacyRaws).concat([META_KEY])); } catch (e) { /* staged copy removal is best effort */ }
      return { ok: false, detail: 'the copy of "' + k + '" read back from IndexedDB does not match the legacy bytes, so the migration was refused' };
    }
  }
  /* Verified. Only now are the legacy copies retired. */
  Object.keys(legacyRaws).forEach(function(k){ lsDel(k); });
  return { ok: true, detail: 'carried ' + Object.keys(legacyRaws).length + ' record(s) from localStorage into IndexedDB, verified byte for byte'
    + (journalKey ? ' and against the journal chain' : '') + '; the legacy copies were then retired' };
}
async function open(opts){
  opts = opts || {};
  S.managedKeys = (opts.managedKeys || []).slice();
  S.verifyJournal = typeof opts.verifyJournal === 'function' ? opts.verifyJournal : null;
  S.onError = typeof opts.onError === 'function' ? opts.onError : null;
  if (typeof indexedDB === 'undefined') {
    S.backend = 'legacy';
    S.backendReason = 'IndexedDB is not available in this context, so persistence runs on the legacy localStorage backend and commits are not atomic across keys';
  } else {
    try {
      S.db = await openDb();
      S.backend = 'indexeddb';
    } catch (e) {
      S.db = null;
      S.backend = 'legacy';
      S.backendReason = 'IndexedDB refused to open (' + (e && e.message ? e.message : e) + '), so persistence runs on the legacy localStorage backend and commits are not atomic across keys';
      noteError('open', e);
    }
  }
  if (S.backend === 'indexeddb') {
    var keys = S.managedKeys.concat([META_KEY]);
    var stored = await idbGetMany(keys);
    var hasRecord = stored[META_KEY] != null || S.managedKeys.some(function(k){ return stored[k] != null; });
    if (hasRecord) {
      S.managedKeys.forEach(function(k){ if (stored[k] != null) S.mirror[k] = stored[k]; });
    } else {
      var legacyRaws = {};
      S.managedKeys.forEach(function(k){ var v = lsGet(k); if (v !== null) legacyRaws[k] = v; });
      if (Object.keys(legacyRaws).length) {
        var mig = await runMigration(legacyRaws);
        if (mig.ok) {
          S.migration = 'migrated';
          S.migrationDetail = mig.detail;
          Object.keys(legacyRaws).forEach(function(k){ S.mirror[k] = legacyRaws[k]; });
        } else {
          S.migration = 'refused';
          S.migrationDetail = mig.detail + '; the legacy records were left exactly as they were and this session reads and writes them in place';
          S.backend = 'legacy';
          S.backendReason = 'the storage migration was refused, so this session runs on the legacy records in place';
          Object.keys(legacyRaws).forEach(function(k){ S.mirror[k] = legacyRaws[k]; });
        }
      } else {
        /* A fresh profile: mark IndexedDB as the store of record
         * from the first boot, so a later legacy key appearing
         * under the page is never mistaken for the record. */
        try { await idbCommit(onlyMeta(), []); } catch (e) { noteError('meta', e); }
      }
    }
  } else {
    /* Legacy or memory backend: the mirror seeds from localStorage
     * when it exists; the backend label records which. */
    var anyLs = false;
    try { anyLs = !!localStorage; } catch (e) { anyLs = false; }
    if (!anyLs) {
      S.backend = 'memory';
      S.backendReason = 'neither IndexedDB nor localStorage is available; this session persists in memory only and nothing survives a reload';
    }
    S.managedKeys.forEach(function(k){ var v = lsGet(k); if (v !== null) S.mirror[k] = v; });
  }
  await acquireOwnership();
  S.opened = true;
  return status();
}
function onlyMeta(){
  var p = {};
  p[META_KEY] = JSON.stringify({ v: 1, createdAt: new Date().toISOString() });
  return p;
}

/* ---------- reads ---------- */
function ready(){ return S.opened; }
function getRaw(key){
  return Object.prototype.hasOwnProperty.call(S.mirror, key) ? S.mirror[key] : null;
}
async function readCommitted(key){
  if (S.backend === 'indexeddb' && S.db) {
    var v = await idbGet(key);
    return v === undefined ? null : v;
  }
  if (S.backend === 'legacy') return lsGet(key);
  return getRaw(key);
}

/* ---------- writes ----------
 * Every commit runs on one chain, so a routine flush and an
 * explicit commit (a snapshot restore, the slot list) can never
 * interleave. Each job notes the stage generation of its keys
 * when it starts; if a newer save was staged while the job's
 * transaction was in flight, the job's completion does NOT write
 * its older bytes back over the mirror... the newer stage stays
 * dirty and a later flush commits it. Without this, a slow boot
 * flush could silently revert a name the visitor had just typed. */
async function doCommit(puts, deletes, genAtStart, authoritative){
  if (!S.opened) throw new Error('TensorStorage is not open yet');
  if (!(await confirmOwnership())) {
    var err = new Error('another tab holds this being\'s records; this tab is not the writer, so the commit was refused rather than raced');
    noteError('ownership', err);
    throw err;
  }
  if (S.backend === 'indexeddb') {
    var all = {};
    Object.keys(puts).forEach(function(k){ all[k] = puts[k]; });
    var meta = await idbGet(META_KEY);
    if (meta == null) all[META_KEY] = JSON.stringify({ v: 1, createdAt: new Date().toISOString() });
    try { await idbCommit(all, deletes); }
    catch (e) { noteError('commit', e); throw e; }
  } else if (S.backend === 'legacy') {
    var failed = null;
    Object.keys(puts).forEach(function(k){ if (!lsSet(k, puts[k]) && !failed) failed = k; });
    deletes.forEach(function(k){ lsDel(k); });
    if (failed) {
      var lerr = new Error('localStorage refused the write of "' + failed + '" (the legacy backend cannot roll back; the commit reports the failure plainly)');
      noteError('commit', lerr);
      throw lerr;
    }
  }
  /* The commit is durable (or, in the memory backend, accepted):
   * the mirror and its localStorage reflection now advance. A
   * flush job yields to a stage that superseded it in flight; an
   * explicit commit (a restore, the slot list) is authoritative
   * and wins over an ambient staged save. */
  Object.keys(puts).forEach(function(k){
    if (!authoritative && stageGenOf(k) !== genAtStart[k]) return; /* superseded in flight; stays dirty */
    S.mirror[k] = puts[k];
    delete S.dirty[k];
    if (S.backend === 'indexeddb') lsSet(k, puts[k]);
  });
  deletes.forEach(function(k){
    if (!authoritative && stageGenOf(k) !== genAtStart[k]) return;
    delete S.mirror[k];
    delete S.dirty[k];
    if (S.backend === 'indexeddb') lsDel(k);
  });
  return { ok: true };
}
function commit(puts, deletes){
  puts = puts || {};
  deletes = deletes || [];
  var job = S.commitChain.then(function(){
    var genAtStart = {};
    Object.keys(puts).concat(deletes).forEach(function(k){ genAtStart[k] = stageGenOf(k); });
    return doCommit(puts, deletes, genAtStart, true);
  });
  S.commitChain = job.then(function(){ return undefined; }, function(){ return undefined; });
  return job;
}
function stage(puts){
  /* Routine saves: the mirror advances at once (the page's own
   * reads stay synchronous) and the durable commit follows on the
   * commit chain. A failed commit leaves the keys dirty and is
   * reported through onError; it never half-lands. */
  Object.keys(puts).forEach(function(k){
    S.mirror[k] = puts[k];
    S.dirty[k] = true;
    S.stageGen[k] = stageGenOf(k) + 1;
    if (S.backend === 'indexeddb') lsSet(k, puts[k]);
  });
  if (S.backend === 'legacy') {
    var failed = null;
    Object.keys(puts).forEach(function(k){ if (!lsSet(k, puts[k]) && !failed) failed = k; });
    Object.keys(puts).forEach(function(k){ delete S.dirty[k]; });
    if (failed) { noteError('stage', new Error('localStorage refused the staged write of "' + failed + '"')); return false; }
    return true;
  }
  if (S.backend === 'memory') {
    Object.keys(puts).forEach(function(k){ delete S.dirty[k]; });
    return true;
  }
  flush();
  return true;
}
function flush(){
  var job = S.commitChain.then(async function(){
    var keys = Object.keys(S.dirty);
    if (!keys.length) return { ok: true };
    var puts = {};
    var genAtStart = {};
    keys.forEach(function(k){ puts[k] = S.mirror[k]; genAtStart[k] = stageGenOf(k); });
    try { await doCommit(puts, [], genAtStart, false); return { ok: true }; }
    catch (e) { return { ok: false, error: e && e.message ? e.message : String(e) }; }
  });
  S.commitChain = job.then(function(){ return undefined; }, function(){ return undefined; });
  return job;
}
function status(){
  return {
    backend: S.backend,
    backendReason: S.backendReason,
    writer: S.writer,
    migration: S.migration,
    migrationDetail: S.migrationDetail,
    lastError: S.lastError,
    degraded: S.backend !== 'indexeddb'
  };
}
async function close(){
  if (S.lockRelease) { var rel = S.lockRelease; S.lockRelease = null; rel(); }
  if (S.writer === 'owner') {
    var lease = await readLease();
    if (lease && lease.owner === S.ownerId) {
      if (S.backend === 'indexeddb' && S.db) { try { await idbCommit({}, [LEASE_KEY]); } catch (e) { /* best effort */ } }
      else lsDel(LEASE_KEY);
    }
  }
  S.opened = false;
  if (S.db) { try { S.db.close(); } catch (e) { /* best effort */ } S.db = null; }
}

var TensorStorage = {
  open: open,
  ready: ready,
  getRaw: getRaw,
  readCommitted: readCommitted,
  commit: commit,
  stage: stage,
  flush: flush,
  status: status,
  close: close,
  DB_NAME: DB_NAME,
  STORE_NAME: STORE_NAME,
  META_KEY: META_KEY,
  LEASE_KEY: LEASE_KEY
};
if (typeof window !== 'undefined') window.TensorStorage = TensorStorage;
if (typeof globalThis !== 'undefined') globalThis.TensorStorage = TensorStorage;
})();
