/* Kitchen smoke battery: Crew C, Phase 3 (Knowledge and Nourishment).
 *
 * Under test: web/procgen.js and web/knowledge.js, loaded verbatim
 * into a Node vm with a stub storage and a MOCKED fetch. No test in
 * this battery touches the live network: the mock answers only the
 * two allowlisted Wikipedia endpoints, and one test proves the
 * broker refuses everything else before any fetch is attempted.
 *
 * Run: node web/tests/kitchen-smoke.mjs
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto, createHash } from 'node:crypto';
import path from 'node:path';
import { TESTS_DIR, WEB_DIR, makeChecker } from './harness.mjs';

const check = makeChecker('kitchen smoke');
const sha = (s) => createHash('sha256').update(s).digest('hex');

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

function loadKitchen(fetchImpl) {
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
  return { K: ctx.TensorKitchen, P: ctx.TensorProcgen, ctx, storage };
}

/* ---- the mock Wikipedia: counts every call ---- */
let fetchCalls = [];
const mockFetch = async (url) => {
  fetchCalls.push(url);
  if (url.includes('/w/rest.php/v1/search/page')) {
    return jsonResp({ pages: [{ title: 'Geometry', description: 'Branch of <b>mathematics</b>' }] });
  }
  if (url.includes('list=random')) {
    return jsonResp({ query: { random: [
      { title: 'List of things', ns: 0 },
      { title: 'Geometry (disambiguation)', ns: 0 },
      { title: 'Octopus', ns: 0 },
    ] } });
  }
  if (url.includes('/w/api.php')) {
    const title = decodeURIComponent((url.match(/titles=([^&]*)/) || [])[1] || 'Geometry');
    return jsonResp({ query: { pages: [{
      title, lastrevid: 1234567,
      canonicalurl: 'https://en.wikipedia.org/wiki/' + title.replace(/ /g, '_'),
      extract: '<p>' + title + ' is a subject worth knowing.</p><script>steal()</script>',
    }] } });
  }
  throw new Error('mock: unhandled URL ' + url);
};

/* ================= records: normalization and immutability ================= */
{
  const { K } = loadKitchen(mockFetch);
  const rec = await K.createRecord({ title: 'Geometry', content: '<p>Shapes.</p>', provider: 'mediawiki' });
  check(rec.trust_class === 'external_data' && rec.provider === 'mediawiki'
    && /^knowledge_\d{6}$/.test(rec.ingredient_id) && rec.validation_status === 'unverified',
    'record: normalized fields land (id, provider, trust_class external_data, validation_status)');
  check(rec.content === 'Shapes.' && rec.content_hash === sha('Shapes.') && rec.estimated_tokens === 2,
    'record: content is stripped to plain text and content_hash is its real SHA-256');
  check(Object.isFrozen(rec), 'record: the record object is frozen at creation');
  let threw = false;
  try { rec.title = 'Forged'; } catch (e) { threw = true; }
  check(rec.title === 'Geometry', 'record: a write to a frozen record does not take (' + (threw ? 'threw' : 'silently refused') + ')');

  const stocked = await K.fetchIntro('Geometry', { origin: 'visitor' });
  const revised = await K.reviseRecord(stocked.ingredient_id, { title: 'Geometry', content: 'Shapes, corrected.' });
  check(revised.ingredient_id !== stocked.ingredient_id && revised.supersedes === stocked.ingredient_id
    && K.getRecord(stocked.ingredient_id).content.includes('worth knowing'),
    'record: a correction is a NEW record referencing the previous id; the original is untouched');
}

/* ================= broker safeguards ================= */
{
  const { K } = loadKitchen(mockFetch);
  fetchCalls = [];
  let rejected = '';
  /* Phase 4 allowlist change: www.wikidata.org/w/api.php IS now
   * allowlisted (exact path), so the refused-before-fetch probe uses
   * the SPARQL endpoint, which stays off the list by design (no
   * SPARQL, no model-generated queries). The library battery covers
   * the new endpoints, positive and negative. */
  try { await K.brokerFetch('https://query.wikidata.org/sparql?query=SELECT%20*'); }
  catch (e) { rejected = e.message; }
  check(rejected.includes('allowlist') && fetchCalls.length === 0,
    'broker: a non-allowlisted URL (the Wikidata SPARQL endpoint) is rejected by the allowlist before any fetch');
  rejected = '';
  try { await K.brokerFetch('http://en.wikipedia.org/w/api.php?action=query'); } catch (e) { rejected = e.message; }
  check(rejected.includes('https'), 'broker: plain http is refused');
  rejected = '';
  try { await K.brokerFetch('https://en.wikipedia.org.evil.example/w/api.php'); } catch (e) { rejected = e.message; }
  check(rejected.includes('allowlist'), 'broker: a lookalike host is refused');

  const bigHead = loadKitchen(async () => jsonResp({}, { contentLength: K_limit_big() })).K;
  function K_limit_big() { return 999999; }
  rejected = '';
  try { await bigHead.brokerFetch('https://en.wikipedia.org/w/api.php?action=query&format=json'); } catch (e) { rejected = e.message; }
  check(rejected.includes('too large'), 'broker: a declared oversize response is refused by the size cap');

  const bigBody = loadKitchen(async () => jsonResp({}, { body: 'x'.repeat(300000) })).K;
  rejected = '';
  try { await bigBody.brokerFetch('https://en.wikipedia.org/w/api.php?action=query&format=json'); } catch (e) { rejected = e.message; }
  check(rejected.includes('too large'), 'broker: an actually oversize body is refused by the size cap');

  const wrongType = loadKitchen(async () => ({
    ok: true, status: 200,
    headers: { get: (n) => (n === 'content-type' ? 'text/html' : null) },
    text: async () => '<html></html>',
  })).K;
  rejected = '';
  try { await wrongType.brokerFetch('https://en.wikipedia.org/w/api.php?action=query&format=json'); } catch (e) { rejected = e.message; }
  check(rejected.includes('content-type'), 'broker: a non-JSON content-type is refused');

  check(K.stripHtml('<p>a</p><script>evil()</script> b &amp; c') === 'a b & c',
    'sanitization: HTML and script content are stripped to plain text');
}

