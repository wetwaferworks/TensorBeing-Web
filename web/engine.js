/* Tensor Beings — Web Edition engine.js — the JS bridge to the real wasm engine
   (workstream 1, engine-wasm/build/engine.wasm, Stage C API).
 *
 * This file is the page's window.TensorBeingsEngine bridge: it instantiates
 * engine.wasm with exactly the two host imports the module declares
 * (env.tpw_host_log, env.tpw_host_now_ms), opens one being session the way
 * engine-wasm/test/smoke.mjs and the module self-test do
 * (tpw_being_open(self_dir, persona), which loads the self's pillars from
 * the module's memory file system), and drives the Stage C reflective
 * API: avatar propose/decide/state, mirror (+ its getters), meditate
 * (+ its getters), contemplate and the contemplate_decide bypass. It
 * also drives the rest & dream API (native dream module, ported after
 * the reflective one): rest, sleep, dream and wake (+ their getters),
 * with the same conventions; the wake result reports JD's wake-ponder
 * citation as OWED, never as an executed ponder. And it drives the
 * body schema API (native body module, ported after the dream one):
 * the session body's snapshot (its AnimState, its six components, its
 * composed expression, and its appearance read through the decided
 * avatar record), the deterministic tick, the native step and apply
 * verbs, and the expression update, with the same conventions.
 *
 * Conventions, matching the C boundary exactly: every call returns a
 * plain result object; on failure the engine returns -1 and the plain
 * error text is read from tpw_last_error (only read after a -1: the
 * buffer is not cleared by successful calls). Nothing here invents a
 * value the engine did not return: no default face, no placeholder
 * emotion, no local journal. The engine session journal is exported
 * through tpw_being_journal_write + the tpw_memfs read surface, exactly
 * like the smoke harness reads it.
 *
 * The file has no DOM dependency at load time: under Node it exports the
 * factory via module.exports (the headless verifier drives it that way);
 * in the browser it also creates the window.TensorBeingsEngine singleton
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
/* tpw_being_contemplate targets: PCHIE_PILLAR_PERSONALITY=0 .. EMOTION=4. */

/* Generation bridge vocabulary (coordinator contract, 2026-12-08).
 * States: 0 unbound, 1 ready, 2 generating, 3 done, -1 error.
 * The wasm exports tpw_being_gen_* are implemented at integration;
 * until then they are absent and every generation call below refuses
 * cleanly with missing:true, never with invented output. */
var GEN_STATE_NAMES = ['unbound', 'ready', 'generating', 'done'];
var GEN_EXPORTS = ['tpw_being_gen_init', 'tpw_being_gen_begin', 'tpw_being_gen_next',
  'tpw_being_gen_output_text', 'tpw_being_gen_state'];
var GEN_DEFAULTS = { maxTokens: 128, temperatureMilli: 700, topK: 40, topPMilli: 900 };
var GEN_OUTPUT_CAP = 16384;
/* Prompt-feed slice for the chunked begin: at most this many forward
 * pushes run between event-loop yields (see genBeginChunked). */
var GEN_BEGIN_CHUNK = 4;

var JOURNAL_PATH = 'tensorpets-web-journal.jsonl';
var SELF_DIR = 'tensorpets-web-self';
var PERSONA = 'You are a small, friendly Tensor Being. Reply in one short sentence.';

/* The reflective and dream act seals are PCHIE_REC_CUSTOM (kind 255)
 * records whose payload byte 0 is the event code (reflect.h: 23 MEDITATE,
 * 24 CONTEMPLATE, 25 AVATAR_PROPOSE, 26 AVATAR_DECIDE; dream.h: 27 REST,
 * 28 SLEEP, 29 DREAM, 30 WAKE, 31 PONDER_OWED; body.h: 32 BODY_STATE,
 * 33 BODY_BOOTSTRAP). The engine's JSONL exporter labels them "other"
 * (its name table predates these modules), so the display name is
 * decoded here from the payload itself. */
var REFLECT_EVENT_NAMES = {
  23: 'MEDITATE (reflect act, event 23)',
  24: 'CONTEMPLATE (reflect act, event 24)',
  25: 'AVATAR_PROPOSE (reflect, event 25)',
  26: 'AVATAR_DECIDE (reflect, event 26)',
  27: 'REST (dream act, event 27)',
  28: 'SLEEP (dream act, event 28)',
  29: 'DREAM (dream metadata, event 29)',
  30: 'WAKE (dream act, event 30)',
  31: 'PONDER_OWED (wake-ponder citation, event 31)',
  32: 'BODY_STATE (body transition, event 32)',
  33: 'BODY_BOOTSTRAP (body bootstrap, event 33)',
  /* Art studio codes 48..55 are a PROVISIONAL block (art.h), taken to
   * avoid the generation campaign's allocation after 33 and flagged
   * [PROVISIONAL, pending Elfie ratification] in PORT-INVENTORY.md. */
  48: 'ART_CREATE (art canvas, event 48, PROVISIONAL)',
  49: 'ART_OP (art drawing op, event 49, PROVISIONAL)',
  50: 'ART_UNDO (art undo, event 50, PROVISIONAL)',
  51: 'ART_REDO (art redo, event 51, PROVISIONAL)',
  52: 'ART_SAVE (artwork record, event 52, PROVISIONAL)',
  53: 'ART_DISPLAY (art display, event 53, PROVISIONAL)',
  54: 'ART_REMOVE (art remove display, event 54, PROVISIONAL)',
  55: 'ART_ARCHIVE (art archive, event 55, PROVISIONAL)'
};

/* Artwork origins (art.h): provenance on every record, never relabeled. */
var ART_ORIGINS = { procedural: 0, visitor: 1, engineOp: 2 };
var ART_ORIGIN_NAMES = ['procedural', 'visitor', 'engine-op'];

/* The body schema's numeric vocabularies (body.h), for callers that
 * drive the step/apply verbs. The NAMES always come back from the
 * engine's own getters in a snapshot; these are only the indices. */
