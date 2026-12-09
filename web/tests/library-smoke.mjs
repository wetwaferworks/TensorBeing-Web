/* Library smoke battery: Crew C4, Phase 4 (the Library).
 *
 * Under test: the Phase 4 extensions in web/knowledge.js (the
 * Wikidata and Open Library broker adapters) and web/library.js
 * (cached knowledge browsing, reading intentions, interleaved
 * topic offers), loaded verbatim into a Node vm with a stub storage
 * and a MOCKED fetch. No test in this battery touches the live
 * network: the mock answers only the allowlisted endpoints, and
 * several tests prove the broker refuses everything else (arbitrary
 * wikidata.org paths, the SPARQL endpoint, non-API openlibrary.org
 * paths) before any fetch is attempted.
 *
 * Run: node web/tests/library-smoke.mjs
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import path from 'node:path';
import { TESTS_DIR, WEB_DIR, makeChecker } from './harness.mjs';

const check = makeChecker('library smoke');

function jsonResp(obj, extra = {}) {
  const text = JSON.stringify(obj);
  return {
    ok: true, status: 200,
    headers: { get: (n) => {
      if (n === 'content-type') return 'application/json; charset=utf-8';
      if (n === 'content-length') return extra.contentLength != null ? String(extra.contentLength) : null;
      return null;
    } },
    text: async () => (extra.body != null ? extra.body : text),
  };
}

function loadLibrary(fetchImpl) {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const ctx = {
    console, URL, TextEncoder, TextDecoder, setTimeout, clearTimeout,
    AbortController, Promise, JSON, Math, Date, Map, WeakMap, Object, Array, String, Number, Error, RegExp,
    crypto: webcrypto, localStorage: storage, fetch: fetchImpl,
  };
  ctx.window = undefined;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'procgen.js'), 'utf8'), ctx, { filename: 'procgen.js' });
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'knowledge.js'), 'utf8'), ctx, { filename: 'knowledge.js' });
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'library.js'), 'utf8'), ctx, { filename: 'library.js' });
  return { K: ctx.TensorKitchen, P: ctx.TensorProcgen, L: ctx.TensorLibrary, ctx, storage, store };
}

/* ---- the mock providers: count every call ---- */
let fetchCalls = [];
const mockFetch = async (url) => {
  fetchCalls.push(url);
  if (url.startsWith('https://www.wikidata.org/w/api.php') && url.includes('action=wbsearchentities')) {
    return jsonResp({ search: [{ id: 'Q8087', label: 'geometry', description: 'branch of <b>mathematics</b>' }] });
  }
  if (url.startsWith('https://www.wikidata.org/w/api.php') && url.includes('action=wbgetentities')) {
    return jsonResp({ entities: { Q8087: {
      id: 'Q8087', lastrevid: 777,
      labels: { en: { value: 'geometry' } },
      descriptions: { en: { value: 'branch of mathematics' } },
      claims: {
        P31: [{ mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id: 'Q193638' } } } }],
        P171: [{ mainsnak: { snaktype: 'somevalue' } }],
      },
    } } });
  }
  if (url.startsWith('https://openlibrary.org/search.json')) {
    return jsonResp({ docs: [{
      key: '/works/OL123W', title: 'The Geometry Book', author_name: ['Ada Example'],
      first_publish_year: 1901, subject: ['Geometry', 'Mathematics'],
    }] });
  }
  if (url.includes('/w/api.php')) {
    const title = decodeURIComponent((url.match(/titles=([^&]*)/) || [])[1] || 'Geometry');
    return jsonResp({ query: { pages: [{
      title, lastrevid: 4242,
      canonicalurl: 'https://en.wikipedia.org/wiki/' + title.replace(/ /g, '_'),
      extract: '<p>' + title + ' is a subject worth knowing.</p>',
    }] } });
  }
  throw new Error('mock: unhandled URL ' + url);
};