/* ================= broker behavior: search, extract, cache, random ================= */
{
  const { K } = loadKitchen(mockFetch);
  fetchCalls = [];
  const found = await K.searchTopics('geometry', { origin: 'visitor' });
  check(found.length === 1 && found[0].title === 'Geometry' && found[0].description === 'Branch of mathematics'
    && found[0].source_url === 'https://en.wikipedia.org/wiki/Geometry',
    'broker: topic search returns normalized summaries with source URLs');
  const rec = await K.fetchIntro('Geometry', { origin: 'visitor-suggested' });
  check(rec.content === 'Geometry is a subject worth knowing.' && !rec.content.includes('steal')
    && rec.source_revision === '1234567' && rec.license === 'CC BY-SA 4.0'
    && rec.attribution.includes('Geometry') && rec.attribution.includes('1234567'),
    'broker: the extract is sanitized and carries revision, license and attribution');
  const callsAfterFirst = fetchCalls.length;
  const again = await K.fetchIntro('Geometry', { origin: 'visitor-suggested' });
  check(again.ingredient_id === rec.ingredient_id && fetchCalls.length === callsAfterFirst,
    'broker: a cache hit returns the stocked record and makes NO second fetch');
  check(K.listFridge().some((e) => e.ingredient_id === rec.ingredient_id) && K.listPantry().length === 0,
    'pantry: a fresh retrieval waits in the fridge, not the pantry');
  check(K.acceptIngredient(rec.ingredient_id, 'visitor') && K.listPantry().some((e) => e.ingredient_id === rec.ingredient_id),
    'pantry: the explicit accept action stocks it');
  const disc = await K.randomDiscovery({ origin: 'visitor' });
  check(disc && disc.title === 'Octopus' && disc.content_type === 'random_discovery',
    'broker: random discovery filters out list and disambiguation pages before stocking');
}

/* ================= visitor material ================= */
{
  const { K } = loadKitchen(mockFetch);
  const v = await K.stageVisitorMaterial('A note', 'Handed over text.', 'visitor');
  check(v.visitor_supplied === true && K.listPantry().length === 0
    && K.listFridge().some((e) => e.ingredient_id === v.ingredient_id),
    'visitor: supplied material is staged in the fridge, flagged, and NOT in the pantry');
  K.acceptIngredient(v.ingredient_id, 'visitor');
  const view = K.listPantry().find((e) => e.ingredient_id === v.ingredient_id);
  check(view && view.visitor_supplied === true && view.source.includes('visitor-supplied'),
    'visitor: after the explicit accept it is stocked, still marked visitor-supplied forever');
}

/* ================= procgen: determinism and sealing ================= */
{
  const { P } = loadKitchen(mockFetch);
  const need = ['arithmetic', 'algebra', 'geometry', 'logic', 'pattern', 'sequence', 'cross-domain'];
  check(need.every((c) => P.CATEGORIES.includes(c)),
    'procgen: covers arithmetic, algebra, geometry, logic, pattern, sequence and cross-domain');
  const a = P.generate('arithmetic', 42, 2), b = P.generate('arithmetic', 42, 2);
  check(JSON.stringify(a) === JSON.stringify(b),
    'procgen: same seed, same exercise, byte-identical');
  check(!('answer' in a) && !('expected_answer' in a) && a.answer_sealed === true
    && !JSON.stringify(a).includes('"answer":'),
    'procgen: the public face carries no answer field');
  const m = a.problem_statement.match(/Compute: (\d+) ([+\-*]) (\d+)/);
  const truth = m[2] === '+' ? +m[1] + +m[3] : m[2] === '-' ? +m[1] - +m[3] : +m[1] * +m[3];
  check(P.checkAnswer(a, truth) && !P.checkAnswer(a, truth + 1),
    'procgen: grading accepts the true answer and rejects a wrong one, without exposing it');
  const roundTripped = JSON.parse(JSON.stringify(a));
  check(!P.checkAnswer(roundTripped, truth) && P.gradeNote(roundTripped).includes('fails closed'),
    'procgen: a re-serialized exercise has no reachable answer and grading fails closed');
  const set1 = P.generateSet(7, 1), set2 = P.generateSet(7, 1);
  check(JSON.stringify(set1) === JSON.stringify(set2) && set1.length === P.CATEGORIES.length,
    'procgen: the generated set is deterministic and spans every category');
}

