/* Tensor Beings, Crew C4 (the Library; an extension of Crew C's
 * Knowledge and Nourishment lane): the Study's library layer
 * (directive sections 3.3, 7.2, 7.6, 9, Phase 4).
 *
 * Three things live here, all built on Crew C's normalized knowledge
 * records (knowledge.js, window.TensorKitchen):
 *
 *  1. CACHED KNOWLEDGE BROWSING (section 3.3): bookshelves represent
 *     actual available knowledge records, not cosmetic books. The
 *     browse surface lists what the residence actually holds (pantry
 *     ingredients, fridge cache, recipes, stocked procedural
 *     exercises, Open Library discoveries) with each entry's
 *     provenance. Browsing is READ-ONLY: nothing in the browse path
 *     writes storage, stocks, accepts or mutates any record.
 *
 *  2. READING INTENTIONS (section 7.6): an Open Library discovery is
 *     catalog metadata, never a book's contents and never an
 *     ingredient. It becomes a reading intention only through the
 *     explicit accept action below, which writes an intention record
 *     in this module's own store. It does not stock the pantry, does
 *     not enter the fridge, and does not change the book record.
 *
 *  3. INTERLEAVED TOPIC OFFERS (section 9): the system may OFFER a
 *     previously encountered topic for recall after a configurable
 *     interval, a novel cross-domain combination drawn from held
 *     ingredients, or a fresh topic in a domain the residence has
 *     never held. Every offer is typed exactly as one of the
 *     directive's five distinctions (OFFER_TYPES), carries its
 *     section 4.1 origin class explicitly, and is journaled at
 *     creation. An offer is never an obligation and never the
 *     being's own curiosity: it is a system offer, labeled as one.
 *     Declining or ignoring an offer has no penalty; ignoring is not
 *     journaled at all, and a decline is journaled only because an
 *     explicit decline IS an engagement. Offers fetch nothing by
 *     themselves: accepting an offer is what routes into the
 *     existing broker or procgen paths.
 *
 * Origin judgment (documented per the task): interval-based recall
 * offers are ENVIRONMENT_TRIGGERED (the elapsed interval is an
 * environmental condition arriving at the being, like the knock in
 * ORIGIN-CLASSIFICATION.md); the other offer kinds are surfaced by
 * this module's deliberate offers cycle, a page-layer scheduler, so
 * they are SCHEDULER_SELECTED, never ENGINE_SELECTED. The class is
 * stored explicitly on each offer record (origin_class), the same
 * pattern the page uses when a scheduler-made choice answers an
 * environment-triggered event.
 *
 * Plain script, house style: window.TensorLibrary in the browser,
 * module.exports under Node. No network access of its own: every
 * fetch routes through the Knowledge Broker in knowledge.js.
 */