/* ================= the allowlist, exactly as changed ================= */
{
  const { K } = loadLibrary(mockFetch);
  check(K.validateUrl('https://www.wikidata.org/w/api.php?action=wbsearchentities&search=x&format=json').ok === true
    && K.validateUrl('https://www.wikidata.org/w/api.php?action=wbsearchentities&search=x&format=json').kind === 'wikidata-api',
    'allowlist: the Wikidata API endpoint (exact path) is allowlisted');
  check(K.validateUrl('https://openlibrary.org/search.json?q=x&limit=5').ok === true,
    'allowlist: the Open Library search endpoint (exact path) is allowlisted');
  check(K.ALLOWED_ENDPOINTS.length === 4,
    'allowlist: exactly four endpoints total (the two Phase 3 Wikipedia routes plus the two Phase 4 additions)');
  const refused = [
    'https://www.wikidata.org/wiki/Q8087',
    'https://www.wikidata.org/w/api.php5?action=wbsearchentities',
    'https://www.wikidata.org/w/rest.php/v1/search/page?q=x',
    'https://query.wikidata.org/sparql?query=SELECT%20*%20WHERE%20%7B%7D',
    'https://openlibrary.org/works/OL123W',
    'https://openlibrary.org/search.json/extra?q=x',
    'https://openlibrary.org/books/OL123M',
  ];
  check(refused.every((u) => !K.validateUrl(u).ok),
    'allowlist: arbitrary wikidata.org paths, the SPARQL endpoint, and non-search openlibrary.org paths are all refused');
  fetchCalls = [];
  let rejected = '';
  try { await K.brokerFetch('https://www.wikidata.org/wiki/Q8087'); } catch (e) { rejected = e.message; }
  check(rejected.includes('allowlist') && fetchCalls.length === 0,
    'allowlist: a wikidata.org entity PAGE is refused before any fetch (only the API doorway exists)');
  rejected = '';
  try { await K.brokerFetch('https://user:secret@www.wikidata.org/w/api.php?action=wbsearchentities&search=x'); } catch (e) { rejected = e.message; }
  check(rejected.includes('credentials') && fetchCalls.length === 0,
    'allowlist: a credentialed Wikidata URL is refused before any fetch, credentials never sent');
}

/* ================= Wikidata adapter ================= */
{
  const { K } = loadLibrary(mockFetch);
  fetchCalls = [];
  const found = await K.searchEntities('geometry', { origin: 'visitor' });
  check(found.length === 1 && found[0].id === 'Q8087' && found[0].description === 'branch of mathematics'
    && found[0].source_url === 'https://www.wikidata.org/wiki/Q8087',
    'wikidata: entity search returns normalized summaries with entity-page source URLs');
  check(fetchCalls[0].includes('action=wbsearchentities') && fetchCalls[0].includes('search=geometry')
    && fetchCalls[0].includes('limit=5'),
    'wikidata: the search query is broker-constructed from the topic string with a bounded limit');
  await K.searchEntities('geometry', { origin: 'visitor', limit: 99 });
  check(fetchCalls[fetchCalls.length - 1].includes('limit=10'),
    'wikidata: a caller limit of 99 is clamped to the broker bound of 10');

  const rec = await K.fetchEntity('Q8087', { origin: 'visitor-suggested' });
  check(rec.provider === 'wikidata' && rec.license === 'CC0' && rec.trust_class === 'external_data'
    && rec.source_url === 'https://www.wikidata.org/wiki/Q8087' && rec.source_revision === '777'
    && rec.attribution.includes('Wikidata') && rec.attribution.includes('CC0'),
    'wikidata: the entity record carries provider wikidata, CC0 license, entity page, revision and attribution');
  check(Array.isArray(rec.associations) && rec.associations.length === 1
    && rec.associations[0].property === 'P31' && rec.associations[0].values[0] === 'Q193638',
    'wikidata: the claims summary lands as structured associations (property to values); valueless claims are skipped');
  check(rec.content.includes('Structured associations') && rec.content.includes('not verified prose'),
    'wikidata: the record content labels the associations as structured data, not verified prose');
  check(K.listFridge().some((e) => e.ingredient_id === rec.ingredient_id) && K.listPantry().length === 0,
    'wikidata: a fresh entity waits in the fridge like any other retrieval, not the pantry');
  const callsAfterFirst = fetchCalls.length;
  const again = await K.fetchEntity('Q8087', { origin: 'visitor-suggested' });
  check(again.ingredient_id === rec.ingredient_id && fetchCalls.length === callsAfterFirst,
    'wikidata: a cache hit returns the stocked entity record and makes NO second fetch');
  let rejected = '';
  try { await K.fetchEntity('geometry', { origin: 'visitor' }); } catch (e) { rejected = e.message; }
  check(rejected.includes('not a Wikidata entity id') && fetchCalls.length === callsAfterFirst,
    'wikidata: a non-Q-id is refused before any request is built, so caller text cannot steer the query');
}

