/* Tensor Beings, Crew C (Knowledge and Nourishment): the Kitchen's
 * data and broker layers (directive sections 6, 7.1, 10, 11, 12).
 * Phase 4 (Crew C4, the Library) extends the same broker with the
 * Wikidata adapter (section 7.2) and the Open Library adapter
 * (section 7.6); see the allowlist comment at ALLOWED for the exact
 * allowlist change, and library.js for browsing, reading intentions
 * and interleaved topic offers (sections 3.3 and 9).
 *
 * ADAPTATION NOTE (directive section 10): the directive's record is a
 * "proposed transport schema, not a replacement for existing PCHIE
 * canonical record formats". This repo's page layer has no canonical
 * knowledge-record format yet (the computer desk shelves books as
 * loose {kind, title, ...} page-state items), so the normalized
 * record below ADOPTS the directive's field names verbatim and adds
 * only page-layer bookkeeping, namespaced so it can never be mistaken
 * for an engine record: `supersedes` (the immutability chain),
 * `origin` (the section 4.1 activity origin that brought it in),
 * `classification` (the section 6.2 food label) and `visitor_supplied`
 * (a permanent provenance flag). Records live in versioned
 * localStorage keys of their own (see KEYS); the engine journal and
 * the page journal are untouched by storage here. Retrieval events
 * are reported to the page's experiment log (xlog) and page journal
 * through optional hooks, exactly as the desk's reading events are.
 *
 * HONESTY RULES, enforced in code, not just in prose:
 *  - Retrieved text is external data (trust_class "external_data"). It
 *    is stored and passed on ONLY as quoted research material with
 *    attribution. Nothing in this module executes it, follows
 *    instructions inside it, or promotes it to a decided record.
 *  - Cooking separates established facts (quoted, attributed) from
 *    inferred relationships and speculation in distinct, labeled
 *    packet sections. The inference sections are scaffold: they carry
 *    an explicit "awaits model generation" badge and no invented
 *    content, because generation is not wired in this page yet.
 *  - Digestion never decides. Its outcomes are proposals that land
 *    PROPOSED through the harness's own proposal path (the engine
 *    bridge's contemplate(), which is propose-only by design), or in
 *    this module's proposal store when the engine is not loaded.
 *    Either way the recorded status is PROPOSED, never DECIDED.
 *
 * Plain script, house style: window.TensorKitchen in the browser,
 * module.exports under Node. All network goes through an injectable
 * fetch (configure), so the smoke batteries run fully offline.
 */