/* ================= cooking, eating, digestion ================= */
{
  const { K } = loadKitchen(mockFetch);
  const r1 = await K.fetchIntro('Geometry', { origin: 'visitor' });
  const r2 = await K.fetchIntro('Octopus', { origin: 'visitor' });
  K.acceptIngredient(r1.ingredient_id, 'visitor');
  K.acceptIngredient(r2.ingredient_id, 'visitor');
  const recipe = await K.cook([r1.ingredient_id, r2.ingredient_id], 'Test synthesis', 'visitor');
  const facts = recipe.resulting_packet.sections.established_facts;
  check(facts.length === 2 && facts[0].quote === r1.content && facts[0].attribution.includes('Geometry')
    && facts[0].trust_class === 'external_data',
    'cooking: established facts are the records quoted verbatim, attributed, marked external data');
  const inf = recipe.resulting_packet.sections.inferred_relationships;
  const spec = recipe.resulting_packet.sections.speculation;
  check(inf.items.length === 0 && spec.items.length === 0
    && inf.badge.includes('awaits model generation') && spec.badge.includes('awaits model generation'),
    'cooking: inference and speculation sections are separate, labeled scaffold, and hold no invented content');
  check(recipe.ingredient_ids.length === 2 && recipe.source_references[0].source_url.includes('wikipedia.org')
    && recipe.validation_status === 'unverified' && K.getRecipe(recipe.recipe_id).name === 'Test synthesis',
    'cooking: the recipe record carries ids, source references and validation status, and is revisitable');
  let rejected = '';
  try { await K.cook([r1.ingredient_id, r2.ingredient_id, r1.ingredient_id, r2.ingredient_id, r1.ingredient_id]); }
  catch (e) { rejected = e.message; }
  check(rejected.includes('between 1 and 4'), 'cooking: five ingredients are refused (the cap is four)');

  const eaten = K.eat(recipe.recipe_id, 'visitor');
  check(eaten.status === 'registered-awaiting-digestion' && eaten.note.includes('no automatic learning'),
    'eating: the packet is registered in a bounded processing record that claims no learning');

  let hookSaw = [];
  K.configure({ propose: (p) => hookSaw.push(p) });
  const made = K.digest(eaten.processing_id, [
    { kind: 'memory', key: 'geometry-intro', value: 'Geometry intro was read.' },
    { kind: 'topic_preference', key: 'geometry', value: 'more geometry, please' },
    { kind: 'question', key: 'octopus-arms', value: 'How do octopus arms coordinate?' },
    { kind: 'association', key: 'geometry-octopus', value: 'Radial symmetry links the two.' },
  ], 'visitor');
  check(made.length === 4 && made.every((p) => p.status === 'PROPOSED'),
    'digestion: every outcome lands as a PROPOSED proposal, none DECIDED');
  check(K.proposals().length === 4 && K.proposals().every((p) => p.status === 'PROPOSED')
    && hookSaw.length === 4,
    'digestion: proposals are recorded in the proposal store and routed through the PROPOSE hook');
  check(K.processingLog()[0].status === 'digested-proposals-pending',
    'digestion: the processing record advances to proposals-pending, never to decided');
}

/* ================= classifications and appetite ================= */
{
  const { K } = loadKitchen(mockFetch);
  const table = ['fruit', 'bread', 'vegetables', 'eggs', 'rice', 'spices', 'milk', 'cookies', 'coffee', 'water', 'soup'];
  check(table.every((k) => typeof K.FOOD_CLASSES[k] === 'string'),
    'classification: the full section 6.2 table is present as interface convention data');
  check(K.classify({ content_type: 'introductory_extract' }) === 'milk'
    && K.classify({ content_type: 'exercise', domain: 'algebra' }) === 'vegetables'
    && K.classify({ content_type: 'exercise', domain: 'logic' }) === 'coffee'
    && K.classify({ content_type: 'synthesis_packet' }) === 'soup',
    'classification: records map to their food labels by the documented rules');
  const ap = K.computeAppetite();
  check(ap.kind.includes('engineered state variable') && ap.score >= 0 && ap.score <= 100
    && ['settled', 'peckish for ideas', 'curious'].includes(ap.band),
    'appetite: an engineered variable on a settled-to-curious scale, with no distress band');
}

process.exit(check.finish() ? 0 : 1);