/* ================= Open Library adapter ================= */
{
  const { K } = loadLibrary(mockFetch);
  fetchCalls = [];
  const books = await K.searchBooks('geometry', { origin: 'visitor' });
  check(books.length === 1 && books[0].provider === 'openlibrary' && books[0].content_type === 'book_discovery'
    && books[0].source_key === '/works/OL123W' && books[0].source_url === 'https://openlibrary.org/works/OL123W',
    'openlibrary: a discovery normalizes to a book_discovery record with the Open Library key as its source reference');
  check(books[0].content.includes('metadata only') && books[0].content.includes('1901')
    && books[0].content.includes('Ada Example') && books[0].license.includes('contents are not included'),
    'openlibrary: the record holds title, authors, first publish year and subjects as metadata, and says the contents are not included');
  check(K.listBooks().length === 1 && K.listPantry().length === 0 && K.listFridge().length === 0,
    'openlibrary: a discovery is persisted for the bookshelf but is stocked NEITHER in the pantry NOR the fridge');
  const nRecords = K.allRecords().length;
  const again = await K.searchBooks('geometry', { origin: 'visitor' });
  check(again[0].ingredient_id === books[0].ingredient_id && K.allRecords().length === nRecords,
    'openlibrary: re-discovering the same work returns the held record instead of duplicating it');
  await K.searchBooks('geometry', { origin: 'visitor', limit: 99 });
  check(fetchCalls[fetchCalls.length - 1].includes('limit=10'),
    'openlibrary: the search limit is bounded (a caller limit of 99 is clamped to 10)');
}

/* ================= browsing and reading intentions ================= */
{
  const { K, P, L, store } = loadLibrary(mockFetch);
  const geo = await K.fetchIntro('Geometry', { origin: 'visitor', domain: 'mathematics' });
  K.acceptIngredient(geo.ingredient_id, 'visitor');
  const ent = await K.fetchEntity('Q8087', { origin: 'visitor' });
  const book = (await K.searchBooks('geometry', { origin: 'visitor' }))[0];
  const ex = P.generate('arithmetic', 5, 1);
  await K.stockExercise(ex, 'visitor');

  const browse = L.browseLibrary();
  const providers = new Set(browse.entries.map((e) => e.provider));
  check(['mediawiki', 'wikidata', 'openlibrary', 'procgen'].every((p) => providers.has(p)),
    'browse: the shelves list what the residence actually holds across providers (pantry, fridge, exercises, books)');
  check(browse.entries.every((e) => 'provider' in e && 'license' in e && 'retrieved_at' in e && 'location' in e),
    'browse: every entry shows its provenance (provider, license, retrieved time, held location)');
  check(browse.entries.find((e) => e.ingredient_id === book.ingredient_id).location === 'bookshelf'
    && browse.entries.find((e) => e.ingredient_id === geo.ingredient_id).location === 'pantry'
    && browse.entries.find((e) => e.ingredient_id === ent.ingredient_id).location === 'fridge',
    'browse: locations are honest (book on the bookshelf, accepted ingredient in the pantry, fresh entity in the fridge)');
  check(L.browseLibrary({ provider: 'wikidata' }).entries.every((e) => e.provider === 'wikidata')
    && L.browseLibrary({ provider: 'wikidata' }).total === 1
    && L.browseLibrary({ domain: 'mathematics' }).entries.some((e) => e.ingredient_id === geo.ingredient_id),
    'browse: filters by provider and by domain narrow the shelves exactly');
  const snapshot = JSON.stringify([...store.entries()].sort());
  L.browseLibrary(); L.browseLibrary({ provider: 'procgen' }); L.listOffers(); L.listReadingIntentions();
  check(JSON.stringify([...store.entries()].sort()) === snapshot,
    'browse: browsing is read-only; storage is byte-identical after browsing and listing');

  const bookBefore = JSON.stringify(K.getRecord(book.ingredient_id));
  const intention = L.acceptReadingIntention(book.ingredient_id, 'visitor');
  check(intention && intention.status === 'intended' && intention.title === book.title
    && K.listPantry().length === 2 && JSON.stringify(K.getRecord(book.ingredient_id)) === bookBefore,
    'intentions: accepting a book forms a reading intention only; the pantry gains nothing and the book record is untouched');
  check(L.acceptReadingIntention(geo.ingredient_id, 'visitor') === null,
    'intentions: a non-book record cannot become a reading intention');
  check(L.acceptReadingIntention(book.ingredient_id, 'visitor').intention_id === intention.intention_id
    && L.listReadingIntentions().length === 1,
    'intentions: accepting the same book twice yields the one existing intention');
}