(function (root) {
  'use strict';

  var KEYS = {
    offers: 'tensorbeing-offers-v1',
    offerCounter: 'tensorbeing-offer-counter-v1',
    intentions: 'tensorbeing-reading-intentions-v1',
    intentionCounter: 'tensorbeing-intention-counter-v1'
  };

  /* Section 9 domains for interleaved enrichment. */
  var DOMAINS = ['mathematics', 'physics', 'biology', 'computing', 'engineering',
    'history', 'literature', 'music', 'art', 'geography', 'philosophy', 'linguistics'];

  /* The directive's five distinctions, verbatim. An offer's type is
   * exactly one of these strings. */
  var OFFER_TYPES = ['new acquisition', 'recall', 'cross-domain synthesis',
    'formal evaluation', 'voluntary recreational exploration'];

  var DEFAULT_RECALL_INTERVAL_MS = 24 * 3600 * 1000;

  var cfg = {
    storage: null,            /* defaults to root.localStorage, else memory */
    now: function () { return Date.now(); },
    xlog: null,               /* (type, data) experiment-log hook */
    journal: null,            /* (type, text) page-journal hook */
    recallIntervalMs: DEFAULT_RECALL_INTERVAL_MS
  };
  function configure(opts) {
    opts = opts || {};
    ['storage', 'now', 'xlog', 'journal', 'recallIntervalMs'].forEach(function (k) {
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
    if (fn) { try { fn(type, data); } catch (e) { /* logging must never break the library */ } }
  }
  function emitJournal(type, text) {
    var fn = cfg.journal || (typeof root.journalAppend === 'function' ? root.journalAppend : null);
    if (fn) { try { fn(type, text); } catch (e) { /* as above */ } }
  }
  function kitchen() {
    var K = root.TensorKitchen;
    if (!K) throw new Error('library: the Knowledge Broker (knowledge.js) is not loaded');
    return K;
  }

  /* ================= cached knowledge browsing (section 3.3) ===== */
  /* Read-only aggregation over Crew C's stores. Every entry shows
   * its provenance: provider, source, license, retrieved time. The
   * location is derived from the pantry/fridge membership at browse
   * time; book discoveries sit on the bookshelf; everything else is
   * a held record. Filters: provider and domain, exact match. */

  function browseLibrary(filters) {
    filters = filters || {};
    var K = kitchen();
    var pantryIds = {};
    K.listPantry().forEach(function (e) { pantryIds[e.ingredient_id] = true; });
    var fridgeIds = {};
    K.listFridge().forEach(function (e) { fridgeIds[e.ingredient_id] = true; });
    var entries = [];
    K.allRecords().forEach(function (r) {
      entries.push({
        kind: 'record',
        ingredient_id: r.ingredient_id,
        title: r.title,
        provider: r.provider,
        domain: r.domain,
        content_type: r.content_type,
        classification: r.classification,
        source_url: r.source_url,
        source_revision: r.source_revision,
        source_key: r.source_key || null,
        license: r.license,
        attribution: r.attribution,
        retrieved_at: r.retrieved_at,
        estimated_tokens: r.estimated_tokens,
        trust_class: r.trust_class,
        location: pantryIds[r.ingredient_id] ? 'pantry'
          : fridgeIds[r.ingredient_id] ? 'fridge'
          : r.provider === 'openlibrary' ? 'bookshelf' : 'records'
      });
    });
    K.recipes().forEach(function (rc) {
      entries.push({
        kind: 'recipe',
        recipe_id: rc.recipe_id,
        title: rc.name,
        provider: 'local',
        domain: 'synthesis',
        content_type: 'recipe',
        classification: 'soup',
        source_url: '',
        source_revision: '',
        source_key: null,
        license: 'assembled locally from the cited ingredient records',
        attribution: 'Recipe assembled in the residence from records: ' + rc.ingredient_ids.join(', '),
        retrieved_at: rc.created_at,
        estimated_tokens: 0,
        trust_class: 'external_data',
        location: 'recipe book',
        ingredient_ids: rc.ingredient_ids.slice()
      });
    });
    var out = entries.filter(function (e) {
      if (filters.provider && e.provider !== filters.provider) return false;
      if (filters.domain && e.domain !== filters.domain) return false;
      return true;
    });
    return { entries: out, total: out.length, filters: { provider: filters.provider || null, domain: filters.domain || null } };
  }

  /* ================= reading intentions (section 7.6) ============ */
  /* The explicit accept door for a discovered book. Writes ONLY an
   * intention record in this module's store: the book record is not
   * modified, nothing is stocked, and the intention claims an
   * intention to read, never possession of the book's contents. */

  function listReadingIntentions() { return loadJSON(KEYS.intentions, []); }
  function acceptReadingIntention(ingredientId, origin) {
    origin = origin || 'visitor';
    var K = kitchen();
    var rec = K.getRecord(ingredientId);
    if (!rec || rec.provider !== 'openlibrary') return null;
    var existing = listReadingIntentions().filter(function (i) {
      return i.ingredient_id === ingredientId && i.status === 'intended';
    })[0];
    if (existing) return existing;
    var n = Number(loadJSON(KEYS.intentionCounter, 0)) + 1;
    saveJSON(KEYS.intentionCounter, n);
    var intention = {
      intention_id: 'reading_' + String(n).padStart(6, '0'),
      ingredient_id: rec.ingredient_id,
      title: rec.title,
      source_key: rec.source_key || null,
      source_url: rec.source_url,
      status: 'intended',
      origin: origin,
      created_at: new Date(cfg.now()).toISOString(),
      note: 'A reading intention over Open Library catalog metadata. The book record is metadata only; this intention does not stock an ingredient and does not hold the book\'s contents.'
    };
    var arr = listReadingIntentions();
    arr.unshift(intention);
    saveJSON(KEYS.intentions, arr);
    emitXlog('library_reading', { action: 'intention-accepted', intentionId: intention.intention_id, ingredientId: rec.ingredient_id, origin: origin });
    emitJournal('knowledge', 'Accepted "' + rec.title + '" as a reading intention (Open Library metadata record '
      + rec.ingredient_id + ', origin: ' + origin + '). An intention only: nothing was stocked as an ingredient, and the book\'s contents are not held.');
    return intention;
  }

  /* ================= interleaved topic offers (section 9) ======== */

  function allOffers() { return loadJSON(KEYS.offers, []); }
  function listOffers(status) {
    var arr = allOffers();
    return status ? arr.filter(function (o) { return o.status === status; }) : arr;
  }
  function getOffer(id) {
    var arr = allOffers();
    for (var i = 0; i < arr.length; i++) if (arr[i].offer_id === id) return arr[i];
    return null;
  }
  function offerKey(o) { return o.type + '|' + o.topic + '|' + (o.ingredient_ids || []).join(','); }
  function persistOffer(offer) {
    var arr = allOffers();
    arr.unshift(offer);
    saveJSON(KEYS.offers, arr);
  }
  function updateOffer(id, patch) {
    var arr = allOffers();
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].offer_id === id) { Object.assign(arr[i], patch); saveJSON(KEYS.offers, arr); return arr[i]; }
    }
    return null;
  }
  function createOffer(fields) {
    var n = Number(loadJSON(KEYS.offerCounter, 0)) + 1;
    saveJSON(KEYS.offerCounter, n);
    var offer = {
      offer_id: 'offer_' + String(n).padStart(6, '0'),
      type: fields.type,
      topic: fields.topic,
      domain: fields.domain || 'general',
      ingredient_ids: (fields.ingredient_ids || []).slice(),
      origin: fields.origin || 'scheduler',
      origin_class: fields.origin_class,
      status: 'offered',
      created_at: new Date(cfg.now()).toISOString(),
      reason: fields.reason || '',
      note: 'A system offer, not an obligation and not the being\'s own curiosity. Declining or ignoring it carries no penalty.'
    };
    persistOffer(offer);
    emitXlog('knowledge_offer', {
      action: 'offered', offerId: offer.offer_id, type: offer.type,
      originClass: offer.origin_class, topic: offer.topic, ingredientIds: offer.ingredient_ids
    });
    emitJournal('knowledge', 'Offered (' + offer.type + ', origin class ' + offer.origin_class + '): "'
      + offer.topic + '". ' + offer.reason + ' This is a system offer, not an obligation and not the being\'s own curiosity.');
    return offer;
  }

  /* makeOffers(): surfaces at most one NEW offer per type per call,
   * skipping any type/topic/ingredients combination already offered,
   * accepted or declined. It reads held state only: no fetch, no
   * generation, no stocking. Accepting is the only door into those. */
  function makeOffers(opts) {
    opts = opts || {};
    var K = kitchen();
    var now = typeof opts.now === 'number' ? opts.now : cfg.now();
    var seen = {};
    allOffers().forEach(function (o) { seen[offerKey(o)] = true; });
    var made = [];
    function tryOffer(fields) {
      if (seen[offerKey(fields)]) return;
      seen[offerKey(fields)] = true;
      made.push(createOffer(fields));
    }
    var records = K.allRecords();

    /* Decline rule (Phase 5 model evaluation): the offer surfaces
     * consult the knowledge evaluation store's disposition layer.
     * A record whose current disposition is DECLINE is not offered
     * again, in any offer type. The record stays stored and
     * browsable by the visitor (browseLibrary above is untouched):
     * a decline is a disposition, not a deletion. Domain coverage
     * below still reads all records, because a domain the residence
     * holds is a fact about the shelves, not an offer of a target. */
    var offerable = records.filter(function (r) {
      return typeof K.dispositionFor !== 'function' || K.dispositionFor(r.ingredient_id) !== 'DECLINE';
    });

    /* (a) recall: a previously encountered topic, once the
     * configured interval has elapsed since its retrieval. */
    var stale = offerable.filter(function (r) {
      var t = Date.parse(r.retrieved_at);
      return !isNaN(t) && (now - t) >= cfg.recallIntervalMs;
    }).sort(function (a, b) { return Date.parse(a.retrieved_at) - Date.parse(b.retrieved_at); })[0];
    if (stale) {
      tryOffer({
        type: 'recall', topic: stale.title, domain: stale.domain,
        ingredient_ids: [stale.ingredient_id], origin: 'environment',
        origin_class: 'ENVIRONMENT_TRIGGERED',
        reason: 'The configured recall interval has elapsed since "' + stale.title + '" was retrieved.'
      });
    }

    /* (b) cross-domain synthesis: a novel combination drawn from
     * held ingredients (pantry or fridge) in different domains. */
    var heldIds = {};
    K.listPantry().concat(K.listFridge()).forEach(function (e) { heldIds[e.ingredient_id] = true; });
    var held = offerable.filter(function (r) { return heldIds[r.ingredient_id]; });
    var pair = null;
    for (var i = 0; i < held.length && !pair; i++) {
      for (var j = i + 1; j < held.length; j++) {
        if (held[i].domain !== held[j].domain) { pair = [held[i], held[j]]; break; }
      }
    }
    if (pair) {
      tryOffer({
        type: 'cross-domain synthesis',
        topic: pair[0].title + ' + ' + pair[1].title,
        domain: pair[0].domain + '+' + pair[1].domain,
        ingredient_ids: [pair[0].ingredient_id, pair[1].ingredient_id],
        origin: 'scheduler', origin_class: 'SCHEDULER_SELECTED',
        reason: 'A novel combination of two held ingredients from different domains (' + pair[0].domain + ' and ' + pair[1].domain + ').'
      });
    }

    /* (c) new acquisition: a fresh topic in a domain the residence
     * has never held a record in. */
    var heldDomains = {};
    records.forEach(function (r) { heldDomains[r.domain] = true; });
    var fresh = DOMAINS.filter(function (d) { return !heldDomains[d]; })[0];
    if (fresh) {
      tryOffer({
        type: 'new acquisition', topic: fresh, domain: fresh,
        ingredient_ids: [], origin: 'scheduler', origin_class: 'SCHEDULER_SELECTED',
        reason: 'The residence has never held a record in the domain "' + fresh + '".'
      });
    }

    /* formal evaluation: a held procedural exercise can be offered
     * as an evaluation. Its answer stays sealed in procgen; the
     * offer names the exercise only. */
    var exercise = offerable.filter(function (r) { return r.provider === 'procgen' && r.content_type === 'exercise'; })[0];
    if (exercise) {
      tryOffer({
        type: 'formal evaluation', topic: exercise.title, domain: exercise.domain,
        ingredient_ids: [exercise.ingredient_id], origin: 'scheduler', origin_class: 'SCHEDULER_SELECTED',
        reason: 'A held procedural exercise can be taken as a formal evaluation; its expected answer stays sealed in the generator and is never part of the offer.'
      });
    }

    /* voluntary recreational exploration: a held recreational item
     * (stories, humor, random discoveries) offered as recreation,
     * explicitly voluntary. */
    var rec5 = offerable.filter(function (r) {
      return r.classification === 'cookies' || r.content_type === 'random_discovery' || r.content_type === 'story';
    })[0];
    if (rec5) {
      tryOffer({
        type: 'voluntary recreational exploration', topic: rec5.title, domain: rec5.domain,
        ingredient_ids: [rec5.ingredient_id], origin: 'scheduler', origin_class: 'SCHEDULER_SELECTED',
        reason: 'A held recreational item, offered for voluntary exploration only.'
      });
    }
    return made;
  }

  /* Declining is an explicit engagement, so it is journaled; it
   * changes nothing else and carries no penalty. Ignoring an offer
   * is not an action at all: nothing here runs for it. */
  function declineOffer(offerId, origin) {
    var offer = getOffer(offerId);
    if (!offer || offer.status !== 'offered') return null;
    var updated = updateOffer(offerId, { status: 'declined', resolved_at: new Date(cfg.now()).toISOString() });
    emitXlog('knowledge_offer', { action: 'declined', offerId: offerId, type: offer.type, origin: origin || 'visitor' });
    emitJournal('knowledge', 'Declined the offer (' + offer.type + '): "' + offer.topic
      + '". Declining carries no penalty; the offer is simply closed.');
    return updated;
  }

  /* Accepting an offer is what routes into the existing broker or
   * procgen paths. Recall and formal evaluation resolve against
   * held records and fetch nothing. A failed route leaves the offer
   * open and propagates the error. */
  async function acceptOffer(offerId, origin) {
    origin = origin || 'visitor';
    var K = kitchen();
    var offer = getOffer(offerId);
    if (!offer || offer.status !== 'offered') return null;
    var result;
    if (offer.type === 'recall') {
      result = { route: 'recall-held-record', record: K.getRecord(offer.ingredient_ids[0]) };
    } else if (offer.type === 'new acquisition') {
      var rec = await K.fetchIntro(offer.topic, { origin: origin, domain: offer.domain });
      result = { route: 'broker-fetch', record: rec };
    } else if (offer.type === 'cross-domain synthesis') {
      var recipe = await K.cook(offer.ingredient_ids, null, origin);
      result = { route: 'cook', recipe: recipe };
    } else if (offer.type === 'formal evaluation') {
      result = { route: 'procgen-evaluation', record: K.getRecord(offer.ingredient_ids[0]),
        note: 'Evaluation runs against the procedural generator; the expected answer stays sealed there and is never exposed by accepting this offer.' };
    } else if (offer.type === 'voluntary recreational exploration') {
      result = { route: 'held-record', record: K.getRecord(offer.ingredient_ids[0]) };
    } else {
      throw new Error('library: unknown offer type "' + offer.type + '"');
    }
    updateOffer(offerId, { status: 'accepted', resolved_at: new Date(cfg.now()).toISOString() });
    emitXlog('knowledge_offer', { action: 'accepted', offerId: offerId, type: offer.type, route: result.route, origin: origin });
    emitJournal('knowledge', 'Accepted the offer (' + offer.type + '): "' + offer.topic + '" via route ' + result.route + ' (origin: ' + origin + ').');
    return result;
  }

  /* ================= the Library panel (Study host UI) =========== */
  /* A self-contained section in the pantry panel's style: renders
   * into #libraryPanel when the page provides one, uses textContent
   * for all retrieved or visitor text, and badges every action with
   * its provider and origin. Browsing controls only re-render. */

  function el(doc, tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function renderPanel(doc) {
    doc = doc || root.document;
    var list = doc.getElementById('libraryList');
    if (!list) return;
    var pf = doc.getElementById('libraryProviderFilter');
    var df = doc.getElementById('libraryDomainFilter');
    var browse = browseLibrary({
      provider: pf && pf.value ? pf.value : undefined,
      domain: df && df.value ? df.value : undefined
    });
    list.innerHTML = '';
    if (!browse.entries.length) list.appendChild(el(doc, 'p', 'dim small', 'Nothing is held under this filter yet. Fetch a topic in the Pantry, discover a book below, or stock an exercise.'));
    browse.entries.forEach(function (e) {
      var row = el(doc, 'div', 'pantryitem');
      var main = el(doc, 'div');
      main.appendChild(el(doc, 'div', 'stitle3', e.title));
      main.appendChild(el(doc, 'div', 'smeta',
        'held in: ' + e.location + ' · provider: ' + e.provider + ' · domain: ' + e.domain
        + ' · type: ' + e.content_type + ' · license: ' + (e.license || 'unstated')
        + ' · retrieved: ' + (e.retrieved_at || 'unknown')
        + (e.source_url ? ' · source: ' + e.source_url : '')));
      row.appendChild(main);
      if (e.provider === 'openlibrary' && e.kind === 'record') {
        var b = el(doc, 'button', 'btn ghost', 'Accept as a reading intention');
        b.type = 'button';
        b.addEventListener('click', function () { acceptReadingIntention(e.ingredient_id, 'visitor'); renderPanel(doc); });
        row.appendChild(b);
      }
      list.appendChild(row);
    });
    var rl = doc.getElementById('readingList');
    if (rl) {
      rl.innerHTML = '';
      var intentions = listReadingIntentions();
      if (!intentions.length) rl.appendChild(el(doc, 'p', 'dim small', 'No reading intentions yet. Accept a discovered book above to form one.'));
      intentions.forEach(function (it) {
        var row = el(doc, 'div', 'pantryitem');
        var main = el(doc, 'div');
        main.appendChild(el(doc, 'div', 'stitle3', it.title));
        main.appendChild(el(doc, 'div', 'smeta', 'reading intention · status: ' + it.status + ' · origin: ' + it.origin + ' · formed: ' + it.created_at));
        row.appendChild(main);
        rl.appendChild(row);
      });
    }
    var ol = doc.getElementById('offersList');
    if (ol) {
      ol.innerHTML = '';
      var pending = listOffers('offered');
      if (!pending.length) ol.appendChild(el(doc, 'p', 'dim small', 'No open offers. Use "Surface topic offers" to run the offers cycle over what the residence holds.'));
      pending.forEach(function (o) {
        var row = el(doc, 'div', 'pantryitem');
        var main = el(doc, 'div');
        main.appendChild(el(doc, 'div', 'stitle3', o.type + ': ' + o.topic));
        main.appendChild(el(doc, 'div', 'smeta', 'origin class: ' + o.origin_class + ' · offered: ' + o.created_at + ' · an offer, not an obligation; declining carries no penalty'));
        row.appendChild(main);
        var ab = el(doc, 'button', 'btn ghost', 'Accept offer');
        ab.type = 'button';
        ab.addEventListener('click', async function () { await acceptOffer(o.offer_id, 'visitor'); renderPanel(doc); });
        row.appendChild(ab);
        var db = el(doc, 'button', 'btn ghost', 'Decline');
        db.type = 'button';
        db.addEventListener('click', function () { declineOffer(o.offer_id, 'visitor'); renderPanel(doc); });
        row.appendChild(db);
        ol.appendChild(row);
      });
    }
  }

  function initPanel(doc) {
    doc = doc || root.document;
    if (!doc.getElementById('libraryPanel')) return;
    renderPanel(doc);
    ['libraryProviderFilter', 'libraryDomainFilter'].forEach(function (id) {
      var s = doc.getElementById(id);
      if (s) s.addEventListener('change', function () { renderPanel(doc); });
    });
    var bookBtn = doc.getElementById('bookSearchBtn');
    if (bookBtn) bookBtn.addEventListener('click', async function () {
      var input = doc.getElementById('bookSearchInput');
      var status = doc.getElementById('libraryStatus');
      var q = (input.value || '').trim();
      if (!q) { status.textContent = 'Type a book topic or author first.'; return; }
      status.textContent = 'Asking Open Library (provider: openlibrary, origin: visitor-suggested) for books on "' + q + '"...';
      try {
        var books = await kitchen().searchBooks(q, { origin: 'visitor-suggested' });
        status.textContent = 'Discovered ' + books.length + ' book record(s) on Open Library (provider: openlibrary, origin: visitor-suggested). Catalog metadata only... the books\' contents are not held. They sit on the bookshelf below, not in the pantry.';
      } catch (e) { status.textContent = 'The book discovery failed: ' + (e && e.message ? e.message : e); }
      renderPanel(doc);
    });
    var entBtn = doc.getElementById('entityFetchBtn');
    if (entBtn) entBtn.addEventListener('click', async function () {
      var input = doc.getElementById('entitySearchInput');
      var status = doc.getElementById('libraryStatus');
      var topic = (input.value || '').trim();
      if (!topic) { status.textContent = 'Type an entity topic first.'; return; }
      status.textContent = 'Asking Wikidata (provider: wikidata, origin: visitor-suggested) about "' + topic + '"...';
      try {
        var found = await kitchen().searchEntities(topic, { origin: 'visitor-suggested' });
        if (!found.length) { status.textContent = 'Wikidata found no entity for "' + topic + '".'; renderPanel(doc); return; }
        var rec = await kitchen().fetchEntity(found[0].id, { origin: 'visitor-suggested' });
        status.textContent = 'Fetched the Wikidata entity "' + rec.title + '" (' + found[0].id + ', provider: wikidata, origin: visitor-suggested, revision '
          + (rec.source_revision || 'unknown') + ', CC0). Its claims are held as structured associations (data, not verified prose), waiting in the fridge.';
      } catch (e) { status.textContent = 'The entity fetch failed: ' + (e && e.message ? e.message : e); }
      renderPanel(doc);
    });
    var offersBtn = doc.getElementById('offersBtn');
    if (offersBtn) offersBtn.addEventListener('click', function () {
      var status = doc.getElementById('libraryStatus');
      var made = makeOffers();
      status.textContent = made.length
        ? 'The offers cycle surfaced ' + made.length + ' new offer(s). Offers are not obligations, and they are the system\'s, not the being\'s own curiosity.'
        : 'The offers cycle surfaced nothing new: every candidate is already offered, accepted or declined.';
      renderPanel(doc);
    });
  }

  var api = {
    KEYS: KEYS, DOMAINS: DOMAINS.slice(), OFFER_TYPES: OFFER_TYPES.slice(),
    DEFAULT_RECALL_INTERVAL_MS: DEFAULT_RECALL_INTERVAL_MS,
    configure: configure,
    browseLibrary: browseLibrary,
    acceptReadingIntention: acceptReadingIntention, listReadingIntentions: listReadingIntentions,
    makeOffers: makeOffers, listOffers: listOffers, getOffer: getOffer,
    declineOffer: declineOffer, acceptOffer: acceptOffer,
    renderPanel: renderPanel, initPanel: initPanel
  };
  root.TensorLibrary = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root.document && root.document.addEventListener) {
    root.document.addEventListener('DOMContentLoaded', function () { initPanel(root.document); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