var BODY_FIELDS = { POSITION: 1, FACING: 2, POSTURE: 4, ACTIVITY: 8, ANIMATION: 16 };
var BODY_FACING = { down: 0, left: 1, right: 2, up: 3 };
var BODY_POSTURE = { standing: 0, sitting: 1, kneeling: 2, lying: 3, seated_meditation: 4 };
var BODY_ACTIVITY = {
  idle: 0, walking: 1, sitting: 2, reading: 3, studying: 4, gaming: 5, pondering: 6,
  meditating: 7, changing: 8, inspecting: 9, feeding_cat: 10, petting_cat: 11,
  cleaning: 12, answering_door: 13, resting: 14, sleeping: 15, dreaming: 16, waking: 17
};
var BODY_CLIP = {
  idle: 0, walk: 1, sit: 2, read: 3, study: 4, game: 5, ponder: 6, meditate: 7,
  change: 8, mirror: 9, feed_cat: 10, pet_cat: 11, clean: 12, door: 13, rest: 14,
  sleep: 15, dream: 16, wake: 17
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
    if (!sessionOpen) return { ok: false, error: who + ': no being session is open in the engine' };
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
        return withStr(PERSONA, function (pp) { return ex.tpw_being_open(dp, pp); });
      });
      if (rc !== 0) { var e = fail('tpw_being_open'); ex = null; return e; }
      sessionOpen = true;
      return { ok: true, exports: exportsCount, wasmBytes: buf.byteLength || buf.length || 0 };
    },
    loaded: function () { return !!ex && sessionOpen; },
    logText: function () { return logLines.join(''); },
    /* The wasm module's current linear memory size in bytes (the
     * exported memory's buffer length), or 0 before load. Read-only
     * measurement surface: the Phase 1 measurement harness
     * (engine-wasm/test/phase1-measure.mjs) reports memory growth
     * across init and generation from this, and nothing else uses it. */
    wasmMemoryBytes: function () {
      if (!ex || !ex.memory) return 0;
      return ex.memory.buffer.byteLength;
    },

    /* ---- avatar + mirror ---- */
    avatarState: function () {
      if (!ex || !sessionOpen) return -1;
      return ex.tpw_being_avatar_state(); /* -1 none held, 0 PROPOSED, 1 DECIDED */
    },
    avatarProposeDefault: function () {
      var bad = needSession('tpw_being_avatar_propose_default'); if (bad) return bad;
      if (ex.tpw_being_avatar_propose_default() !== 0) return fail('tpw_being_avatar_propose_default');
      return { ok: true, state: ex.tpw_being_avatar_state() };
    },
    avatarDecide: function () {
      var bad = needSession('tpw_being_avatar_decide'); if (bad) return bad;
      if (ex.tpw_being_avatar_decide() !== 0) return fail('tpw_being_avatar_decide');
      return { ok: true, state: ex.tpw_being_avatar_state() };
    },
    /* The engine-held garment vocabulary, read from the engine's own
     * table at call time (no local copy): the wardrobe offers exactly
     * these words, and a proposal wearing anything else is refused by
     * the engine, plainly. */
    avatarGarmentVocab: function () {
      var bad = needSession('tpw_being_avatar_garment_vocab_count'); if (bad) return bad;
      var words = [], n = ex.tpw_being_avatar_garment_vocab_count();
      for (var i = 0; i < n; i++) {
        var p = ex.tpw_alloc(64);
        try {
          if (ex.tpw_being_avatar_garment_vocab_name(i, p, 64) !== 0) return fail('tpw_being_avatar_garment_vocab_name');
          words.push(readStr(p));
        } finally { ex.tpw_free(p); }
      }
      return { ok: true, garments: words };
    },
    /* Propose a self-image record wearing the chosen garments (an
     * array of vocabulary words): the default record's form and parts
     * with its garment list replaced. PROPOSED only (event 25). */
    avatarProposeGarments: function (garments) {
      var bad = needSession('tpw_being_avatar_propose_garments'); if (bad) return bad;
      var csv = (garments || []).join(',');
      var p = writeStr(csv);
      try {
        if (ex.tpw_being_avatar_propose_garments(p) !== 0) return fail('tpw_being_avatar_propose_garments');
      } finally { ex.tpw_free(p); }
      return { ok: true, state: ex.tpw_being_avatar_state(), garments: (garments || []).slice() };
    },
    avatarDecideDefault: function () {
      var bad = needSession('tpw_being_avatar_decide_default'); if (bad) return bad;
      if (ex.tpw_being_avatar_decide_default() !== 0) return fail('tpw_being_avatar_decide_default');
      return { ok: true, state: ex.tpw_being_avatar_state() };
    },
    /* Mirror (rewired 2026-12-08, JD's direction; the bridge wears the
     * C shape exactly): the engine reflects the being's own body back
     * to it, a pure read that seals nothing and writes nothing. On
     * success: ok true, hasBody true (a body exists from bootstrap
     * onward, so a session's mirror always has something true to
     * show), and body carries the reflected body layer in the same
     * shape bodySnapshot uses: position, facing, posture, activity,
     * animation and frame, plus the body's own appearance (the worn
     * outfit and accessory names when DECIDED; UNDECIDED with empty
     * lists before). When a self-image has been DECIDED, hasSelfImage
     * is true and form/parts/garments/digest carry that record
     * alongside; when not, hasSelfImage is false and those fields are
     * absent, never invented. ok false only when there is no body to
     * reflect (no session): the engine's plain fail-closed error is
     * returned untouched. */
    mirror: function () {
      var bad = needSession('tpw_being_mirror'); if (bad) return bad;
      if (ex.tpw_being_mirror() !== 0) return fail('tpw_being_mirror');
      function nameOf(fn, v) {
        var p = ex.tpw_alloc(64);
        try { return ex[fn](v, p, 64) === 0 ? readStr(p) : null; }
        finally { ex.tpw_free(p); }
      }
      function strOf(fn, i) {
        var p = ex.tpw_alloc(64);
        try { return ex[fn](i, p, 64) === 0 ? readStr(p) : null; }
        finally { ex.tpw_free(p); }
      }
      var outfit = [], accessories = [];
      var i, n = ex.tpw_being_mirror_body_outfit_count();
      for (i = 0; i < n; i++) outfit.push(strOf('tpw_being_mirror_body_outfit_name', i));
      n = ex.tpw_being_mirror_body_accessory_count();
      for (i = 0; i < n; i++) accessories.push(strOf('tpw_being_mirror_body_accessory_name', i));
      var facing = ex.tpw_being_mirror_body_facing();
      var posture = ex.tpw_being_mirror_body_posture();
      var activity = ex.tpw_being_mirror_body_activity();
      var clip = ex.tpw_being_mirror_body_animation();
      var appearanceState = ex.tpw_being_mirror_body_appearance_state();
      var out = {
        ok: true,
        hasBody: true,
        hasSelfImage: ex.tpw_being_mirror_has_self_image() === 1,
        body: {
          appearanceState: appearanceState, /* 0 UNDECIDED, 1 DECIDED */
          appearance: appearanceState === 1 ? 'DECIDED' : 'UNDECIDED',
          outfit: outfit,
          accessories: accessories,
          position: { x: ex.tpw_being_mirror_body_pos_x(), y: ex.tpw_being_mirror_body_pos_y() },
          facing: facing, facingName: nameOf('tpw_being_body_facing_name', facing),
          posture: posture, postureName: nameOf('tpw_being_body_posture_name', posture),
          activity: activity, activityName: nameOf('tpw_being_body_activity_name', activity),
          animation: clip, clipName: nameOf('tpw_being_body_clip_name', clip),
          frame: ex.tpw_being_mirror_body_frame()
        }
      };
      if (out.hasSelfImage) {
        var formPtr = ex.tpw_alloc(64);
        var digPtr = ex.tpw_alloc(32);
        try {
          if (ex.tpw_being_mirror_form(formPtr, 64) !== 0) return fail('tpw_being_mirror_form');
          if (ex.tpw_being_mirror_digest(digPtr) !== 0) return fail('tpw_being_mirror_digest');
          out.form = readStr(formPtr);
          out.parts = ex.tpw_being_mirror_parts();
          out.garments = ex.tpw_being_mirror_garments();
          out.digest = hex(readBytes(digPtr, 32));
        } finally { ex.tpw_free(formPtr); ex.tpw_free(digPtr); }
      }
      return out;
    },

    /* ---- meditate ---- */
    /* window 0 asks the engine for its own default window. The emotion
     * summary lists only categories the engine reports as set; a value
     * of -1 from the getter means unset and is never displayed as data. */
    meditate: function (window) {
      var bad = needSession('tpw_being_meditate'); if (bad) return bad;
      if (ex.tpw_being_meditate(window | 0) !== 0) return fail('tpw_being_meditate');
      var emotions = [];
      for (var i = 0; i < EMOTION_NAMES.length; i++) {
        var v = ex.tpw_being_meditate_emotion(i);
        if (v >= 0) emotions.push({ name: EMOTION_NAMES[i], value: v });
      }
      return {
        ok: true,
        journalLength: ex.tpw_being_meditate_journal_length(),
        journalWindow: ex.tpw_being_meditate_journal_window(),
        emotions: emotions
      };
    },

    /* ---- contemplate ---- */
    /* Lands a PROPOSED pillar entry through the engine's proposal path.
     * There is deliberately no decide here; contemplateDecide below is
     * the engine's named bypass, which always refuses. */
    contemplate: function (target, key, value, reasoning) {
      var bad = needSession('tpw_being_contemplate'); if (bad) return bad;
      var rc = withStr(key, function (kp) {
        return withStr(value, function (vp) {
          return withStr(reasoning, function (rp) {
            return ex.tpw_being_contemplate(target | 0, kp, vp, rp);
          });
        });
      });
      if (rc !== 0) return fail('tpw_being_contemplate');
      return { ok: true, target: PILLAR_KINDS[target | 0] || String(target), key: key, value: value };
    },
    contemplateDecide: function () {
      var bad = needSession('tpw_being_contemplate_decide'); if (bad) return bad;
      if (ex.tpw_being_contemplate_decide() !== 0) return fail('tpw_being_contemplate_decide');
      return { ok: true }; /* unreachable while upstream fails closed */
    },

    /* ---- rest, sleep, dream, wake ---- */
    /* The native dream module's state machine, driven in order: rest,
     * then sleep, then at most one dream, then wake. Every refusal comes
     * back as the engine's plain error; nothing is retried or faked at
     * this layer. */
    dreamState: function () {
      if (!ex || !sessionOpen) return -1;
      return ex.tpw_being_dream_state(); /* 0 AWAKE, 1 RESTING, 2 SLEEPING, -1 no session */
    },
    /* maxMs: the rest's recorded bound; omit or 0 for caller-managed. */
    rest: function (maxMs) {
      var bad = needSession('tpw_being_rest'); if (bad) return bad;
      if (ex.tpw_being_rest(maxMs | 0) !== 0) return fail('tpw_being_rest');
      return { ok: true, state: ex.tpw_being_dream_state() };
    },
    /* maxMs: the sleep's bound; the engine refuses an unbounded sleep. */
    sleep: function (maxMs) {
      var bad = needSession('tpw_being_sleep'); if (bad) return bad;
      if (ex.tpw_being_sleep(maxMs | 0) !== 0) return fail('tpw_being_sleep');
      return { ok: true, sleepId: ex.tpw_being_sleep_id(), state: ex.tpw_being_dream_state() };
    },
    /* Register a seated model's identity for future dream records.
     * digestHex: 64 hex characters (the model's 32 identity bytes). */
    dreamSetModel: function (slot, name, digestHex) {
      var bad = needSession('tpw_being_dream_set_model'); if (bad) return bad;
      if (typeof digestHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(digestHex)) {
        return { ok: false, error: 'dreamSetModel: the digest must be 64 hex characters' };
      }
      var bytes = new Uint8Array(32);
      for (var i = 0; i < 32; i++) bytes[i] = parseInt(digestHex.slice(i * 2, i * 2 + 2), 16);
      var dp = writeBytes(bytes);
      try {
        var rc = withStr(name, function (np) { return ex.tpw_being_dream_set_model(slot | 0, np, dp); });
        if (rc !== 0) return fail('tpw_being_dream_set_model');
        return { ok: true, slot: slot | 0, name: name };
      } finally { ex.tpw_free(dp); }
    },
    /* cfg: {mode, window, count, maxFragmentLen, alpha, seed}. mode is
     * the native numbering (1 DREAM-01 chronological, 2 DREAM-02 random,
     * 3 DREAM-03 random + alpha; 0 DREAM-00 refuses in the engine).
     * alpha is the excitation coefficient (sent as thousandths); seed is
     * a non-negative integer (the page's seeds are 32-bit; values up to
     * 2^53 split exactly into the engine's 64-bit seed). The result's
     * fragment list is the sealed selection itself, read back through
     * the engine's getters: journal indices, in dream order. */
    dream: function (cfg) {
      var bad = needSession('tpw_being_dream'); if (bad) return bad;
      cfg = cfg || {};
      var seed = cfg.seed || 0;
      var lo = seed >>> 0;
      var hi = Math.floor(seed / 4294967296) >>> 0;
      var alphaMilli = Math.round((cfg.alpha || 0) * 1000);
      if (ex.tpw_being_dream(cfg.mode | 0, cfg.window | 0, cfg.count | 0, cfg.maxFragmentLen | 0,
                           alphaMilli, lo, hi) !== 0) return fail('tpw_being_dream');
      var fragments = [];
      var n = ex.tpw_being_dream_fragments();
      for (var i = 0; i < n; i++) fragments.push(ex.tpw_being_dream_fragment(i));
      return {
        ok: true,
        dreamId: ex.tpw_being_dream_id(),
        sleepId: ex.tpw_being_dream_sleep_id(),
        mode: cfg.mode | 0,
        seed: seed,
        eligible: ex.tpw_being_dream_eligible(),
        fragments: fragments,
        generatedTokens: ex.tpw_being_dream_generated(),
        termination: ex.tpw_being_dream_termination()
      };
    },
    /* Wake: after a dreamt sleep the result carries ponderOwed: true
     * and the dream's id. The citation is a debt the engine sealed at
     * the wake; no ponder is executed by this call or claimed by it. */
    wake: function () {
      var bad = needSession('tpw_being_wake'); if (bad) return bad;
      if (ex.tpw_being_wake() !== 0) return fail('tpw_being_wake');
      return {
        ok: true,
        sleepId: ex.tpw_being_wake_sleep_id(),
        dreamt: ex.tpw_being_wake_dreamt() === 1,
        ponderOwed: ex.tpw_being_wake_ponder_owed() === 1,
        dreamId: ex.tpw_being_wake_dream_id(),
        state: ex.tpw_being_dream_state()
      };
    },

    /* ---- body schema ---- */
    /* The session's body, held by the native body module: opened
     * (and bootstrapped, event 33) when the session opened, bound to
     * the session's avatar, whose DECIDED record is the body's only
     * appearance authority. bodySnapshot takes the native pure read
     * and assembles it from the engine's own getters, names included:
     * nothing here is a local copy of the schema's tables. While the
     * appearance is UNDECIDED the form is empty, the digest is all
     * zeros and both garment lists are empty: the snapshot says so
     * plainly, exactly as the engine reports it. */
    bodySnapshot: function () {
      var bad = needSession('tpw_being_body_snapshot'); if (bad) return bad;
      if (ex.tpw_being_body_snapshot() !== 0) return fail('tpw_being_body_snapshot');
      function nameOf(fn, v) {
        var p = ex.tpw_alloc(64);
        try { return ex[fn](v, p, 64) === 0 ? readStr(p) : null; }
        finally { ex.tpw_free(p); }
      }
      function strOf(fn, i) {
        var p = ex.tpw_alloc(64);
        try { return ex[fn](i, p, 64) === 0 ? readStr(p) : null; }
        finally { ex.tpw_free(p); }
      }
      var formPtr = ex.tpw_alloc(64);
      var digPtr = ex.tpw_alloc(32);
      try {
        if (ex.tpw_being_body_form(formPtr, 64) !== 0) return fail('tpw_being_body_form');
        if (ex.tpw_being_body_digest(digPtr) !== 0) return fail('tpw_being_body_digest');
        var outfit = [], accessories = [], components = [];
        var i, n = ex.tpw_being_body_outfit_count();
        for (i = 0; i < n; i++) outfit.push(strOf('tpw_being_body_outfit_name', i));
        n = ex.tpw_being_body_accessory_count();
        for (i = 0; i < n; i++) accessories.push(strOf('tpw_being_body_accessory_name', i));
        n = ex.tpw_being_body_component_count();
        for (i = 0; i < n; i++) {
          components.push({
            present: ex.tpw_being_body_comp_present(i) === 1,
            anchorX: ex.tpw_being_body_comp_anchor_x(i),
            anchorY: ex.tpw_being_body_comp_anchor_y(i),
            part: strOf('tpw_being_body_comp_part', i)
          });
        }
        var facing = ex.tpw_being_body_facing();
        var posture = ex.tpw_being_body_posture();
        var activity = ex.tpw_being_body_activity();
        var clip = ex.tpw_being_body_animation();
        var topEmotion = ex.tpw_being_body_expr_top();
        var eye = ex.tpw_being_body_expr_eye();
        var mouth = ex.tpw_being_body_expr_mouth();
        var head = ex.tpw_being_body_expr_head();
        var postureMod = ex.tpw_being_body_expr_posture_mod();
        var arms = ex.tpw_being_body_expr_arms();
        var indicator = ex.tpw_being_body_expr_indicator();
        var appearanceState = ex.tpw_being_body_appearance_state();
        return {
          ok: true,
          isOpen: ex.tpw_being_body_is_open() === 1,
          appearanceState: appearanceState, /* 0 UNDECIDED, 1 DECIDED */
          appearance: appearanceState === 1 ? 'DECIDED' : 'UNDECIDED',
          form: readStr(formPtr),
          digest: hex(readBytes(digPtr, 32)),
          outfit: outfit,
          accessories: accessories,
          position: { x: ex.tpw_being_body_pos_x(), y: ex.tpw_being_body_pos_y() },
          facing: facing, facingName: nameOf('tpw_being_body_facing_name', facing),
          posture: posture, postureName: nameOf('tpw_being_body_posture_name', posture),
          activity: activity, activityName: nameOf('tpw_being_body_activity_name', activity),
          animation: clip, clipName: nameOf('tpw_being_body_clip_name', clip),
          frame: ex.tpw_being_body_frame(),
          tick: ex.tpw_being_body_tick_lo() + ex.tpw_being_body_tick_hi() * 4294967296,
          clipTick: ex.tpw_being_body_clip_tick_lo() + ex.tpw_being_body_clip_tick_hi() * 4294967296,
          components: components,
          expression: {
            topEmotion: topEmotion, /* vocabulary index, -1 when none set */
            topEmotionName: topEmotion >= 0 ? EMOTION_NAMES[topEmotion] : null,
            topValue: ex.tpw_being_body_expr_top_value(),
            eye: eye, eyeName: nameOf('tpw_being_body_eye_name', eye),
            mouth: mouth, mouthName: nameOf('tpw_being_body_mouth_name', mouth),
            head: head, headName: nameOf('tpw_being_body_head_name', head),
            postureModifier: postureMod,
            postureModifierName: nameOf('tpw_being_body_posture_mod_name', postureMod),
            armPosition: arms, armPositionName: nameOf('tpw_being_body_arm_name', arms),
            indicator: indicator, indicatorName: nameOf('tpw_being_body_indicator_name', indicator)
          }
        };
      } finally { ex.tpw_free(formPtr); ex.tpw_free(digPtr); }
    },
    /* Advance the body's deterministic tick by one environment tick.
     * Seals nothing in the engine (frame phase is derived). */
    bodyTick: function () {
      var bad = needSession('tpw_being_body_tick'); if (bad) return bad;
      if (ex.tpw_being_body_tick() !== 0) return fail('tpw_being_body_tick');
      return { ok: true };
    },
    /* One walking step in the native verb's own terms: one tick, a
     * move by (dx, dy) environment units, facing from the dominant
     * axis, one BODY_STATE seal (event 32). A (0, 0) step is refused
     * by the engine. */
    bodyStep: function (dx, dy) {
      var bad = needSession('tpw_being_body_step'); if (bad) return bad;
      if (ex.tpw_being_body_step(dx | 0, dy | 0) !== 0) return fail('tpw_being_body_step');
      return { ok: true };
    },
    /* A field-masked transition: pass any of {x, y} (position),
     * facing, posture, activity, animation (the BODY_* indices);
     * only the fields present change. Seals one BODY_STATE (32). */
    bodyApply: function (chg) {
      var bad = needSession('tpw_being_body_apply'); if (bad) return bad;
      chg = chg || {};
      var fields = 0;
      if (chg.x !== undefined || chg.y !== undefined) fields |= BODY_FIELDS.POSITION;
      if (chg.facing !== undefined) fields |= BODY_FIELDS.FACING;
      if (chg.posture !== undefined) fields |= BODY_FIELDS.POSTURE;
      if (chg.activity !== undefined) fields |= BODY_FIELDS.ACTIVITY;
      if (chg.animation !== undefined) fields |= BODY_FIELDS.ANIMATION;
      if (ex.tpw_being_body_apply(fields, chg.x | 0, chg.y | 0, chg.facing | 0,
                                chg.posture | 0, chg.activity | 0, chg.animation | 0) !== 0) {
        return fail('tpw_being_body_apply');
      }
      return { ok: true };
    },
    /* Compose the body's stored expression descriptor from an
     * emotion state: an object mapping emotion names to values
     * (0..255); names absent from the map are unset. Seals nothing;
     * the composer cannot write back into any emotion state. Read
     * the result through bodySnapshot().expression. */
    bodyUpdateExpression: function (emotions) {
      var bad = needSession('tpw_being_body_update_expression'); if (bad) return bad;
      var values = new Uint8Array(EMOTION_NAMES.length);
      var setflags = new Uint8Array(EMOTION_NAMES.length);
      emotions = emotions || {};
      for (var i = 0; i < EMOTION_NAMES.length; i++) {
        var v = emotions[EMOTION_NAMES[i]];
        if (typeof v === 'number') {
          values[i] = Math.max(0, Math.min(255, Math.round(v)));
          setflags[i] = 1;
        }
      }
      var vp = writeBytes(values);
      var sp = writeBytes(setflags);
      try {
        if (ex.tpw_being_body_update_expression(vp, sp) !== 0) return fail('tpw_being_body_update_expression');
        return { ok: true };
      } finally { ex.tpw_free(vp); ex.tpw_free(sp); }
    },

    /* ---- generation (engine bridge, coordinator contract) ---- */
    /* True only when the wasm module actually exports every gen
     * function. Distinguishes "export missing" (pre-integration) from
     * "export present but unbound" (state 0). */
    genAvailable: function () {
      if (!ex) return false;
      return GEN_EXPORTS.every(function (n) { return typeof ex[n] === 'function'; });
    },
    genMissingExports: function () {
      if (!ex) return GEN_EXPORTS.slice();
      return GEN_EXPORTS.filter(function (n) { return typeof ex[n] !== 'function'; });
    },
    /* Feed bytes into the module memfs under name, the same surface
     * pack loading uses today (tpw_memfs_add). Returns a result object. */
    memfsAdd: function (name, bytes) {
      if (!ex) return { ok: false, error: 'the wasm engine is not loaded' };
      if (typeof ex.tpw_memfs_add !== 'function') return { ok: false, missing: true, error: 'tpw_memfs_add export missing' };
      var data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
      var dp = writeBytes(data);
      var rc = withStr(name, function (np) { return ex.tpw_memfs_add(np, dp, data.length); });
      if (rc !== 0) { ex.tpw_free(dp); return fail('tpw_memfs_add'); }
      /* NO free on success: tpw_memfs_add registers a ref entry, a
       * zero-copy alias of this very allocation (see PORT-INVENTORY,
       * the platform shim). Freeing it would leave the entry pointing
       * at reusable memory, and the next engine allocation would
       * overwrite the registered bytes (this exact failure killed the
       * first integrated genInit: the forward pass's KV allocation
       * landed on the freed tokenizer table). Ownership of the
       * allocation passes to the memfs entry; registering the same
       * name again replaces the ref. */
      return { ok: true, name: name, bytes: data.length };
    },
    genState: function () {
      if (!ex || !this.genAvailable()) return -1;
      try { return ex.tpw_being_gen_state(); } catch (e) { return -1; }
    },
    genStateName: function () {
      var s = this.genState();
      return s === -1 ? 'error-or-unavailable' : (GEN_STATE_NAMES[s] || String(s));
    },
    /* packPath / tokPath are memfs names already fed via memfsAdd. */
    genInit: function (packPath, tokPath) {
      var bad = needSession('tpw_being_gen_init'); if (bad) return bad;
      if (!this.genAvailable()) return { ok: false, missing: true, error: 'generation exports missing from engine.wasm: ' + this.genMissingExports().join(', ') };
      var rc = withStr(packPath, function (pp) {
        return withStr(tokPath, function (tp) { return ex.tpw_being_gen_init(pp, tp); });
      });
      if (rc !== 0) return fail('tpw_being_gen_init');
      return { ok: true, state: this.genState() };
    },
    /* opts: {seed, maxTokens, temperatureMilli, topK, topPMilli}.
     * seed is an explicit non-negative integer; it is split exactly
     * into the contract's seed_lo / seed_hi 32-bit halves. */
    genBegin: function (prompt, opts) {
      var bad = needSession('tpw_being_gen_begin'); if (bad) return bad;
      if (!this.genAvailable()) return { ok: false, missing: true, error: 'generation exports missing from engine.wasm: ' + this.genMissingExports().join(', ') };
      opts = opts || {};
      var seed = (typeof opts.seed === 'number' && opts.seed >= 0) ? Math.floor(opts.seed) : 0;
      var lo = seed >>> 0;
      var hi = Math.floor(seed / 4294967296) >>> 0;
      var bytes = enc.encode(String(prompt || ''));
      var pp = writeBytes(bytes);
      try {
        var rc = ex.tpw_being_gen_begin(pp, bytes.length, lo, hi,
          opts.maxTokens != null ? opts.maxTokens | 0 : GEN_DEFAULTS.maxTokens,
          opts.temperatureMilli != null ? opts.temperatureMilli | 0 : GEN_DEFAULTS.temperatureMilli,
          opts.topK != null ? opts.topK | 0 : GEN_DEFAULTS.topK,
          opts.topPMilli != null ? opts.topPMilli | 0 : GEN_DEFAULTS.topPMilli);
        if (rc !== 0) return fail('tpw_being_gen_begin');
        return { ok: true, state: this.genState(), seed: seed };
      } finally { ex.tpw_free(pp); }
    },
    /* The chunked begin (engine exports tpw_being_gen_begin_start /
     * tpw_being_gen_begin_push): the prompt feed is the prefill, one
     * forward pass per prompt token, and the one-shot genBegin runs it
     * as a single synchronous call. genBeginChunked feeds it in slices
     * of GEN_BEGIN_CHUNK pushes, yielding to the event loop between
     * slices, so the page stays live however long the prompt is.
     * onProgress(remaining) is called after each slice with the number
     * of prompt tokens still to feed. Same result shape as genBegin. */
    genChunkedAvailable: function () {
      return !!ex && typeof ex.tpw_being_gen_begin_start === 'function' && typeof ex.tpw_being_gen_begin_push === 'function';
    },
    genBeginStart: function (prompt, opts) {
      var bad = needSession('tpw_being_gen_begin_start'); if (bad) return bad;
      if (!this.genChunkedAvailable()) return { ok: false, missing: true, error: 'chunked generation exports missing from engine.wasm' };
      opts = opts || {};
      var seed = (typeof opts.seed === 'number' && opts.seed >= 0) ? Math.floor(opts.seed) : 0;
      var lo = seed >>> 0;
      var hi = Math.floor(seed / 4294967296) >>> 0;
      var bytes = enc.encode(String(prompt || ''));
      var pp = writeBytes(bytes);
      try {
        var rc = ex.tpw_being_gen_begin_start(pp, bytes.length, lo, hi,
          opts.maxTokens != null ? opts.maxTokens | 0 : GEN_DEFAULTS.maxTokens,
          opts.temperatureMilli != null ? opts.temperatureMilli | 0 : GEN_DEFAULTS.temperatureMilli,
          opts.topK != null ? opts.topK | 0 : GEN_DEFAULTS.topK,
          opts.topPMilli != null ? opts.topPMilli | 0 : GEN_DEFAULTS.topPMilli);
        if (rc !== 0) return fail('tpw_being_gen_begin_start');
        return { ok: true, state: this.genState(), seed: seed };
      } finally { ex.tpw_free(pp); }
    },
    /* Feed one slice: {ok, remaining} ... remaining 0 means the begin
     * is complete and genNext may run. */
    genBeginPush: function (budget) {
      var bad = needSession('tpw_being_gen_begin_push'); if (bad) return bad;
      if (!this.genChunkedAvailable()) return { ok: false, missing: true, error: 'chunked generation exports missing from engine.wasm' };
      var rem = ex.tpw_being_gen_begin_push(budget | 0);
      if (rem < 0) return fail('tpw_being_gen_begin_push');
      return { ok: true, remaining: rem, state: this.genState() };
    },
    genBeginChunked: async function (prompt, opts, onProgress) {
      var begun = this.genBeginStart(prompt, opts);
      if (!begun.ok) return begun;
      for (;;) {
        var step = this.genBeginPush(GEN_BEGIN_CHUNK);
        if (!step.ok) return step;
        if (typeof onProgress === 'function') onProgress(step.remaining);
        if (step.remaining <= 0) break;
        if (typeof setTimeout === 'function') await new Promise(function (r) { setTimeout(r, 0); });
      }
      return { ok: true, state: this.genState(), seed: begun.seed };
    },
    /* One step: {ok, done, token} ... token -1 means finished. */
    genNext: function () {
      var bad = needSession('tpw_being_gen_next'); if (bad) return bad;
      if (!this.genAvailable()) return { ok: false, missing: true, error: 'generation exports missing from engine.wasm' };
      var tok = ex.tpw_being_gen_next();
      if (tok === -1 && this.genState() === -1) return fail('tpw_being_gen_next');
      return { ok: true, token: tok, done: tok === -1, state: this.genState() };
    },
    genOutputText: function () {
      var bad = needSession('tpw_being_gen_output_text'); if (bad) return bad;
      if (!this.genAvailable()) return { ok: false, missing: true, error: 'generation exports missing from engine.wasm' };
      var cap = GEN_OUTPUT_CAP;
      var op = ex.tpw_alloc(cap);
      try {
        var n = ex.tpw_being_gen_output_text(op, cap);
        if (n < 0) return fail('tpw_being_gen_output_text');
        var len = Math.min(n, cap);
        return { ok: true, text: dec.decode(readBytes(op, len)), length: n };
      } finally { ex.tpw_free(op); }
    },
    /* Full loop over the primitives, yielding between tokens so a
     * caller (the page) can keep its UI live. onDelta(textSoFar) is
     * called after each token with the full decoded text so far. */
    genGenerate: async function (prompt, opts, onDelta) {
      var begun = this.genChunkedAvailable() ? await this.genBeginChunked(prompt, opts) : this.genBegin(prompt, opts);
      if (!begun.ok) return begun;
      var tokens = 0;
      var text = '';
      for (;;) {
        var step = this.genNext();
        if (!step.ok) return step;
        if (step.done) break;
        tokens++;
        var out = this.genOutputText();
        if (!out.ok) return out;
        text = out.text;
        if (typeof onDelta === 'function') onDelta(text);
        if (typeof setTimeout === 'function') await new Promise(function (r) { setTimeout(r, 0); });
      }
      var fin = this.genOutputText();
      if (fin.ok) text = fin.text;
      return { ok: true, text: text, tokens: tokens, seed: begun.seed, state: this.genState() };
    },


    /* ---- hemisphere seating (Phase 2, live integration) ---- */
    /* Two distinct paths, labelled honestly everywhere they surface:
     * seat() is the harness's NATIVE seat path (tpw_being_seat ->
     * pchie_being_session_seat): it streams and verifies the pack and
     * SEALS every seat (left, right, metacognate) in the session
     * journal. seatUdec() is the adapter-level directed bind
     * (tpw_being_seat_udec): it deep-verifies a UDEC pack and binds it
     * into both hemispheres, but it is NOT journal-sealed; no seat
     * records are written, and it must never be described as sealed.
     * packPath is a memfs name already fed via memfsAdd. A pack the
     * engine cannot run is never presented as a live seat by either
     * path: seating a pack whose architecture has no forward pass in
     * this engine (today: Nemotron and Qwen3 packs) seats the weights
     * in the harness only; it does not make that architecture
     * runnable, and callers must say so. */
    seatAvailable: function () {
      return !!ex && typeof ex.tpw_being_seat === 'function' && typeof ex.tpw_being_seat_udec === 'function';
    },
    seat: function (packPath) {
      var bad = needSession('tpw_being_seat'); if (bad) return bad;
      if (typeof ex.tpw_being_seat !== 'function') return { ok: false, missing: true, error: 'tpw_being_seat export missing' };
      var rc = withStr(packPath, function (pp) { return ex.tpw_being_seat(pp); });
      if (rc !== 0) return fail('tpw_being_seat');
      return { ok: true, path: 'native', sealed: true, packPath: packPath };
    },
    seatUdec: function (packPath) {
      var bad = needSession('tpw_being_seat_udec'); if (bad) return bad;
      if (typeof ex.tpw_being_seat_udec !== 'function') return { ok: false, missing: true, error: 'tpw_being_seat_udec export missing' };
      var rc = withStr(packPath, function (pp) { return ex.tpw_being_seat_udec(pp); });
      if (rc !== 0) return fail('tpw_being_seat_udec');
      return { ok: true, path: 'adapter-bind', sealed: false, packPath: packPath };
    },
    /* The engine's own live journal recompute: 1 match, 0 mismatch,
     * -1 no session. */
    beingVerify: function () {
      if (!ex || !sessionOpen || typeof ex.tpw_being_verify !== 'function') return -1;
      return ex.tpw_being_verify();
    },

    /* ---- art studio ---- */
    /* The session's studio (native art module): a deterministic
     * pixel-art canvas whose pixels are a pure function of its ordered
     * op list. No canvas exists until artCreate. Every drawing call
     * seals its event (48..55, PROVISIONAL) in the engine; reads seal
     * nothing. Inspection is SYMBOLIC (dimensions, palette, per-row
     * color runs, named shapes), never a claim of visual perception. */
    artCreate: function (w, h) {
      var bad = needSession('tpw_being_art_create'); if (bad) return bad;
      if (ex.tpw_being_art_create(w | 0, h | 0) !== 0) return fail('tpw_being_art_create');
      return { ok: true, width: ex.tpw_being_art_width(), height: ex.tpw_being_art_height() };
    },
    artSelect: function (color) {
      var bad = needSession('tpw_being_art_select'); if (bad) return bad;
      if (ex.tpw_being_art_select(color | 0) !== 0) return fail('tpw_being_art_select');
      return { ok: true, color: ex.tpw_being_art_current_color() };
    },
    artPixel: function (x, y) {
      var bad = needSession('tpw_being_art_pixel'); if (bad) return bad;
      if (ex.tpw_being_art_pixel(x | 0, y | 0) !== 0) return fail('tpw_being_art_pixel');
      return { ok: true };
    },
    artLine: function (x0, y0, x1, y1) {
      var bad = needSession('tpw_being_art_line'); if (bad) return bad;
      if (ex.tpw_being_art_line(x0 | 0, y0 | 0, x1 | 0, y1 | 0) !== 0) return fail('tpw_being_art_line');
      return { ok: true };
    },
    artRect: function (x0, y0, x1, y1, filled) {
      var bad = needSession('tpw_being_art_rect'); if (bad) return bad;
      if (ex.tpw_being_art_rect(x0 | 0, y0 | 0, x1 | 0, y1 | 0, filled ? 1 : 0) !== 0) return fail('tpw_being_art_rect');
      return { ok: true };
    },
    artCircle: function (cx, cy, r, filled) {
      var bad = needSession('tpw_being_art_circle'); if (bad) return bad;
      if (ex.tpw_being_art_circle(cx | 0, cy | 0, r | 0, filled ? 1 : 0) !== 0) return fail('tpw_being_art_circle');
      return { ok: true };
    },
    artFill: function (x, y) {
      var bad = needSession('tpw_being_art_fill'); if (bad) return bad;
      if (ex.tpw_being_art_fill(x | 0, y | 0) !== 0) return fail('tpw_being_art_fill');
      return { ok: true };
    },
    artErase: function (x, y) {
      var bad = needSession('tpw_being_art_erase'); if (bad) return bad;
      if (ex.tpw_being_art_erase(x | 0, y | 0) !== 0) return fail('tpw_being_art_erase');
      return { ok: true };
    },
    artUndo: function () {
      var bad = needSession('tpw_being_art_undo'); if (bad) return bad;
      if (ex.tpw_being_art_undo() !== 0) return fail('tpw_being_art_undo');
      return { ok: true, ops: ex.tpw_being_art_op_count() };
    },
    artRedo: function () {
      var bad = needSession('tpw_being_art_redo'); if (bad) return bad;
      if (ex.tpw_being_art_redo() !== 0) return fail('tpw_being_art_redo');
      return { ok: true, ops: ex.tpw_being_art_op_count() };
    },
    artPixelAt: function (x, y) {
      if (!ex || !sessionOpen) return -1;
      return ex.tpw_being_art_pixel_at(x | 0, y | 0);
    },
    artOpCount: function () {
      if (!ex || !sessionOpen) return -1;
      return ex.tpw_being_art_op_count();
    },
    artHash: function () {
      var bad = needSession('tpw_being_art_hash'); if (bad) return bad;
      var p = ex.tpw_alloc(32);
      try {
        if (ex.tpw_being_art_hash(p) !== 0) return fail('tpw_being_art_hash');
        return { ok: true, hash: hex(readBytes(p, 32)) };
      } finally { ex.tpw_free(p); }
    },
    /* The symbolic inspection text, exactly as the engine formats it. */
    artInspect: function () {
      var bad = needSession('tpw_being_art_inspect'); if (bad) return bad;
      var p = ex.tpw_alloc(16384);
      try {
        var need = ex.tpw_being_art_inspect(p, 16384);
        if (need < 0) return fail('tpw_being_art_inspect');
        return { ok: true, text: readStr(p), truncated: need >= 16384 };
      } finally { ex.tpw_free(p); }
    },
    /* origin: ART_ORIGINS value. tsMs: caller-supplied creation time
     * (the engine reads no clock). */
    artSave: function (resident, title, description, origin, tsMs) {
      var bad = needSession('tpw_being_art_save'); if (bad) return bad;
      var ts = tsMs || 0;
      var lo = ts >>> 0, hi = Math.floor(ts / 4294967296) >>> 0;
      var rc = withStr(resident, function (rp) {
        return withStr(title || '', function (tp) {
          return withStr(description || '', function (dp) {
            return ex.tpw_being_art_save(rp, tp, dp, origin | 0, lo, hi);
          });
        });
      });
      if (rc !== 0) return fail('tpw_being_art_save');
      return { ok: true, id: ex.tpw_being_art_last_id() };
    },
    artName: function (id, title) {
      var bad = needSession('tpw_being_art_name'); if (bad) return bad;
      var rc = withStr(title, function (tp) { return ex.tpw_being_art_name(id | 0, tp); });
      if (rc !== 0) return fail('tpw_being_art_name');
      return { ok: true };
    },
    artRecordCount: function () {
      if (!ex || !sessionOpen) return -1;
      return ex.tpw_being_art_record_count();
    },
    artRecord: function (id) {
      var bad = needSession('tpw_being_art_record'); if (bad) return bad;
      if (ex.tpw_being_art_record(id | 0) !== 0) return fail('tpw_being_art_record');
      function strOf(fn) {
        var p = ex.tpw_alloc(128);
        try { return ex[fn](p, 128) === 0 ? readStr(p) : null; }
        finally { ex.tpw_free(p); }
      }
      var hp = ex.tpw_alloc(32);
      try {
        if (ex.tpw_being_art_record_hash(hp) !== 0) return fail('tpw_being_art_record_hash');
        var origin = ex.tpw_being_art_record_origin();
        return {
          ok: true, id: id | 0,
          title: strOf('tpw_being_art_record_title'),
          resident: strOf('tpw_being_art_record_resident'),
          origin: origin, originName: ART_ORIGIN_NAMES[origin] || String(origin),
          revision: ex.tpw_being_art_record_revision(),
          displaySlot: ex.tpw_being_art_record_slot(),
          archived: ex.tpw_being_art_record_archived() === 1,
          hash: hex(readBytes(hp, 32))
        };
      } finally { ex.tpw_free(hp); }
    },
    artDisplay: function (id, slot) {
      var bad = needSession('tpw_being_art_display'); if (bad) return bad;
      if (ex.tpw_being_art_display(id | 0, slot | 0) !== 0) return fail('tpw_being_art_display');
      return { ok: true };
    },
    artRemoveDisplay: function (slot) {
      var bad = needSession('tpw_being_art_remove_display'); if (bad) return bad;
      if (ex.tpw_being_art_remove_display(slot | 0) !== 0) return fail('tpw_being_art_remove_display');
      return { ok: true };
    },
    artArchive: function (id) {
      var bad = needSession('tpw_being_art_archive'); if (bad) return bad;
      if (ex.tpw_being_art_archive(id | 0) !== 0) return fail('tpw_being_art_archive');
      return { ok: true };
    },
    artSlotArtwork: function (slot) {
      if (!ex || !sessionOpen) return -1;
      return ex.tpw_being_art_slot_artwork(slot | 0);
    },
    /* The slot registry as data, read from the engine's own table:
     * [{slot, name, room, kind}] for slots 1..artSlotCount. */
    artSlots: function () {
      var bad = needSession('tpw_being_art_slot_count'); if (bad) return bad;
      function strOf(fn, slot) {
        var p = ex.tpw_alloc(64);
        try { return ex[fn](slot, p, 64) === 0 ? readStr(p) : null; }
        finally { ex.tpw_free(p); }
      }
      var out = [];
      var n = ex.tpw_being_art_slot_count();
      for (var i = 1; i <= n; i++) {
        out.push({ slot: i, name: strOf('tpw_being_art_slot_name', i),
                   room: strOf('tpw_being_art_slot_room', i), kind: strOf('tpw_being_art_slot_kind', i),
                   x: ex.tpw_being_art_slot_x(i), y: ex.tpw_being_art_slot_y(i) });
      }
      return { ok: true, slots: out };
    },
    /* Replay a saved record's ops onto the canvas; 1 when the
     * resulting canvas hash equals the record's stored hash. */
    artReplay: function (id) {
      var bad = needSession('tpw_being_art_replay'); if (bad) return bad;
      var rc = ex.tpw_being_art_replay(id | 0);
      if (rc < 0) return fail('tpw_being_art_replay');
      return { ok: true, hashMatches: rc === 1 };
    },
    /* ---- the engine session journal (NOT the page's JS journal) ---- */
    /* Writes the session journal JSONL inside the module's memory file
     * system and reads it back through tpw_memfs_size/tpw_memfs_read,
     * then verifies it two ways the engine itself offers: the live
     * chain recompute (tpw_being_verify) and the file replay-verify
     * (tpw_being_journal_verify). */
    journalExport: function () {
      var bad = needSession('tpw_being_journal_write'); if (bad) return bad;
      var rc = withStr(JOURNAL_PATH, function (pp) { return ex.tpw_being_journal_write(pp); });
      if (rc !== 0) return fail('tpw_being_journal_write');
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
          entries.push({ seq: e.seq, kind: e.kind, event: name, head: e.head, what: e.what || '',
                         payloadHex: typeof e.payload_hex === 'string' ? e.payload_hex : '' });
        } catch (err) { /* an unparseable line is dropped, never invented */ }
      });
      var verify = { liveChain: ex.tpw_being_verify() }; /* 1 match, 0 mismatch, -1 no session */
      var headPtr = ex.tpw_alloc(32);
      var nPtr = ex.tpw_alloc(8);
      try {
        var vrc = withStr(JOURNAL_PATH, function (pp) { return ex.tpw_being_journal_verify(pp, headPtr, nPtr); });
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
  REFLECT_EVENT_NAMES: REFLECT_EVENT_NAMES,
  BODY_FIELDS: BODY_FIELDS,
  BODY_FACING: BODY_FACING,
  BODY_POSTURE: BODY_POSTURE,
  BODY_ACTIVITY: BODY_ACTIVITY,
  BODY_CLIP: BODY_CLIP,
  GEN_STATE_NAMES: GEN_STATE_NAMES,
  GEN_EXPORTS: GEN_EXPORTS,
  GEN_DEFAULTS: GEN_DEFAULTS,
  ART_ORIGINS: ART_ORIGINS,
  ART_ORIGIN_NAMES: ART_ORIGIN_NAMES
};

if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') {
  window.TensorBeingsEngineLib = api;
  /* The Engine Room mount point's bridge: one singleton for the page.
   * Nothing is loaded until app.js calls .load(). */
  window.TensorBeingsEngine = createEngineBridge({});
}