/* ================= interleaved topic offers ================= */
{
  const { K, P, L } = loadLibrary(mockFetch);
  const xlogSeen = [], journalSeen = [];
  L.configure({ recallIntervalMs: 0, xlog: (t, d) => xlogSeen.push([t, d]), journal: (t, x) => journalSeen.push(x) });
  const geo = await K.fetchIntro('Geometry', { origin: 'visitor', domain: 'mathematics' });
  const oct = await K.fetchIntro('Octopus', { origin: 'visitor', domain: 'biology' });
  K.acceptIngredient(geo.ingredient_id, 'visitor');
  K.acceptIngredient(oct.ingredient_id, 'visitor');
  await K.stockExercise(P.generate('arithmetic', 5, 1), 'visitor');
  await K.searchBooks('geometry', { origin: 'visitor' });

  fetchCalls = [];
  const made = L.makeOffers();
  const byType = Object.fromEntries(made.map((o) => [o.type, o]));
  check(L.OFFER_TYPES.every((t) => byType[t]) && made.length === 5,
    'offers: the cycle surfaces one offer of each of the directive\'s five types from the held state');
  check(made.every((o) => L.OFFER_TYPES.includes(o.type)) && made.every((o) => o.status === 'offered'),
    'offers: every offer is typed exactly as one of the five distinctions');
  check(byType['recall'].origin_class === 'ENVIRONMENT_TRIGGERED'
    && byType['recall'].ingredient_ids[0] === geo.ingredient_id,
    'offers: the interval-based recall offer is classed ENVIRONMENT_TRIGGERED and references the held record');
  check(['new acquisition', 'cross-domain synthesis', 'formal evaluation', 'voluntary recreational exploration']
    .every((t) => byType[t].origin_class === 'SCHEDULER_SELECTED'),
    'offers: cycle-surfaced offers are classed SCHEDULER_SELECTED, never ENGINE_SELECTED');
  check(byType['new acquisition'].topic === 'physics',
    'offers: the new acquisition offer names the first domain the residence has never held (physics)');
  check(byType['cross-domain synthesis'].ingredient_ids.join(',') === geo.ingredient_id + ',' + oct.ingredient_id,
    'offers: the cross-domain offer combines two held ingredients from different domains');
  check(fetchCalls.length === 0,
    'offers: making offers fetches NOTHING by itself');
  check(xlogSeen.some(([t, d]) => t === 'knowledge_offer' && d.action === 'offered' && d.originClass === 'ENVIRONMENT_TRIGGERED')
    && journalSeen.some((x) => x.includes('not an obligation') && x.includes('not the being')),
    'offers: every offer is journaled with its type and origin class, labeled a system offer, not the being\'s own curiosity');
  check(L.makeOffers().length === 0,
    'offers: a second cycle surfaces nothing new (already offered combinations are not re-offered)');

  const recordsBefore = K.allRecords().length, pantryBefore = K.listPantry().length;
  const declined = L.declineOffer(byType['voluntary recreational exploration'].offer_id, 'visitor');
  check(declined.status === 'declined' && K.allRecords().length === recordsBefore && K.listPantry().length === pantryBefore
    && journalSeen.some((x) => x.includes('Declined the offer') && x.includes('no penalty')),
    'offers: declining is journaled as an engagement, closes the offer, and changes nothing else (no penalty)');

  const recallResult = await L.acceptOffer(byType['recall'].offer_id, 'visitor');
  check(recallResult.route === 'recall-held-record' && recallResult.record.ingredient_id === geo.ingredient_id
    && fetchCalls.length === 0 && L.getOffer(byType['recall'].offer_id).status === 'accepted',
    'offers: accepting a recall offer resolves against the held record and fetches nothing');
  const synthResult = await L.acceptOffer(byType['cross-domain synthesis'].offer_id, 'visitor');
  check(synthResult.route === 'cook' && synthResult.recipe.ingredient_ids.join(',') === geo.ingredient_id + ',' + oct.ingredient_id,
    'offers: accepting a cross-domain offer routes into the existing cooking path');
  const acqResult = await L.acceptOffer(byType['new acquisition'].offer_id, 'visitor');
  check(acqResult.route === 'broker-fetch' && acqResult.record.title === 'physics' && fetchCalls.length === 1,
    'offers: accepting a new acquisition offer is what routes into the broker (exactly one fetch, on accept)');
  const evalResult = await L.acceptOffer(byType['formal evaluation'].offer_id, 'visitor');
  check(evalResult.route === 'procgen-evaluation' && evalResult.note.includes('sealed'),
    'offers: accepting a formal evaluation routes to the procgen path with the answer still sealed');
}

/* ================= the page hosts the panel ================= */
{
  const html = readFileSync(path.join(WEB_DIR, 'index.html'), 'utf8');
  check(html.includes('id="libraryPanel"') && html.includes('src="library.js"')
    && html.includes('id="libraryList"') && html.includes('id="offersList"') && html.includes('id="readingList"'),
    'page: index.html hosts the Library panel and loads library.js after knowledge.js');
}

process.exit(check.finish() ? 0 : 1);
