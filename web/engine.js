/* Tensorpets-Web engine.js — the JS bridge to the real wasm engine
   (workstream 1, engine-wasm/build/engine.wasm, Stage C API).
 *
 * This file is the page's window.TensorPetsEngine bridge: it instantiates
 * engine.wasm with exactly the two host imports the module declares
 * (env.tpw_host_log, env.tpw_host_now_ms), opens one pet session the way
 * engine-wasm/test/smoke.mjs and the module self-test do
 * (tpw_pet_open(self_dir, persona), which loads the self's pillars from
 * the module's memory file system), and drives the Stage C reflective
 * API: avatar propose/decide/state, mirror (+ its getters), meditate
 * (+ its getters), contemplate and the contemplate_decide bypass.
 *
 * Conventions, matching the C boundary exactly: every call returns a
 * plain result object; on failure the engine returns -1 and the plain
 * error text is read from tpw_last_error (only read after a -1: the
 * buffer is not cleared by successful calls). Nothing here invents a
 * value the engine did not return: no default face, no placeholder
 * emotion, no local journal. The engine session journal is exported
 * through tpw_pet_journal_write + the tpw_memfs read surface, exactly
 * like the smoke harness reads it.
 *
 * The file has no DOM dependency at load time: under Node it exports the
 * factory via module.exports (the headless verifier drives it that way);
 * in the browser it also creates the window.TensorPetsEngine singleton
 * (unloaded until .load() is called). */
'use strict';

var EMOTION_NAMES = [
  'Adoration','Admiration','Aesthetic Appreciation','Amusement','Anger','Anxiety','Awe',
  'Awkwardness','Boredom','Calmness','Confusion','Contempt','Craving','Disappointment',
  'Disgust','Empathic Pain','Entrancement','Envy','Excitement','Fear','Guilt',
  'Horror','Interest','Joy','Nostalgia','Pride','Relief','Romance',
  'Sadness','Satisfaction','Sexual Desire','Surprise','Sympathy','Triumph'
]; /* the PCHIE emotion vocabulary, in the engine's own order (pillars.c) */

var PILLAR_KINDS = ['Personality','Preferences','Memory','Mood','Emotion'];
/* tpw_pet_contemplate targets: PCHIE_PILLAR_PERSONALITY=0 .. EMOTION=4. */

var JOURNAL_PATH = 'tensorpets-web-journal.jsonl';
var SELF_DIR = 'tensorpets-web-self';
var PERSONA = 'You are a small, friendly Tensor Pet. Reply in one short sentence.';

/* The reflective act seals are PCHIE_REC_CUSTOM (kind 255) records whose
 * payload byte 0 is the reflect event code (reflect.h: 23 MEDITATE,
 * 24 CONTEMPLATE, 25 AVATAR_PROPOSE, 26 AVATAR_DECIDE). The engine's
 * JSONL exporter labels them "other" (its name table predates Stage C),
 * so the display name is decoded here from the payload itself. */
var REFLECT_EVENT_NAMES = {
  23: 'MEDITATE (reflect act, event 23)',
  24: 'CONTEMPLATE (reflect act, event 24)',
  25: 'AVATAR_PROPOSE (reflect, event 25)',
  26: 'AVATAR_DECIDE (reflect, event 26)'
};