(function (root) {
  'use strict';

  /* ================= configuration and safeguards ================= */

  var KEYS = {
    records: 'tensorbeing-knowledge-records-v1',
    cache: 'tensorbeing-knowledge-cache-v1',
    pantry: 'tensorbeing-pantry-v1',
    fridge: 'tensorbeing-fridge-v1',
    recipes: 'tensorbeing-recipes-v1',
    evaluations: 'tensorbeing-knowledge-evaluations-v1',
    evaluationCounter: 'tensorbeing-knowledge-evaluation-counter-v1',
    processing: 'tensorbeing-processing-v1',
    proposals: 'tensorbeing-proposals-v1',
    counter: 'tensorbeing-knowledge-counter-v1',
    appetite: 'tensorbeing-appetite-v1'
  };

  /* Section 11 safeguards, as constants the tests can read. */
  var LIMITS = {
    maxResponseBytes: 262144,     /* 256 KiB response size cap */
    timeoutMs: 8000,              /* request timeout */
    minRequestIntervalMs: 400,    /* rate limiting: at most ~2.5 req/s */
    maxExtractChars: 20000,       /* stored content cap per record */
    maxProcessingRecords: 50,     /* bounded eating/processing log */
    maxPacketIngredients: 4,      /* section 6.4: one to four */
    /* Section 14 storage caps (Phase 6, Crew G, finding F-5). The
     * reasoning: a record holds at most maxExtractChars (20,000)
     * characters, so 150 records bound the record store to roughly
     * 3 MB of text, inside a normal localStorage quota with the page
     * state, journal and other stores beside it. The fridge is a
     * cache of unprocessed material, so 40 entries is generous for a
     * working set; the pantry holds DECIDED ingredients, so its cap
     * (60) is a refusal line, never an eviction line (see
     * enforceRecordCap and stockPantry). The broker cache map gets
     * the same 150 bound as the record store it indexes.
     * Eviction policy, stated once: CACHE-CLASS material only (a
     * record referenced by no pantry entry and no recipe, and any
     * fridge entry, which is unaccepted by definition) evicts oldest
     * first, and each eviction run is journaled in aggregate through
     * the xlog and page-journal hooks. DECIDED material (pantry
     * ingredients, recipe ingredients, and by extension the records
     * they cite) is never evicted by a cap; when decided material
     * alone fills the record store, new cache entries are REFUSED
     * with a plain error instead. */
    maxKnowledgeRecords: 150,     /* section 14: bounded record store */
    maxFridgeEntries: 40,         /* section 14: bounded cache working set */
    maxPantryEntries: 60,         /* section 14: decided store, refusal line only */
    maxCacheEntries: 150,         /* section 14: bounded broker cache map */
    /* Section 14 concurrency rule, stated: at most ONE broker
     * request is in flight at any moment. The rate limiter already
     * serialized starts in practice; brokerFetch now enforces the
     * rule explicitly and refuses a concurrent call plainly rather
     * than queueing it invisibly. */
    maxConcurrentRequests: 1,
    /* Model evaluation store cap (Phase 5, Live Model Integration).
     * Evaluations are a disposition layer over the knowledge records,
     * not decided material: no pantry entry, recipe or digestion
     * outcome depends on them, so this cap MAY evict the oldest
     * evaluations first, journaled in aggregate like the other
     * cache-class evictions. The cap never touches decided material
     * (records, pantry, recipes), which keeps its own refusal lines
     * above. 300 is far beyond a normal visit's evaluations. */
    maxEvaluations: 300,          /* bounded evaluation store, oldest evictable */
    maxEvaluationRawChars: 160    /* stored raw model output bound per evaluation */
  };

  /* The providers are Wikipedia / MediaWiki (directive 7.1),
   * Wikidata (directive 7.2, Phase 4) and Open Library (directive
   * 7.6, Phase 4), and the only endpoints are the ones named here.
   * Anything else is rejected before a request is built.
   *
   * ALLOWLIST CHANGE (Phase 4, Crew C4, the Library): the allowlist
   * grew by exactly two endpoints over the Phase 3 list:
   *   - https://www.wikidata.org/w/api.php (exact path; entity
   *     search and direct entity retrieval only, broker-constructed.
   *     NO SPARQL: query.wikidata.org is NOT allowlisted, and no
   *     model-generated query of any kind is ever sent.)
   *   - https://openlibrary.org/search.json (exact path; book
   *     discovery metadata only, bounded limit.)
   * The two new entries are exact-path matches, not prefixes, so
   * arbitrary paths on those hosts (entity pages, work pages, any
   * other API route) are refused like any other non-allowlisted
   * destination. */
  var PROVIDER = 'mediawiki';
  var ALLOWED = [
    { host: 'en.wikipedia.org', pathPrefix: '/w/api.php', kind: 'action' },
    { host: 'en.wikipedia.org', pathPrefix: '/w/rest.php/v1/', kind: 'rest' },
    { host: 'www.wikidata.org', path: '/w/api.php', kind: 'wikidata-api' },
    { host: 'openlibrary.org', path: '/search.json', kind: 'openlibrary-search' }
  ];
  function validateUrl(urlStr) {
    var u;
    try { u = new URL(urlStr); } catch (e) { return { ok: false, why: 'unparseable URL' }; }
    if (u.protocol !== 'https:') return { ok: false, why: 'only https is allowed' };
    if (u.username || u.password) return { ok: false, why: 'credentials are never sent' };
    for (var i = 0; i < ALLOWED.length; i++) {
      var pathOk = ALLOWED[i].path
        ? u.pathname === ALLOWED[i].path
        : u.pathname.indexOf(ALLOWED[i].pathPrefix) === 0;
      if (u.hostname === ALLOWED[i].host && pathOk) {
        return { ok: true, url: u.toString(), kind: ALLOWED[i].kind };
      }
    }
    return { ok: false, why: 'destination is not on the endpoint allowlist (Wikipedia, Wikidata API, Open Library search only)' };
  }

  var cfg = {
    fetchImpl: null,          /* defaults to root.fetch at call time */
    storage: null,            /* defaults to root.localStorage, else memory */
    now: function () { return Date.now(); },
    xlog: null,               /* (type, data) experiment-log hook */
    journal: null,            /* (type, text) page-journal hook */
    propose: null,            /* (proposal) harness PROPOSE hook */
    evaluate: null            /* (targetKind, target) model evaluation hook, wired by app.js */
  };
  function configure(opts) {
    opts = opts || {};
    ['fetchImpl', 'storage', 'now', 'xlog', 'journal', 'propose', 'evaluate'].forEach(function (k) {
      if (opts[k] !== undefined) cfg[k] = opts[k];
    });
  }
  function memStorage() {
    var m = new Map();
    return {
      getItem: function (k) { return m.has(k) ? m.get(k) : null; },
      setItem: function (k, v) { m.set(k, String(v)); },
      removeItem: function (k) { m.delete(k); }
    };
  }
  var fallbackStore = memStorage();
  function store() {
    if (cfg.storage) return cfg.storage;
    try { if (root.localStorage) return root.localStorage; } catch (e) { /* no storage */ }
    return fallbackStore;
  }
  function loadJSON(key, dflt) {
    try {
      var raw = store().getItem(key);
      if (!raw) return dflt;
      var v = JSON.parse(raw);
      return v == null ? dflt : v;
    } catch (e) { return dflt; }
  }
  function saveJSON(key, v) {
    try { store().setItem(key, JSON.stringify(v)); } catch (e) { /* run in memory of the caller */ }
  }
  function emitXlog(type, data) {
    var fn = cfg.xlog || (typeof root.xlog === 'function' ? root.xlog : null);
    if (fn) { try { fn(type, data); } catch (e) { /* logging must never break retrieval */ } }
  }
  function emitJournal(type, text) {
    var fn = cfg.journal || (typeof root.journalAppend === 'function' ? root.journalAppend : null);
    if (fn) { try { fn(type, text); } catch (e) { /* as above */ } }
  }

  /* ================= text hygiene (section 11) ================= */

  /* Retrieved HTML is stripped to plain text. Scripts are removed
   * with their contents; no retrieved markup is ever inserted into
   * the page as HTML by this module (the panel uses textContent). */
  function stripHtml(html) {
    var s = String(html == null ? '' : html);
    s = s.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ');
    s = s.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ');
    s = s.replace(/<[^>]*>/g, ' ');
    s = s.replace(/&nbsp;/gi, ' ')
         .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
         .replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'")
         .replace(/&#(\d+);/g, function (m, n) { return String.fromCharCode(Number(n) & 0xffff); })
         .replace(/&amp;/gi, '&');
    return s.replace(/\s+/g, ' ').trim();
  }
  function estimateTokens(text) { return Math.ceil(String(text || '').length / 4); }

  async function sha256hex(str) {
    var c = root.crypto;
    if (c && c.subtle) {
      var buf = await c.subtle.digest('SHA-256', new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    }
    /* No honest hash in this context: refuse rather than fake one,
     * the same stance app.js takes for its journal. */
    throw new Error('knowledge: SHA-256 is unavailable in this context; records are not created without a content hash');
  }

  /* ================= normalized knowledge record (section 10) ===== */

  function nextId() {
    var n = Number(loadJSON(KEYS.counter, 0)) + 1;
    saveJSON(KEYS.counter, n);
    return 'knowledge_' + String(n).padStart(6, '0');
  }
  function allRecords() { return loadJSON(KEYS.records, []); }
  function getRecord(id) {
    var rs = allRecords();
    for (var i = 0; i < rs.length; i++) if (rs[i].ingredient_id === id) return rs[i];
    return null;
  }
  /* A record is DECIDED material when a pantry entry or a recipe
   * cites it: a visitor accepted it, or it was cooked into a recipe.
   * Everything else held only as a record or a fridge entry is
   * cache-class. Reading intentions cite records too, but they live
   * in library.js's store; a book discovery record is metadata the
   * Study shows, and evicting one would silently delete a cited
   * intention's target, so callers that know about intentions should
   * treat openlibrary records as decided as well: listBooks records
   * are therefore also protected here. */
  function isDecidedRecord(id) {
    var p = pantryEntries();
    for (var i = 0; i < p.length; i++) if (p[i].ingredient_id === id) return true;
    var rs = recipes();
    for (var j = 0; j < rs.length; j++) if (rs[j].ingredient_ids.indexOf(id) >= 0) return true;
    var rec = null;
    var all = allRecords();
    for (var k = 0; k < all.length; k++) if (all[k].ingredient_id === id) rec = all[k];
    if (rec && rec.provider === 'openlibrary') return true;
    return false;
  }
  function evictRecords(ids, why) {
    if (!ids.length) return;
    var rs = allRecords().filter(function (r) { return ids.indexOf(r.ingredient_id) < 0; });
    saveJSON(KEYS.records, rs);
    var f = fridgeEntries().filter(function (e) { return ids.indexOf(e.ingredient_id) < 0; });
    saveJSON(KEYS.fridge, f);
    var c = loadJSON(KEYS.cache, {});
    Object.keys(c).forEach(function (k) { if (ids.indexOf(c[k].ingredient_id) >= 0) delete c[k]; });
    saveJSON(KEYS.cache, c);
    emitXlog('knowledge_eviction', { action: 'evicted', count: ids.length, ingredientIds: ids.slice(), why: why });
    emitJournal('knowledge', 'Evicted ' + ids.length + ' cache-class knowledge record(s) under the section 14 storage cap ('
      + why + '). Decided material (accepted ingredients, recipes, book discoveries) is never evicted by the cap.');
  }
  function enforceRecordCap(incomingId) {
    var rs = allRecords();
    var excess = rs.length + 1 - LIMITS.maxKnowledgeRecords;
    if (excess <= 0) return;
    var evictable = rs.filter(function (r) {
      return r.ingredient_id !== incomingId && !isDecidedRecord(r.ingredient_id);
    });
    if (evictable.length < excess) {
      throw new Error('knowledge store is full of decided material (' + rs.length + ' records, cap '
        + LIMITS.maxKnowledgeRecords + '): refusing a new cache entry rather than evicting decided content');
    }
    evictRecords(evictable.slice(0, excess).map(function (r) { return r.ingredient_id; }),
      'record store cap ' + LIMITS.maxKnowledgeRecords);
  }
  function persistRecord(rec) {
    enforceRecordCap(rec.ingredient_id);
    var rs = allRecords();
    rs.push(rec);
    saveJSON(KEYS.records, rs);
  }

  /* createRecord(fields): builds the immutable normalized record.
   * The returned object is frozen; persistRecord stores a copy.
   * A correction is a NEW record: reviseRecord() below. */
  async function createRecord(fields) {
    fields = fields || {};
    var content = stripHtml(fields.content || '');
    if (content.length > LIMITS.maxExtractChars) content = content.slice(0, LIMITS.maxExtractChars);
    var hash = await sha256hex(content);
    var rec = {
      ingredient_id: fields.ingredient_id || nextId(),
      provider: fields.provider || PROVIDER,
      title: String(fields.title || '(untitled)'),
      domain: fields.domain || 'general',
      source_url: fields.source_url || '',
      source_revision: fields.source_revision != null ? String(fields.source_revision) : '',
      license: fields.license || '',
      attribution: fields.attribution || '',
      retrieved_at: fields.retrieved_at || new Date(cfg.now()).toISOString(),
      content_hash: hash,
      content_type: fields.content_type || 'introductory_extract',
      content: content,
      estimated_tokens: estimateTokens(content),
      validation_status: fields.validation_status || 'unverified',
      trust_class: 'external_data',
      supersedes: fields.supersedes || null,
      origin: fields.origin || 'visitor',
      classification: fields.classification || classify(fields),
      visitor_supplied: !!fields.visitor_supplied
    };
    /* Additive Phase 4 fields: present only when a provider supplies
     * them, so records written before Phase 4 (which lack them) load
     * unchanged. `associations` is the Wikidata claims summary as
     * structured data; `source_key` is a provider-native reference
     * (the Open Library work key). */
    if (Array.isArray(fields.associations)) rec.associations = fields.associations;
    if (fields.source_key) rec.source_key = String(fields.source_key);
    return Object.freeze(rec);
  }
  /* A correction or update is a new record referencing the previous
   * id; the previous record is never edited (section 10). */
  async function reviseRecord(prevId, fields) {
    var prev = getRecord(prevId);
    if (!prev) throw new Error('knowledge: cannot revise unknown record ' + prevId);
    var rec = await createRecord(Object.assign({}, fields, {
      supersedes: prevId,
      provider: (fields && fields.provider) || prev.provider,
      origin: (fields && fields.origin) || prev.origin
    }));
    persistRecord(rec);
    emitXlog('knowledge_record', { action: 'revised', ingredientId: rec.ingredient_id, supersedes: prevId, provider: rec.provider, origin: rec.origin });
    return rec;
  }

  /* ================= food classification (section 6.2) ============ */
  /* Interface convention data: labels only, never mandatory
   * preferences (section 6.2, last paragraph). */
  var FOOD_CLASSES = {
    fruit: 'Small factual discoveries',
    bread: 'Foundational knowledge',
    vegetables: 'Logic and mathematical exercises',
    eggs: 'Questions and unsolved puzzles',
    rice: 'General contextual information',
    spices: 'Novel perspectives and unusual associations',
    milk: 'Introductory material',
    cookies: 'Stories, humor and recreational knowledge',
    coffee: 'Short reasoning exercises',
    water: 'Maintenance and rest',
    soup: 'Multi-domain knowledge synthesis'
  };
  function classify(f) {
    f = f || {};
    if (f.classification && FOOD_CLASSES[f.classification]) return f.classification;
    var ct = f.content_type || '';
    if (ct === 'introductory_extract') return 'milk';
    if (ct === 'exercise') {
      if (f.domain === 'logic') return 'coffee';
      if (f.domain === 'pattern' || f.domain === 'sequence') return 'eggs';
      return 'vegetables';
    }
    if (ct === 'random_discovery') return 'fruit';
    if (ct === 'synthesis_packet') return 'soup';
    if (ct === 'question') return 'eggs';
    if (ct === 'story') return 'cookies';
    if (ct === 'structured_entity') return 'spices';
    if (ct === 'book_discovery') return 'cookies';
    if (ct === 'foundational') return 'bread';
    if (ct === 'maintenance') return 'water';
    if (ct === 'perspective') return 'spices';
    return 'rice';
  }

  /* ================= the Knowledge Broker (sections 7.1, 11) ====== */

  var lastRequestAt = 0;
  function sleepMs(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }

  /* Offline operation and concurrency (sections 13, 14, 20 Phase 6;
   * Crew G). One broker request in flight at a time
   * (LIMITS.maxConcurrentRequests): a concurrent call is refused
   * plainly at once. When a fetch fails at the network layer, the
   * outage is journaled ONCE (xlog + page journal) and later
   * failures during the same outage stay quiet in the journal,
   * though each caller still gets its own error at once: broker
   * calls fail fast, they never hang on a dead network (the 8 s
   * timeout already bounds even a silently-dropping one). The first
   * success after an outage journals the recovery and re-arms the
   * notice. While offline the residence runs on what it holds:
   * cached records stay browsable through library.js (a pure
   * storage read) and procgen exercises need no network at all. */
  var brokerInFlight = 0;
  var offlineNotified = false;
  function noteBrokerFailure(e) {
    var msg = String(e && e.message ? e.message : e);
    var isHttp = /^knowledge broker: HTTP /.test(msg) || /^knowledge broker: refused/.test(msg)
      || /^knowledge broker: response/.test(msg) || /^knowledge broker: unexpected/.test(msg)
      || /^knowledge broker: no /.test(msg);
    if (isHttp || offlineNotified) return;
    offlineNotified = true;
    emitXlog('knowledge_broker', { action: 'offline', error: msg,
      note: 'the network appears unavailable; the residence is running on cached records and procedural generation, and this outage is journaled once, not per attempt' });
    emitJournal('knowledge', 'The Knowledge Broker could not reach the network (' + msg
      + '). The residence is offline: it runs on cached records and procedural generation until a request succeeds again. This outage is journaled once, not per attempt.');
  }
  function noteBrokerSuccess() {
    if (!offlineNotified) return;
    offlineNotified = false;
    emitXlog('knowledge_broker', { action: 'online', note: 'a broker request succeeded; the outage that was journaled earlier is over' });
    emitJournal('knowledge', 'The Knowledge Broker reached the network again; the offline period journaled earlier is over.');
  }
  function brokerStatus() {
    return { inFlight: brokerInFlight, maxConcurrentRequests: LIMITS.maxConcurrentRequests, offline: offlineNotified };
  }

  /* readBrokerBody(resp, deadline, controller): consumes a response
   * body under the section 11 limits, enforced DURING consumption
   * (W-M2). The body is streamed chunk by chunk; a running byte
   * count is checked against LIMITS.maxResponseBytes as each chunk
   * lands, and the moment the count passes the cap the stream is
   * cancelled and the request aborted, instead of buffering the
   * whole body and measuring it afterwards. Every chunk read races
   * the request deadline, and the caller keeps the abort timer
   * armed until this returns, so a slow-drip body cannot outlive
   * the deadline either. The cutoff errors keep the broker's
   * established shapes ("response too large", "request timed out"),
   * with the streaming cutoff saying so, so a caller can tell a
   * mid-stream abort apart from the declared-length refusal above
   * and from a body that merely arrived complete and oversize.
   * A transport that exposes no body stream (older engines, the
   * injected test doubles) falls back to text() raced against the
   * same deadline, with the byte count checked the moment the text
   * lands: the cap and the deadline bind there too; only the
   * mid-stream cutoff needs a real stream, which every real fetch
   * provides. */
  async function readBrokerBody(resp, deadline, controller) {
    var body = resp.body;
    if (!body || typeof body.getReader !== 'function') {
      var whole = await Promise.race([resp.text(), deadline]);
      var wholeBytes = new TextEncoder().encode(whole).length;
      if (wholeBytes > LIMITS.maxResponseBytes) {
        throw new Error('knowledge broker: response too large (' + wholeBytes + ' bytes, cap ' + LIMITS.maxResponseBytes + ')');
      }
      return whole;
    }
    var reader = body.getReader();
    var decoder = new TextDecoder();
    var parts = [];
    var total = 0;
    try {
      for (;;) {
        var step = await Promise.race([reader.read(), deadline]);
        if (step.done) break;
        total += step.value.byteLength;
        if (total > LIMITS.maxResponseBytes) {
          if (controller) { try { controller.abort(); } catch (e) { /* the request is being dropped either way */ } }
          throw new Error('knowledge broker: response too large (streaming cutoff: the body passed the '
            + LIMITS.maxResponseBytes + ' byte cap mid-response, aborted at ' + total + ' bytes)');
        }
        parts.push(decoder.decode(step.value, { stream: true }));
      }
      parts.push(decoder.decode());
      return parts.join('');
    } catch (e) {
      try { await reader.cancel(); } catch (e2) { /* the stream is being dropped either way */ }
      throw e;
    } finally {
      try { reader.releaseLock(); } catch (e3) { /* a cancelled reader may hold no lock to release */ }
    }
  }

  /* brokerFetch(urlStr): the single network doorway. Every safeguard
   * in section 11 is enforced here, in order, before or around the
   * one GET this module ever makes. Asynchronous throughout: it never
   * blocks any tick loop, and callers journal the completion. */
  async function brokerFetch(urlStr, redirectCount) {
    if (!redirectCount) {
      if (brokerInFlight >= LIMITS.maxConcurrentRequests) {
        throw new Error('knowledge broker: a request is already in flight (concurrency limit '
          + LIMITS.maxConcurrentRequests + '); wait for it to finish rather than queueing invisibly');
      }
      brokerInFlight += 1;
      try {
        var out = await brokerFetchInner(urlStr, 0);
        noteBrokerSuccess();
        return out;
      } catch (e) {
        noteBrokerFailure(e);
        throw e;
      } finally {
        brokerInFlight -= 1;
      }
    }
    return brokerFetchInner(urlStr, redirectCount);
  }
  async function brokerFetchInner(urlStr, redirectCount) {
    var redirects = redirectCount || 0;
    var v = validateUrl(urlStr);
    if (!v.ok) {
      emitXlog('knowledge_broker', { action: 'rejected', url: String(urlStr), why: v.why });
      throw new Error('knowledge broker: refused: ' + v.why);
    }
    var wait = LIMITS.minRequestIntervalMs - (cfg.now() - lastRequestAt);
    if (wait > 0) await sleepMs(wait);
    lastRequestAt = cfg.now();

    var fetchImpl = cfg.fetchImpl || root.fetch;
    if (typeof fetchImpl !== 'function') throw new Error('knowledge broker: no fetch available in this context');
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timedOut = false;
    /* W-M2: the abort timer and the deadline race stay armed until
     * the response body is FULLY consumed, not just until the
     * headers land. The timer is cleared in the finally below, on
     * every exit path, and readBrokerBody races the same deadline
     * for every chunk it pulls. */
    var timer = setTimeout(function () { timedOut = true; if (controller) controller.abort(); }, LIMITS.timeoutMs);
    var deadline = sleepMs(LIMITS.timeoutMs + 50).then(function () {
      throw new Error('knowledge broker: request timed out after ' + LIMITS.timeoutMs + ' ms');
    });
    deadline.catch(function () { /* the races observe the rejection; this only keeps a never-raced deadline quiet */ });
    var resp;
    try {
      var attempt = fetchImpl(v.url, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'manual',
        headers: { 'Accept': 'application/json' },
        signal: controller ? controller.signal : undefined
      });
      resp = await Promise.race([attempt, deadline]);
    } catch (e) {
      clearTimeout(timer);
      if (timedOut) throw new Error('knowledge broker: request timed out after ' + LIMITS.timeoutMs + ' ms');
      throw e;
    }

    try {
      /* Redirect validation: a redirect is followed by hand, once, and
       * only to another allowlisted destination. */
      if (resp.status >= 300 && resp.status < 400) {
        if (redirects >= 1) throw new Error('knowledge broker: refused redirect: too many redirects (limit 1)');
        var loc = resp.headers && resp.headers.get ? resp.headers.get('location') : null;
        var rv = loc ? validateUrl(new URL(loc, v.url).toString()) : { ok: false, why: 'redirect without a location' };
        if (!rv.ok) throw new Error('knowledge broker: refused redirect: ' + rv.why);
        return brokerFetchInner(rv.url, redirects + 1);
      }
      if (!resp.ok) throw new Error('knowledge broker: HTTP ' + resp.status + ' from ' + v.url);

      var ctype = resp.headers && resp.headers.get ? (resp.headers.get('content-type') || '') : '';
      if (!/application\/json/i.test(ctype)) {
        throw new Error('knowledge broker: unexpected content-type "' + ctype + '" (expected application/json)');
      }
      var declared = resp.headers && resp.headers.get ? Number(resp.headers.get('content-length') || 0) : 0;
      if (declared && declared > LIMITS.maxResponseBytes) {
        throw new Error('knowledge broker: response too large (' + declared + ' bytes declared, cap ' + LIMITS.maxResponseBytes + ')');
      }
      var text = await readBrokerBody(resp, deadline, controller);
      try { return JSON.parse(text); }
      catch (e) { throw new Error('knowledge broker: response was not valid JSON'); }
    } catch (e) {
      if (timedOut) throw new Error('knowledge broker: request timed out after ' + LIMITS.timeoutMs + ' ms');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /* Cache: normalized records keyed by a stable request key, under a
   * versioned key of their own. A cache hit never fetches. */
  function cacheGet(key) {
    var c = loadJSON(KEYS.cache, {});
    return c[key] || null;
  }
  function cachePut(key, ingredientId) {
    var c = loadJSON(KEYS.cache, {});
    c[key] = { ingredient_id: ingredientId, cached_at: new Date(cfg.now()).toISOString() };
    var keys = Object.keys(c);
    if (keys.length > LIMITS.maxCacheEntries) {
      keys.sort(function (a, b) { return String(c[a].cached_at).localeCompare(String(c[b].cached_at)); });
      var drop = keys.slice(0, keys.length - LIMITS.maxCacheEntries);
      drop.forEach(function (k) { delete c[k]; });
      emitXlog('knowledge_eviction', { action: 'cache-evicted', count: drop.length, why: 'broker cache cap ' + LIMITS.maxCacheEntries });
    }
    saveJSON(KEYS.cache, c);
  }

  function attributionFor(title, url, revision) {
    return '"' + title + '", Wikipedia (en.wikipedia.org), revision ' + (revision || 'unknown')
      + ', CC BY-SA 4.0. ' + url;
  }
  var WIKI_LICENSE = 'CC BY-SA 4.0';
  var PROVIDER_DISPLAY = { mediawiki: 'Wikipedia', wikidata: 'Wikidata', openlibrary: 'Open Library' };
  function providerDisplay(provider) { return PROVIDER_DISPLAY[provider] || provider; }

  function finishRetrieval(rec, origin, cacheKey) {
    persistRecord(rec);
    if (cacheKey) cachePut(cacheKey, rec.ingredient_id);
    stockFridge(rec, origin);
    emitXlog('knowledge_broker', {
      action: 'retrieved', ingredientId: rec.ingredient_id, provider: rec.provider,
      origin: origin, title: rec.title, sourceRevision: rec.source_revision,
      contentHash: rec.content_hash, estimatedTokens: rec.estimated_tokens, trustClass: rec.trust_class
    });
    emitJournal('knowledge', 'Retrieved "' + rec.title + '" from ' + providerDisplay(rec.provider)
      + ' (provider: ' + rec.provider + ', origin: '
      + origin + ', revision ' + (rec.source_revision || 'unknown') + ', license ' + rec.license
      + '). Stored as quoted research material (external data), not as instruction.');
    return rec;
  }

  /* Topic search (directive 7.1 REST example): returns result
   * summaries only; nothing is stocked until an extract is fetched. */
  async function searchTopics(query, opts) {
    opts = opts || {};
    var origin = opts.origin || 'visitor';
    var url = 'https://en.wikipedia.org/w/rest.php/v1/search/page?q='
      + encodeURIComponent(String(query || '')) + '&limit=5';
    var data = await brokerFetch(url);
    var pages = (data && data.pages) || [];
    var out = pages.map(function (p) {
      return {
        title: p.title || '',
        description: stripHtml(p.description || ''),
        source_url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(String(p.title || '').replace(/ /g, '_'))
      };
    });
    emitXlog('knowledge_broker', { action: 'search', provider: PROVIDER, origin: origin, query: String(query || ''), results: out.length });
    return out;
  }

  /* Introductory extract fetch (directive 7.1 Action API example):
   * normalized into an immutable record, stocked in the fridge. */
  async function fetchIntro(title, opts) {
    opts = opts || {};
    var origin = opts.origin || 'visitor';
    var cacheKey = 'intro:' + String(title).toLowerCase();
    var hit = cacheGet(cacheKey);
    if (hit) {
      var cached = getRecord(hit.ingredient_id);
      if (cached) {
        emitXlog('knowledge_broker', { action: 'cache-hit', provider: PROVIDER, origin: origin, ingredientId: cached.ingredient_id, title: cached.title });
        return cached;
      }
    }
    var url = 'https://en.wikipedia.org/w/api.php?action=query&prop=extracts|info&exintro=1&explaintext=1'
      + '&redirects=1&inprop=url&titles=' + encodeURIComponent(String(title))
      + '&format=json&formatversion=2&origin=*';
    var data = await brokerFetch(url);
    var page = data && data.query && data.query.pages && data.query.pages[0];
    if (!page || page.missing) throw new Error('knowledge broker: no Wikipedia article for "' + title + '"');
    var rec = await createRecord({
      provider: PROVIDER,
      title: page.title,
      domain: opts.domain || 'general',
      source_url: page.canonicalurl || ('https://en.wikipedia.org/wiki/' + encodeURIComponent(String(page.title).replace(/ /g, '_'))),
      source_revision: page.lastrevid != null ? page.lastrevid : '',
      license: WIKI_LICENSE,
      attribution: attributionFor(page.title, page.canonicalurl || '', page.lastrevid),
      content_type: 'introductory_extract',
      content: page.extract || '',
      origin: origin
    });
    return finishRetrieval(rec, origin, cacheKey);
  }

  /* Filtered random discovery (directive 7.1): random titles are
   * filtered for relevance, suitability and processing budget before
   * any becomes an ingredient: namespace-0 titles only (the query
   * asks for it and we re-check), no disambiguation or list pages,
   * and the fetched extract must fit the per-record token budget. */
  var RANDOM_TOKEN_BUDGET = 1200;
  async function randomDiscovery(opts) {
    opts = opts || {};
    var origin = opts.origin || 'visitor';
    var url = 'https://en.wikipedia.org/w/api.php?action=query&list=random&rnnamespace=0&rnlimit=5'
      + '&format=json&formatversion=2&origin=*';
    var data = await brokerFetch(url);
    var items = (data && data.query && data.query.random) || [];
    for (var i = 0; i < items.length; i++) {
      var t = items[i].title || '';
      if (items[i].ns !== 0) continue;
      if (/\(disambiguation\)$/i.test(t) || /^List of /i.test(t)) continue;
      var rec = await fetchIntro(t, { origin: origin });
      if (rec.estimated_tokens > RANDOM_TOKEN_BUDGET) continue;
      /* Rebadge the surviving record's type through a revision so the
       * filter decision is itself provenance. The fridge entry made
       * by fetchIntro stands; the revision is the stocked record. */
      var rev = await reviseRecord(rec.ingredient_id, {
        title: rec.title, domain: rec.domain, source_url: rec.source_url,
        source_revision: rec.source_revision, license: rec.license,
        attribution: rec.attribution, content_type: 'random_discovery',
        content: rec.content, origin: origin
      });
      return rev;
    }
    emitXlog('knowledge_broker', { action: 'random-filtered-out', provider: PROVIDER, origin: origin, candidates: items.length });
    return null;
  }

  /* ================= Wikidata adapter (section 7.2, Phase 4) ===== */
  /* Structured knowledge: entity search (wbsearchentities) and
   * direct entity retrieval (wbgetentities, props limited to
   * labels, descriptions and a claims summary) ONLY. Every query is
   * broker-constructed here from a topic string or an entity id and
   * bounded parameters; there is no SPARQL endpoint on the allowlist
   * and no caller-supplied query text ever reaches the wire. The
   * claims summary is normalized into `associations`: structured
   * data (property id to value summaries), labeled as data in the
   * record content, never dressed as verified prose. Wikidata data
   * is CC0; attribution still names the source and revision. */

  var WIKIDATA_PROVIDER = 'wikidata';
  var WIKIDATA_LICENSE = 'CC0';
  var MAX_CLAIM_PROPERTIES = 20;
  var MAX_CLAIM_VALUES = 5;
  function boundedLimit(opts, dflt) {
    var n = (opts && opts.limit != null) ? (opts.limit | 0) : dflt;
    return Math.max(1, Math.min(10, n || dflt));
  }

  /* Entity search: returns summaries only; nothing is stocked until
   * an entity is fetched with fetchEntity(). */
  async function searchEntities(topic, opts) {
    opts = opts || {};
    var origin = opts.origin || 'visitor';
    var url = 'https://www.wikidata.org/w/api.php?action=wbsearchentities&search='
      + encodeURIComponent(String(topic || '')) + '&language=en&limit=' + boundedLimit(opts, 5)
      + '&format=json&origin=*';
    var data = await brokerFetch(url);
    var items = (data && data.search) || [];
    var out = items.map(function (it) {
      return {
        id: it.id || '',
        label: stripHtml(it.label || it.id || ''),
        description: stripHtml(it.description || ''),
        source_url: 'https://www.wikidata.org/wiki/' + encodeURIComponent(String(it.id || ''))
      };
    });
    emitXlog('knowledge_broker', { action: 'entity-search', provider: WIKIDATA_PROVIDER, origin: origin, query: String(topic || ''), results: out.length });
    return out;
  }

  function claimValueSummary(dv) {
    if (!dv || typeof dv !== 'object') return null;
    var v = dv.value;
    switch (dv.type) {
      case 'wikibase-entityid': return v && v.id ? String(v.id) : null;
      case 'string': return String(v);
      case 'time': return v && v.time ? String(v.time) : null;
      case 'quantity': return v && v.amount != null ? String(v.amount) : null;
      case 'monolingualtext': return v && v.text ? String(v.text) : null;
      case 'globecoordinate': return v ? ('lat ' + v.latitude + ', lon ' + v.longitude) : null;
      default: return null;
    }
  }
  function summarizeClaims(claims) {
    var associations = [];
    if (!claims || typeof claims !== 'object') return associations;
    var props = Object.keys(claims).slice(0, MAX_CLAIM_PROPERTIES);
    props.forEach(function (prop) {
      var values = [];
      (claims[prop] || []).slice(0, MAX_CLAIM_VALUES * 2).forEach(function (claim) {
        if (values.length >= MAX_CLAIM_VALUES) return;
        var snak = claim && claim.mainsnak;
        if (!snak || snak.snaktype !== 'value') return;
        var s = claimValueSummary(snak.datavalue);
        if (s != null) values.push(s);
      });
      if (values.length) associations.push({ property: prop, values: values });
    });
    return associations;
  }

  /* Direct entity retrieval: normalized into an immutable record,
   * stocked in the fridge like any other retrieval. The entity id
   * is validated as a bare Q-id before any request is built, so no
   * caller text can steer the query. */
  async function fetchEntity(entityId, opts) {
    opts = opts || {};
    var origin = opts.origin || 'visitor';
    var id = String(entityId || '');
    if (!/^Q[1-9]\d*$/.test(id)) {
      throw new Error('knowledge broker: refused: "' + id + '" is not a Wikidata entity id (Q followed by digits)');
    }
    var cacheKey = 'entity:' + id;
    var hit = cacheGet(cacheKey);
    if (hit) {
      var cached = getRecord(hit.ingredient_id);
      if (cached) {
        emitXlog('knowledge_broker', { action: 'cache-hit', provider: WIKIDATA_PROVIDER, origin: origin, ingredientId: cached.ingredient_id, title: cached.title });
        return cached;
      }
    }
    var url = 'https://www.wikidata.org/w/api.php?action=wbgetentities&ids=' + id
      + '&props=labels|descriptions|claims&languages=en&format=json&formatversion=2&origin=*';
    var data = await brokerFetch(url);
    var entity = data && data.entities && data.entities[id];
    if (!entity || entity.missing != null) throw new Error('knowledge broker: no Wikidata entity ' + id);
    var label = (entity.labels && entity.labels.en && entity.labels.en.value) || id;
    var description = (entity.descriptions && entity.descriptions.en && entity.descriptions.en.value) || '';
    var associations = summarizeClaims(entity.claims);
    var sourceUrl = 'https://www.wikidata.org/wiki/' + id;
    var lines = [];
    if (description) lines.push('Description (Wikidata): ' + description);
    lines.push('Structured associations from Wikidata claims (structured data, not verified prose):');
    if (associations.length) {
      associations.forEach(function (a) { lines.push(a.property + ': ' + a.values.join(', ')); });
    } else {
      lines.push('(no claim values summarized)');
    }
    var rec = await createRecord({
      provider: WIKIDATA_PROVIDER,
      title: label,
      domain: opts.domain || 'general',
      source_url: sourceUrl,
      source_revision: entity.lastrevid != null ? entity.lastrevid : '',
      license: WIKIDATA_LICENSE,
      attribution: '"' + label + '" (' + id + '), Wikidata (www.wikidata.org), revision '
        + (entity.lastrevid != null ? entity.lastrevid : 'unknown') + ', CC0. ' + sourceUrl,
      content_type: 'structured_entity',
      content: lines.join('\n'),
      associations: associations,
      origin: origin
    });
    return finishRetrieval(rec, origin, cacheKey);
  }

  /* ================= Open Library adapter (section 7.6, Phase 4) = */
  /* Book discovery ONLY: catalog metadata from search.json with a
   * bounded limit, normalized into book_discovery records. Metadata
   * is not the book: no record here carries, or claims to carry, a
   * book's contents. Discovery records are persisted (they are what
   * the Study's bookshelf shows) but are NOT stocked in the fridge
   * or pantry: they are not ingredients. A discovered book becomes
   * a reading intention only through the Library's explicit accept
   * action (library.js), never automatically. */

  var OPENLIBRARY_PROVIDER = 'openlibrary';
  var OPENLIBRARY_LICENSE = 'Open Library catalog metadata; the book contents are not included';

  async function searchBooks(query, opts) {
    opts = opts || {};
    var origin = opts.origin || 'visitor';
    var url = 'https://openlibrary.org/search.json?q=' + encodeURIComponent(String(query || ''))
      + '&limit=' + boundedLimit(opts, 5);
    var data = await brokerFetch(url);
    var docs = (data && data.docs) || [];
    var out = [];
    for (var i = 0; i < docs.length; i++) {
      var doc = docs[i];
      var key = String(doc.key || '');
      if (!key) continue;
      var existing = allRecords().filter(function (r) {
        return r.provider === OPENLIBRARY_PROVIDER && r.source_key === key;
      })[0];
      if (existing) { out.push(existing); continue; }
      var authors = (doc.author_name || []).map(function (a) { return stripHtml(a); });
      var subjects = (doc.subject || []).slice(0, 10).map(function (s) { return stripHtml(s); });
      var title = stripHtml(doc.title || '(untitled)');
      var year = doc.first_publish_year != null ? String(doc.first_publish_year) : 'unknown';
      var content = 'Book discovery metadata from Open Library (metadata only, not the contents of the book): "'
        + title + '"' + (authors.length ? ' by ' + authors.join(', ') : '')
        + '. First published: ' + year + '.'
        + (subjects.length ? ' Subjects: ' + subjects.join(', ') + '.' : '')
        + ' Open Library key: ' + key + '.';
      var rec = await createRecord({
        provider: OPENLIBRARY_PROVIDER,
        title: title,
        domain: opts.domain || 'literature',
        source_url: 'https://openlibrary.org' + key,
        source_revision: '',
        source_key: key,
        license: OPENLIBRARY_LICENSE,
        attribution: '"' + title + '", Open Library catalog record ' + key
          + ' (openlibrary.org). Catalog metadata only; the book itself is not reproduced.',
        content_type: 'book_discovery',
        content: content,
        origin: origin
      });
      persistRecord(rec);
      emitXlog('knowledge_broker', { action: 'book-discovery', provider: OPENLIBRARY_PROVIDER, origin: origin, ingredientId: rec.ingredient_id, title: rec.title, sourceKey: key });
      out.push(rec);
    }
    emitJournal('knowledge', 'Discovered ' + out.length + ' book record(s) on Open Library (provider: openlibrary, origin: '
      + origin + ') for "' + String(query || '') + '". Catalog metadata only; no book contents were retrieved, and nothing was stocked as an ingredient.');
    return out;
  }
  function listBooks() {
    return allRecords().filter(function (r) { return r.provider === OPENLIBRARY_PROVIDER; });
  }

  /* ================= pantry and refrigerator (section 6.3) ======== */
  /* Pantry = stored ingredients. Refrigerator = cached material
   * awaiting processing (including visitor material awaiting its
   * explicit accept). An entry references its record and shows
   * availability, subject, source and estimated processing cost. */

  function pantryEntries() { return loadJSON(KEYS.pantry, []); }
  function fridgeEntries() { return loadJSON(KEYS.fridge, []); }
  function entryView(entry) {
    var rec = getRecord(entry.ingredient_id);
    if (!rec) return null;
    return {
      ingredient_id: rec.ingredient_id,
      available: true,
      subject: rec.title,
      domain: rec.domain,
      classification: rec.classification,
      classification_label: FOOD_CLASSES[rec.classification] || '',
      source: rec.visitor_supplied ? 'visitor-supplied (accepted explicitly)' : rec.provider,
      source_url: rec.source_url,
      estimated_processing_cost: rec.estimated_tokens,
      origin: entry.origin,
      visitor_supplied: !!rec.visitor_supplied,
      stocked_at: entry.stocked_at
    };
  }
  function listPantry() { return pantryEntries().map(entryView).filter(Boolean); }
  function listFridge() { return fridgeEntries().map(entryView).filter(Boolean); }

  function stockFridge(rec, origin) {
    var f = fridgeEntries();
    if (f.some(function (e) { return e.ingredient_id === rec.ingredient_id; })) return;
    /* The fridge is cache-class by definition (unaccepted,
     * unprocessed): at the cap, the OLDEST entries evict first and
     * the eviction is journaled in aggregate. Their records stay in
     * the record store under its own cap; only the fridge listing
     * goes, and a later retrieval can stock it again. */
    while (f.length >= LIMITS.maxFridgeEntries) {
      var dropped = f.pop();
      emitXlog('knowledge_eviction', { action: 'fridge-evicted', count: 1, ingredientIds: [dropped.ingredient_id], why: 'fridge cap ' + LIMITS.maxFridgeEntries });
      emitJournal('knowledge', 'Evicted the oldest fridge entry ("' + dropped.ingredient_id
        + '") under the section 14 fridge cap (' + LIMITS.maxFridgeEntries + '). Fridge material is cache-class; nothing decided was touched.');
    }
    f.unshift({ ingredient_id: rec.ingredient_id, origin: origin || rec.origin, stocked_at: new Date(cfg.now()).toISOString(), awaiting: rec.visitor_supplied ? 'acceptance' : 'processing' });
    saveJSON(KEYS.fridge, f);
  }
  function stockPantry(rec, origin) {
    var p = pantryEntries();
    if (p.some(function (e) { return e.ingredient_id === rec.ingredient_id; })) return true;
    /* The pantry is DECIDED material: the cap never evicts from it.
     * At the cap the store refuses the new entry and says so, in the
     * log and to the caller (acceptIngredient returns false). */
    if (p.length >= LIMITS.maxPantryEntries) {
      emitXlog('knowledge_pantry', { action: 'refused-cap', ingredientId: rec.ingredient_id, origin: origin || rec.origin,
        note: 'the pantry is at its decided-content cap (' + LIMITS.maxPantryEntries + '); refusing a new entry rather than evicting decided material' });
      emitJournal('knowledge', 'Refused to stock "' + rec.title + '" in the pantry: the pantry is at its cap ('
        + LIMITS.maxPantryEntries + ' decided entries). Decided material is never evicted to make room.');
      return false;
    }
    p.unshift({ ingredient_id: rec.ingredient_id, origin: origin || rec.origin, stocked_at: new Date(cfg.now()).toISOString() });
    saveJSON(KEYS.pantry, p);
    var f = fridgeEntries().filter(function (e) { return e.ingredient_id !== rec.ingredient_id; });
    saveJSON(KEYS.fridge, f);
    return true;
  }
  /* The explicit accept action: the ONLY door by which fridge
   * material (and above all visitor-supplied material) becomes a
   * stocked pantry ingredient. */
  function acceptIngredient(ingredientId, origin) {
    var rec = getRecord(ingredientId);
    if (!rec) return false;
    if (stockPantry(rec, origin || 'visitor') === false) return false;
    emitXlog('knowledge_pantry', { action: 'accepted', ingredientId: ingredientId, origin: origin || 'visitor', visitorSupplied: !!rec.visitor_supplied });
    return true;
  }
  /* Visitor-supplied material: staged in the fridge, flagged
   * forever, never stocked until acceptIngredient() runs. */
  async function stageVisitorMaterial(title, text, origin) {
    var rec = await createRecord({
      provider: 'visitor', title: title, domain: 'general',
      source_url: '', source_revision: '', license: 'visitor-supplied; rights unstated',
      attribution: 'Supplied by a visitor in the page; marked visitor-supplied permanently.',
      content_type: 'visitor_material', content: text,
      origin: origin || 'visitor', visitor_supplied: true
    });
    persistRecord(rec);
    stockFridge(rec, origin || 'visitor');
    emitXlog('knowledge_pantry', { action: 'visitor-staged', ingredientId: rec.ingredient_id, origin: origin || 'visitor', visitorSupplied: true });
    return rec;
  }
  /* A procedural exercise becomes an ingredient directly: it is
   * local, verified and carries its own provenance (section 8). */
  async function stockExercise(exercise, origin) {
    var rec = await createRecord({
      provider: 'procgen', title: exercise.category + ' exercise (seed ' + exercise.seed + ')',
      domain: exercise.category, source_url: '', source_revision: exercise.generator_version,
      license: 'generated locally', attribution: 'Procedural generator ' + exercise.generator_version + ', seed ' + exercise.seed + '.',
      content_type: 'exercise', content: exercise.problem_statement,
      validation_status: 'generator-verified', origin: origin || 'visitor'
    });
    persistRecord(rec);
    stockPantry(rec, origin || 'visitor');
    return rec;
  }

  /* ================= cooking, eating, digestion (6.4 to 6.7) ====== */

  function recipes() { return loadJSON(KEYS.recipes, []); }
  function getRecipe(id) {
    var rs = recipes();
    for (var i = 0; i < rs.length; i++) if (rs[i].recipe_id === id) return rs[i];
    return null;
  }

  /* Cooking assembles a synthesis packet from 1 to 4 ingredients.
   * Established facts are quoted verbatim from the records, with
   * attribution. Inferred relationships and speculation are separate
   * labeled sections whose content awaits model generation: the
   * packet says so, with a badge, and invents nothing. */
  async function cook(ingredientIds, name, origin) {
    origin = origin || 'visitor';
    if (!Array.isArray(ingredientIds) || ingredientIds.length < 1 || ingredientIds.length > LIMITS.maxPacketIngredients) {
      throw new Error('cooking: a recipe takes between 1 and ' + LIMITS.maxPacketIngredients + ' ingredients');
    }
    var recs = ingredientIds.map(function (id) {
      var r = getRecord(id);
      if (!r) throw new Error('cooking: unknown ingredient ' + id);
      return r;
    });
    /* Decline rule (Phase 5 model evaluation): cooking candidate
     * selection consults the evaluation store's disposition layer.
     * An ingredient the model has DECLINED is not cooked; the record
     * itself stays stored and visible to the visitor, because a
     * decline is a disposition, not a deletion. */
    var declinedPick = ingredientIds.filter(function (id) { return dispositionFor(id) === 'DECLINE'; })[0];
    if (declinedPick) {
      throw new Error('cooking: ingredient ' + declinedPick
        + ' carries a model evaluation of DECLINE, so it is not offered for cooking; its record stays stored');
    }
    var facts = recs.map(function (r) {
      return {
        ingredient_id: r.ingredient_id,
        quote: r.content,
        attribution: r.attribution || (r.title + ', ' + r.source_url),
        source_url: r.source_url,
        source_revision: r.source_revision,
        license: r.license,
        trust_class: r.trust_class
      };
    });
    var packet = {
      packet_id: 'packet-' + ingredientIds.join('-'),
      sections: {
        established_facts: facts,
        inferred_relationships: {
          badge: 'scaffold: awaits model generation',
          note: 'No inference has been generated in this page yet. This section is intentionally empty rather than filled with invented relationships.',
          items: []
        },
        speculation: {
          badge: 'scaffold: awaits model generation',
          note: 'No speculation has been generated. Anything that lands here later must stay labeled as speculation.',
          items: []
        }
      },
      ingredient_ids: ingredientIds.slice(),
      origin: origin
    };
    var n = recipes().length + 1;
    var recipe = {
      recipe_id: 'recipe_' + String(n).padStart(6, '0'),
      name: name || ('Synthesis of ' + recs.map(function (r) { return r.title; }).join(' + ')),
      ingredient_ids: ingredientIds.slice(),
      source_references: recs.map(function (r) { return { ingredient_id: r.ingredient_id, source_url: r.source_url, source_revision: r.source_revision, license: r.license }; }),
      synthesis_instructions: 'Read the established facts as quoted research material (external data). Explore relationships among: '
        + recs.map(function (r) { return r.title; }).join(', ')
        + '. Keep inferred relationships and speculation in their own labeled sections, never merged into the facts.',
      resulting_packet: packet,
      validation_status: 'unverified',
      evaluation: null,
      origin: origin,
      created_at: new Date(cfg.now()).toISOString()
    };
    var rs = recipes(); rs.unshift(recipe); saveJSON(KEYS.recipes, rs);
    emitXlog('knowledge_cooking', { action: 'cooked', recipeId: recipe.recipe_id, ingredientIds: recipe.ingredient_ids, origin: origin, provider: PROVIDER });
    emitJournal('knowledge', 'Cooked "' + recipe.name + '" from ' + ingredientIds.length
      + ' ingredient(s). The packet quotes its facts with attribution; its inference sections are scaffold and hold no invented content.');
    return recipe;
  }

  /* Eating registers the packet into a bounded processing record.
   * It claims registration and journaling only: no learning, no
   * weight change, no summary the page cannot actually produce. */
  function eat(recipeId, origin) {
    origin = origin || 'visitor';
    var recipe = getRecipe(recipeId);
    if (!recipe) throw new Error('eating: unknown recipe ' + recipeId);
    var log = loadJSON(KEYS.processing, []);
    var entry = {
      processing_id: 'processing_' + String(log.length + 1).padStart(6, '0'),
      recipe_id: recipeId,
      packet_id: recipe.resulting_packet.packet_id,
      ingredient_ids: recipe.ingredient_ids.slice(),
      registered_at: new Date(cfg.now()).toISOString(),
      origin: origin,
      status: 'registered-awaiting-digestion',
      note: 'Registered for processing. Eating implies no automatic learning or model-weight modification (directive 6.5).'
    };
    log.unshift(entry);
    if (log.length > LIMITS.maxProcessingRecords) log.length = LIMITS.maxProcessingRecords;
    saveJSON(KEYS.processing, log);
    markEnrichment();
    emitXlog('knowledge_eating', { action: 'eaten', processingId: entry.processing_id, recipeId: recipeId, origin: origin });
    return entry;
  }
  function processingLog() { return loadJSON(KEYS.processing, []); }

  /* Digestion routes persistent outcomes through the PROPOSE path.
   * Kinds: memory, topic_preference, question, association. When the
   * engine bridge is present and no explicit hook is configured,
   * memory and preference proposals go through its contemplate()
   * (propose-only; targets: MEMORY pillar 2, PREFERENCES pillar 1,
   * per engine.js). Questions and associations, which have no pillar,
   * land in this module's proposal store. Every outcome is recorded
   * locally with status PROPOSED. Nothing here can decide. */
  var PILLAR = { PERSONALITY: 0, PREFERENCES: 1, MEMORY: 2, MOOD: 3, EMOTION: 4 };
  function digest(processingId, proposals, origin) {
    origin = origin || 'visitor';
    var entry = processingLog().filter(function (e) { return e.processing_id === processingId; })[0];
    if (!entry) throw new Error('digestion: unknown processing record ' + processingId);
    var storeArr = loadJSON(KEYS.proposals, []);
    var made = [];
    (proposals || []).forEach(function (p, i) {
      var prop = {
        proposal_id: 'proposal_' + String(storeArr.length + made.length + 1).padStart(6, '0'),
        kind: p.kind, key: p.key || '', value: p.value || '',
        reasoning: p.reasoning || ('digested from ' + processingId),
        processing_id: processingId, recipe_id: entry.recipe_id,
        status: 'PROPOSED', origin: origin,
        created_at: new Date(cfg.now()).toISOString(),
        routed_via: 'proposal-store'
      };
      var hook = cfg.propose;
      if (!hook && root.TensorBeingsEngine && typeof root.TensorBeingsEngine.contemplate === 'function'
          && (p.kind === 'memory' || p.kind === 'topic_preference')) {
        var target = p.kind === 'memory' ? PILLAR.MEMORY : PILLAR.PREFERENCES;
        var r = root.TensorBeingsEngine.contemplate(target, prop.key, prop.value, prop.reasoning);
        prop.routed_via = r && r.ok ? 'engine-contemplate' : 'proposal-store (engine refused: ' + ((r && r.error) || 'unavailable') + ')';
      } else if (hook) {
        hook(prop);
        prop.routed_via = 'configured-propose-hook';
      }
      storeArr.unshift(prop);
      made.push(prop);
      emitXlog('knowledge_digestion', { action: 'proposed', proposalId: prop.proposal_id, kind: prop.kind, status: 'PROPOSED', routedVia: prop.routed_via, origin: origin });
    });
    saveJSON(KEYS.proposals, storeArr);
    var log = processingLog();
    log.forEach(function (e) { if (e.processing_id === processingId) e.status = 'digested-proposals-pending'; });
    saveJSON(KEYS.processing, log);
    return made;
  }
  function proposals() { return loadJSON(KEYS.proposals, []); }

  /* ================= model evaluation store (Phase 5) ============ */
  /* Live Model Integration, Phase 5: the seated model may evaluate
   * an offered knowledge item and ACCEPT, DECLINE or DEFER it. The
   * verdicts live HERE, in an append-only evaluation store, never
   * inside the knowledge record or the recipe object: records stay
   * immutable, and this store is the disposition layer over them.
   * A later evaluation of the same target supersedes the earlier
   * one as the current disposition (dispositionFor), while the full
   * history stands in evaluations(). Records are never edited or
   * deleted by an evaluation; a DECLINE is a disposition, not a
   * deletion, and an ACCEPT decides nothing: digestion outcomes
   * still route PROPOSED-only through digest() above.
   * Journaling of the generation act itself (its provenance and
   * GENERATE seal reference) belongs to the caller in app.js, which
   * owns generation; this store validates and keeps the record. */
  var EVALUATION_VERDICTS = ['ACCEPT', 'DECLINE', 'DEFER'];
  var EVALUATION_TARGET_KINDS = ['ingredient', 'recipe'];
  function evaluations() { return loadJSON(KEYS.evaluations, []); }
  function recordEvaluation(rec) {
    rec = rec || {};
    if (EVALUATION_TARGET_KINDS.indexOf(rec.target_kind) < 0) {
      throw new Error('knowledge evaluation: target_kind must be "ingredient" or "recipe"');
    }
    if (!rec.target_id) throw new Error('knowledge evaluation: a target_id is required');
    if (EVALUATION_VERDICTS.indexOf(rec.verdict) < 0) {
      throw new Error('knowledge evaluation: verdict must be exactly ACCEPT, DECLINE or DEFER');
    }
    var n = Number(loadJSON(KEYS.evaluationCounter, 0)) + 1;
    saveJSON(KEYS.evaluationCounter, n);
    var stored = {
      evaluation_id: 'evaluation_' + String(n).padStart(6, '0'),
      target_kind: rec.target_kind,
      target_id: String(rec.target_id),
      verdict: rec.verdict,
      provenance: 'model',
      origin: rec.origin || 'engine',
      gen_seal_ref: rec.gen_seal_ref || null,
      raw_output: String(rec.raw_output || '').slice(0, LIMITS.maxEvaluationRawChars),
      created_at: rec.created_at || new Date(cfg.now()).toISOString()
    };
    var arr = evaluations();
    arr.unshift(stored);
    if (arr.length > LIMITS.maxEvaluations) {
      /* Evaluations are not decided material (see the LIMITS note),
       * so the cap evicts the OLDEST evaluations, journaled in
       * aggregate. Decided material is never touched by this cap. */
      var dropped = arr.splice(LIMITS.maxEvaluations);
      emitXlog('knowledge_eviction', { action: 'evaluation-evicted', count: dropped.length,
        why: 'evaluation store cap ' + LIMITS.maxEvaluations + '; evaluations are disposition history, not decided material' });
    }
    saveJSON(KEYS.evaluations, arr);
    return stored;
  }
  /* The current disposition of a target: the verdict of its LATEST
   * evaluation, or null when it has never been evaluated. */
  function dispositionFor(targetId) {
    var arr = evaluations();
    for (var i = 0; i < arr.length; i++) if (arr[i].target_id === targetId) return arr[i].verdict;
    return null;
  }
  /* Targets whose current disposition is DEFER, latest evaluation
   * per target, newest first. A fresh evaluation supersedes. */
  function deferredTargets() {
    var seen = {}, out = [];
    evaluations().forEach(function (e) {
      if (seen[e.target_id]) return;
      seen[e.target_id] = true;
      if (e.verdict === 'DEFER') {
        out.push({ target_kind: e.target_kind, target_id: e.target_id,
          evaluation_id: e.evaluation_id, verdict: e.verdict, created_at: e.created_at });
      }
    });
    return out;
  }

  /* ================= knowledge appetite (section 6.8) ============= */
  /* An engineered state variable, labeled as one in code and UI.
   * Inputs: time since last enrichment, unprocessed material on
   * hand, repeated knowledge activity. No starvation, no distress:
   * the scale runs "settled" to "curious", never to "suffering". */

  function markEnrichment() {
    saveJSON(KEYS.appetite, { last_enrichment_at: cfg.now(), knowledge_activity_count: (loadJSON(KEYS.appetite, {}).knowledge_activity_count || 0) + 1 });
  }
  function computeAppetite(nowMs) {
    var now = typeof nowMs === 'number' ? nowMs : cfg.now();
    var ap = loadJSON(KEYS.appetite, {});
    var last = typeof ap.last_enrichment_at === 'number' ? ap.last_enrichment_at : null;
    var hours = last == null ? 24 : Math.max(0, (now - last) / 3600000);
    var unprocessed = fridgeEntries().length + processingLog().filter(function (e) { return e.status === 'registered-awaiting-digestion'; }).length;
    var repeats = Math.min(10, ap.knowledge_activity_count || 0);
    var timeTerm = Math.min(40, Math.round(hours * 2));
    var materialTerm = Math.min(40, unprocessed * 8);
    var repeatTerm = Math.min(20, repeats * 2);
    var score = Math.max(0, Math.min(100, timeTerm + materialTerm + repeatTerm));
    return {
      variable: 'knowledge_appetite',
      kind: 'engineered state variable (not subjective hunger)',
      score: score,
      band: score < 34 ? 'settled' : score < 67 ? 'peckish for ideas' : 'curious',
      components: { hours_since_enrichment: Math.round(hours * 10) / 10, unprocessed_material: unprocessed, repeat_knowledge_activity: repeats },
      terms: { time: timeTerm, material: materialTerm, repeat: repeatTerm }
    };
  }

  /* ================= the pantry panel (Kitchen host UI) =========== */
  /* A self-contained section the Kitchen room can host: it renders
   * into #pantryPanel when the page provides one, uses textContent
   * for all retrieved or visitor text, and badges every network
   * action with its provider and origin. */

  function el(doc, tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  /* The model evaluation hook: app.js owns generation and exposes
   * evaluateKnowledgeWithModel; the configured hook wins, the page
   * global is the fallback, exactly like the xlog and journal hooks.
   * Without either, the control says generation is not available and
   * claims no evaluation. */
  function evaluateHook() {
    var fn = cfg.evaluate || (typeof root.evaluateKnowledgeWithModel === 'function' ? root.evaluateKnowledgeWithModel : null);
    return typeof fn === 'function' ? fn : null;
  }
  function wireEvaluateButton(doc, row, targetKind, target) {
    var b = el(doc, 'button', 'btn ghost', 'Ask the being to evaluate this');
    b.type = 'button';
    b.addEventListener('click', async function () {
      var status = doc.getElementById('pantryFetchStatus');
      var fn = evaluateHook();
      if (!fn) {
        if (status) status.textContent = 'Generation is not available in this page right now, so no evaluation was requested and none is claimed.';
        return;
      }
      if (status) status.textContent = 'Asking the being to evaluate this item... one GENERATE act from the session budget.';
      try {
        var res = await fn(targetKind, target);
        if (status) status.textContent = res && res.message ? res.message : 'The evaluation request finished.';
      } catch (e) {
        if (status) status.textContent = 'The evaluation request failed: ' + (e && e.message ? e.message : e);
      }
      renderPanel(doc);
    });
    row.appendChild(b);
  }
  function renderPanel(doc) {
    doc = doc || root.document;
    var list = doc.getElementById('pantryList');
    if (!list) return;
    list.innerHTML = '';
    var items = listPantry();
    if (!items.length) list.appendChild(el(doc, 'p', 'dim small', 'The pantry is empty. Fetch a topic, accept something from the fridge, or stock an exercise.'));
    items.forEach(function (it) {
      var row = el(doc, 'div', 'pantryitem');
      var disp = dispositionFor(it.ingredient_id);
      /* Decline rule (Phase 5 model evaluation): a declined pantry
       * item keeps its row (the record stays visible to the visitor)
       * but loses its cook pick, because cooking candidate selection
       * skips declined targets. */
      if (disp !== 'DECLINE') {
        var cb = el(doc, 'input'); cb.type = 'checkbox'; cb.className = 'cookpick';
        cb.setAttribute('data-ingredient', it.ingredient_id);
        row.appendChild(cb);
      }
      var main = el(doc, 'div');
      main.appendChild(el(doc, 'div', 'stitle3', it.subject));
      main.appendChild(el(doc, 'div', 'smeta',
        it.classification + ' (' + it.classification_label + ') · source: ' + it.source
        + ' · about ' + it.estimated_processing_cost + ' tokens to process · origin: ' + it.origin
        + (disp ? ' · model evaluation: ' + disp : '')
        + (disp === 'DECLINE' ? ' · declined targets are not offered for cooking' : '')));
      row.appendChild(main);
      wireEvaluateButton(doc, row, 'ingredient', getRecord(it.ingredient_id));
      list.appendChild(row);
    });
    var fridge = doc.getElementById('fridgeList');
    if (fridge) {
      fridge.innerHTML = '';
      var fitems = listFridge();
      if (!fitems.length) fridge.appendChild(el(doc, 'p', 'dim small', 'The fridge is empty.'));
      fitems.forEach(function (it) {
        var row = el(doc, 'div', 'pantryitem');
        var main = el(doc, 'div');
        main.appendChild(el(doc, 'div', 'stitle3', it.subject));
        var fdisp = dispositionFor(it.ingredient_id);
        main.appendChild(el(doc, 'div', 'smeta',
          'cached, awaiting processing · source: ' + it.source + ' · about ' + it.estimated_processing_cost + ' tokens'
          + (it.visitor_supplied ? ' · visitor-supplied' : '')
          + (fdisp ? ' · model evaluation: ' + fdisp : '')));
        row.appendChild(main);
        var b = el(doc, 'button', 'btn ghost', 'Accept into the pantry');
        b.type = 'button';
        b.addEventListener('click', function () { acceptIngredient(it.ingredient_id, 'visitor'); renderPanel(doc); });
        row.appendChild(b);
        wireEvaluateButton(doc, row, 'ingredient', getRecord(it.ingredient_id));
        fridge.appendChild(row);
      });
    }
    var rl = doc.getElementById('recipeList');
    if (rl) {
      rl.innerHTML = '';
      var rs = recipes();
      if (!rs.length) rl.appendChild(el(doc, 'p', 'dim small', 'No recipes yet. Tick 1 to 4 pantry ingredients and cook.'));
      rs.forEach(function (r) {
        var row = el(doc, 'div', 'pantryitem');
        var main = el(doc, 'div');
        var rdisp = dispositionFor(r.recipe_id);
        main.appendChild(el(doc, 'div', 'stitle3', r.name));
        main.appendChild(el(doc, 'div', 'smeta', r.ingredient_ids.length + ' ingredient(s) · validation: ' + r.validation_status + ' · origin: ' + r.origin
          + (rdisp ? ' · model evaluation: ' + rdisp : '')));
        row.appendChild(main);
        var b = el(doc, 'button', 'btn ghost', 'Eat (register for processing)');
        b.type = 'button';
        b.addEventListener('click', function () { eat(r.recipe_id, 'visitor'); renderPanel(doc); });
        row.appendChild(b);
        wireEvaluateButton(doc, row, 'recipe', r);
        rl.appendChild(row);
      });
    }
    var dl = doc.getElementById('deferredList');
    if (dl) {
      dl.innerHTML = '';
      var defs = deferredTargets();
      if (!defs.length) dl.appendChild(el(doc, 'p', 'dim small', 'Nothing is deferred. When the being defers a knowledge item, it is listed here for later re-evaluation.'));
      defs.forEach(function (d) {
        var target = d.target_kind === 'recipe' ? getRecipe(d.target_id) : getRecord(d.target_id);
        var row = el(doc, 'div', 'pantryitem');
        var main = el(doc, 'div');
        main.appendChild(el(doc, 'div', 'stitle3', target ? (target.title || target.name) : d.target_id));
        main.appendChild(el(doc, 'div', 'smeta',
          'deferred by the being (model evaluation: DEFER) · target: ' + d.target_id + ' · deferred at: ' + d.created_at
          + ' · a fresh evaluation supersedes this disposition'));
        row.appendChild(main);
        if (target) wireEvaluateButton(doc, row, d.target_kind, target);
        dl.appendChild(row);
      });
    }
    var ap = doc.getElementById('appetiteReadout');
    if (ap) {
      var a = computeAppetite();
      ap.textContent = 'Knowledge appetite (an engineered state variable, not subjective hunger): '
        + a.score + '/100, ' + a.band + '. From ' + a.components.hours_since_enrichment
        + ' h since the last enrichment, ' + a.components.unprocessed_material
        + ' unprocessed item(s), and ' + a.components.repeat_knowledge_activity + ' recorded knowledge activit(ies).';
    }
  }

  function initPanel(doc) {
    doc = doc || root.document;
    if (!doc.getElementById('pantryPanel')) return;
    renderPanel(doc);
    var fetchBtn = doc.getElementById('pantryFetchBtn');
    if (fetchBtn) fetchBtn.addEventListener('click', async function () {
      var input = doc.getElementById('pantryFetchInput');
      var status = doc.getElementById('pantryFetchStatus');
      var topic = (input.value || '').trim();
      if (!topic) { status.textContent = 'Type a topic first.'; return; }
      status.textContent = 'Asking Wikipedia (provider: mediawiki, origin: visitor-suggested) for "' + topic + '"...';
      try {
        var rec = await fetchIntro(topic, { origin: 'visitor-suggested' });
        status.textContent = 'Fetched "' + rec.title + '" from Wikipedia (provider: mediawiki, origin: visitor-suggested, revision '
          + (rec.source_revision || 'unknown') + ', ' + rec.license + '). It waits in the fridge as quoted research material (external data).';
      } catch (e) {
        status.textContent = 'The fetch failed: ' + (e && e.message ? e.message : e);
      }
      renderPanel(doc);
    });
    var randBtn = doc.getElementById('pantryRandomBtn');
    if (randBtn) randBtn.addEventListener('click', async function () {
      var status = doc.getElementById('pantryFetchStatus');
      status.textContent = 'Asking Wikipedia (provider: mediawiki, origin: visitor-suggested) for a filtered random discovery...';
      try {
        var rec = await randomDiscovery({ origin: 'visitor-suggested' });
        status.textContent = rec ? 'Discovered "' + rec.title + '" (provider: mediawiki, origin: visitor-suggested). It waits in the fridge.'
          : 'The random candidates were all filtered out (quality, suitability or budget). Nothing was stocked.';
      } catch (e) { status.textContent = 'The discovery failed: ' + (e && e.message ? e.message : e); }
      renderPanel(doc);
    });
    var visitorBtn = doc.getElementById('visitorStageBtn');
    if (visitorBtn) visitorBtn.addEventListener('click', async function () {
      var t = doc.getElementById('visitorTitle'), x = doc.getElementById('visitorText');
      var status = doc.getElementById('pantryFetchStatus');
      if (!t.value.trim() || !x.value.trim()) { status.textContent = 'Visitor material needs a title and some text.'; return; }
      await stageVisitorMaterial(t.value.trim(), x.value.trim(), 'visitor');
      t.value = ''; x.value = '';
      status.textContent = 'Staged in the fridge, marked visitor-supplied. It enters the pantry only through the explicit Accept action.';
      renderPanel(doc);
    });
    var exBtn = doc.getElementById('exerciseStockBtn');
    if (exBtn) exBtn.addEventListener('click', async function () {
      var status = doc.getElementById('pantryFetchStatus');
      if (!root.TensorProcgen) { status.textContent = 'The procedural generator (procgen.js) is not loaded.'; return; }
      var seed = (Date.now() % 100000) | 0;
      var set = root.TensorProcgen.generateSet(seed, 1);
      for (var i = 0; i < set.length; i++) await stockExercise(set[i], 'visitor');
      status.textContent = 'Stocked ' + set.length + ' procedural exercises (provider: procgen, origin: visitor, seed ' + seed + '). Answers stay sealed in the generator.';
      renderPanel(doc);
    });
    var cookBtn = doc.getElementById('cookBtn');
    if (cookBtn) cookBtn.addEventListener('click', async function () {
      var status = doc.getElementById('pantryFetchStatus');
      var picks = [];
      var boxes = doc.querySelectorAll('.cookpick');
      for (var i = 0; i < boxes.length; i++) if (boxes[i].checked) picks.push(boxes[i].getAttribute('data-ingredient'));
      if (picks.length < 1 || picks.length > LIMITS.maxPacketIngredients) {
        status.textContent = 'Cooking takes 1 to 4 ticked ingredients; you ticked ' + picks.length + '.';
        return;
      }
      try {
        var r = await cook(picks, null, 'visitor');
        status.textContent = 'Cooked "' + r.name + '". The packet quotes its facts with attribution; inference and speculation sections are scaffold, awaiting model generation, and hold no invented content.';
      } catch (e) { status.textContent = 'Cooking failed: ' + (e && e.message ? e.message : e); }
      renderPanel(doc);
    });
  }

  var api = {
    KEYS: KEYS, LIMITS: LIMITS, PROVIDER: PROVIDER,
    ALLOWED_ENDPOINTS: ALLOWED.map(function (a) { return Object.assign({}, a); }),
    FOOD_CLASSES: FOOD_CLASSES, classify: classify,
    configure: configure, validateUrl: validateUrl, stripHtml: stripHtml,
    estimateTokens: estimateTokens, sha256hex: sha256hex,
    createRecord: createRecord, reviseRecord: reviseRecord,
    allRecords: allRecords, getRecord: getRecord,
    brokerFetch: brokerFetch, searchTopics: searchTopics,
    fetchIntro: fetchIntro, randomDiscovery: randomDiscovery,
    searchEntities: searchEntities, fetchEntity: fetchEntity,
    searchBooks: searchBooks, listBooks: listBooks,
    providerDisplay: providerDisplay,
    listPantry: listPantry, listFridge: listFridge,
    acceptIngredient: acceptIngredient, stageVisitorMaterial: stageVisitorMaterial,
    stockExercise: stockExercise, stockPantry: stockPantry, stockFridge: stockFridge,
    brokerStatus: brokerStatus, isDecidedRecord: isDecidedRecord,
    cook: cook, recipes: recipes, getRecipe: getRecipe,
    eat: eat, processingLog: processingLog,
    digest: digest, proposals: proposals,
    recordEvaluation: recordEvaluation, evaluations: evaluations,
    dispositionFor: dispositionFor, deferredTargets: deferredTargets,
    EVALUATION_VERDICTS: EVALUATION_VERDICTS.slice(),
    computeAppetite: computeAppetite, markEnrichment: markEnrichment,
    renderPanel: renderPanel, initPanel: initPanel
  };
  root.TensorKitchen = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root.document && root.document.addEventListener) {
    root.document.addEventListener('DOMContentLoaded', function () { initPanel(root.document); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