function createEngineBridge(opts) {
  opts = opts || {};
  var ex = null;          /* wasm exports */
  var sessionOpen = false;
  var logLines = [];
  var dec = new TextDecoder();
  var enc = new TextEncoder();

  function mem() { return new Uint8Array(ex.memory.buffer); }
  function writeBytes(bytes) {
    var p = ex.tpw_alloc(bytes.length || 1);
    mem().set(bytes, p);
    return p;
  }
  function writeStr(s) {
    var b = enc.encode(s);
    var buf = new Uint8Array(b.length + 1);
    buf.set(b, 0); buf[b.length] = 0;
    return writeBytes(buf);
  }
  function readStr(p) {
    var m = mem(), e = p;
    while (m[e]) e++;
    return dec.decode(new Uint8Array(ex.memory.buffer, p, e - p));
  }
  function readBytes(p, n) { return new Uint8Array(ex.memory.buffer.slice(p, p + n)); }
  function hex(bytes) {
    return Array.from(bytes).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }
  function lastError() {
    try { return readStr(ex.tpw_last_error()); } catch (e) { return 'engine error text unavailable'; }
  }
  function fail(who) { return { ok: false, error: lastError() || (who + ' failed in the engine') }; }
  function needSession(who) {
    if (!ex) return { ok: false, error: 'the wasm engine is not loaded' };
    if (!sessionOpen) return { ok: false, error: who + ': no pet session is open in the engine' };
    return null;
  }
  /* Run fn with a scratch C string, always freed. */
  function withStr(s, fn) {
    var p = writeStr(s);
    try { return fn(p); } finally { ex.tpw_free(p); }
  }

  var bridge = {
    /* ---- lifecycle ---- */
    /* bytes: a Uint8Array/ArrayBuffer of engine.wasm, or fetched from
     * opts.wasmUrl / the default repo-relative path when omitted. */
    load: async function (bytes) {
      if (ex) return { ok: true, already: true };
      var buf = bytes;
      if (!buf) {
        var url = opts.wasmUrl || '../engine-wasm/build/engine.wasm';
        if (typeof fetch !== 'function') return { ok: false, error: 'no fetch available to load ' + url };
        var resp = await fetch(url);
        if (!resp.ok) return { ok: false, error: 'engine.wasm fetch failed: HTTP ' + resp.status + ' for ' + url };
        buf = await resp.arrayBuffer();
      }
      var imports = {
        env: {
          tpw_host_log: function (ptr, len) {
            var s = dec.decode(new Uint8Array(ex.memory.buffer, ptr, len));
            logLines.push(s);
            if (typeof opts.onLog === 'function') opts.onLog(s);
          },
          tpw_host_now_ms: function () { return BigInt(Date.now()); }
        }
      };
      var out = await WebAssembly.instantiate(buf, imports);
      ex = out.instance.exports;
      var exportsCount = Object.keys(ex).length;
      var rc = withStr(SELF_DIR, function (dp) {
        return withStr(PERSONA, function (pp) { return ex.tpw_pet_open(dp, pp); });
      });
      if (rc !== 0) { var e = fail('tpw_pet_open'); ex = null; return e; }
      sessionOpen = true;
      return { ok: true, exports: exportsCount, wasmBytes: buf.byteLength || buf.length || 0 };
    },
    loaded: function () { return !!ex && sessionOpen; },
    logText: function () { return logLines.join(''); },

    /* ---- avatar + mirror ---- */
    avatarState: function () {
      if (!ex || !sessionOpen) return -1;
      return ex.tpw_pet_avatar_state(); /* -1 none held, 0 PROPOSED, 1 DECIDED */
    },
    avatarProposeDefault: function () {
      var bad = needSession('tpw_pet_avatar_propose_default'); if (bad) return bad;
      if (ex.tpw_pet_avatar_propose_default() !== 0) return fail('tpw_pet_avatar_propose_default');
      return { ok: true, state: ex.tpw_pet_avatar_state() };
    },
    avatarDecide: function () {
      var bad = needSession('tpw_pet_avatar_decide'); if (bad) return bad;
      if (ex.tpw_pet_avatar_decide() !== 0) return fail('tpw_pet_avatar_decide');
      return { ok: true, state: ex.tpw_pet_avatar_state() };
    },
    avatarDecideDefault: function () {
      var bad = needSession('tpw_pet_avatar_decide_default'); if (bad) return bad;
      if (ex.tpw_pet_avatar_decide_default() !== 0) return fail('tpw_pet_avatar_decide_default');
      return { ok: true, state: ex.tpw_pet_avatar_state() };
    },
    /* Mirror is the engine's pure read: on success the decided record's
     * fields come from its getters; on failure the engine's plain
     * fail-closed error is returned untouched. */
    mirror: function () {
      var bad = needSession('tpw_pet_mirror'); if (bad) return bad;
      if (ex.tpw_pet_mirror() !== 0) return fail('tpw_pet_mirror');
      var formPtr = ex.tpw_alloc(64);
      var digPtr = ex.tpw_alloc(32);
      try {
        if (ex.tpw_pet_mirror_form(formPtr, 64) !== 0) return fail('tpw_pet_mirror_form');
        if (ex.tpw_pet_mirror_digest(digPtr) !== 0) return fail('tpw_pet_mirror_digest');
        return {
          ok: true,
          form: readStr(formPtr),
          parts: ex.tpw_pet_mirror_parts(),
          garments: ex.tpw_pet_mirror_garments(),
          digest: hex(readBytes(digPtr, 32))
        };
      } finally { ex.tpw_free(formPtr); ex.tpw_free(digPtr); }
    },

    /* ---- meditate ---- */
    /* window 0 asks the engine for its own default window. The emotion
     * summary lists only categories the engine reports as set; a value
     * of -1 from the getter means unset and is never displayed as data. */
    meditate: function (window) {
      var bad = needSession('tpw_pet_meditate'); if (bad) return bad;
      if (ex.tpw_pet_meditate(window | 0) !== 0) return fail('tpw_pet_meditate');
      var emotions = [];
      for (var i = 0; i < EMOTION_NAMES.length; i++) {
        var v = ex.tpw_pet_meditate_emotion(i);
        if (v >= 0) emotions.push({ name: EMOTION_NAMES[i], value: v });
      }
      return {
        ok: true,
        journalLength: ex.tpw_pet_meditate_journal_length(),
        journalWindow: ex.tpw_pet_meditate_journal_window(),
        emotions: emotions
      };
    },

    /* ---- contemplate ---- */
    /* Lands a PROPOSED pillar entry through the engine's proposal path.
     * There is deliberately no decide here; contemplateDecide below is
     * the engine's named bypass, which always refuses. */
    contemplate: function (target, key, value, reasoning) {
      var bad = needSession('tpw_pet_contemplate'); if (bad) return bad;
      var rc = withStr(key, function (kp) {
        return withStr(value, function (vp) {
          return withStr(reasoning, function (rp) {
            return ex.tpw_pet_contemplate(target | 0, kp, vp, rp);
          });
        });
      });
      if (rc !== 0) return fail('tpw_pet_contemplate');
      return { ok: true, target: PILLAR_KINDS[target | 0] || String(target), key: key, value: value };
    },
    contemplateDecide: function () {
      var bad = needSession('tpw_pet_contemplate_decide'); if (bad) return bad;
      if (ex.tpw_pet_contemplate_decide() !== 0) return fail('tpw_pet_contemplate_decide');
      return { ok: true }; /* unreachable while upstream fails closed */
    },

    /* ---- the engine session journal (NOT the page's JS journal) ---- */
    /* Writes the session journal JSONL inside the module's memory file
     * system and reads it back through tpw_memfs_size/tpw_memfs_read,
     * then verifies it two ways the engine itself offers: the live
     * chain recompute (tpw_pet_verify) and the file replay-verify
     * (tpw_pet_journal_verify). */
    journalExport: function () {
      var bad = needSession('tpw_pet_journal_write'); if (bad) return bad;
      var rc = withStr(JOURNAL_PATH, function (pp) { return ex.tpw_pet_journal_write(pp); });
      if (rc !== 0) return fail('tpw_pet_journal_write');
      var out = withStr(JOURNAL_PATH, function (pp) {
        var n = ex.tpw_memfs_size(pp);
        if (n < 0) return null;
        var bp = ex.tpw_alloc(n || 1);
        try {
          var got = ex.tpw_memfs_read(pp, 0, bp, n);
          if (got < 0) return null;
          return dec.decode(readBytes(bp, got));
        } finally { ex.tpw_free(bp); }
      });
      if (out === null) return { ok: false, error: 'engine journal export could not be read back from the module store' };
      var entries = [];
      out.split('\n').forEach(function (line) {
        line = line.trim();
        if (!line) return;
        try {
          var e = JSON.parse(line);
          var name = e.event;
          if (e.kind === 255 && typeof e.payload_hex === 'string' && e.payload_hex.length >= 2) {
            var code = parseInt(e.payload_hex.slice(0, 2), 16);
            if (REFLECT_EVENT_NAMES[code]) name = REFLECT_EVENT_NAMES[code];
          }
          entries.push({ seq: e.seq, kind: e.kind, event: name, head: e.head, what: e.what || '' });
        } catch (err) { /* an unparseable line is dropped, never invented */ }
      });
      var verify = { liveChain: ex.tpw_pet_verify() }; /* 1 match, 0 mismatch, -1 no session */
      var headPtr = ex.tpw_alloc(32);
      var nPtr = ex.tpw_alloc(8);
      try {
        var vrc = withStr(JOURNAL_PATH, function (pp) { return ex.tpw_pet_journal_verify(pp, headPtr, nPtr); });
        if (vrc === 0) {
          verify.fileReplay = {
            ok: true,
            head: hex(readBytes(headPtr, 32)),
            records: new DataView(ex.memory.buffer).getUint32(nPtr, true)
          };
        } else {
          verify.fileReplay = { ok: false, error: lastError() };
        }
      } finally { ex.tpw_free(headPtr); ex.tpw_free(nPtr); }
      return { ok: true, entries: entries, verify: verify };
    }
  };
  return bridge;
}

var api = {
  create: createEngineBridge,
  EMOTION_NAMES: EMOTION_NAMES,
  PILLAR_KINDS: PILLAR_KINDS,
  REFLECT_EVENT_NAMES: REFLECT_EVENT_NAMES
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') {
  window.TensorPetsEngineLib = api;
  /* The Engine Room mount point's bridge: one singleton for the page.
   * Nothing is loaded until app.js calls .load(). */
  window.TensorPetsEngine = createEngineBridge({});
}
