/* Knowledge evaluation smoke battery: Lane C5, Phase 5 (Knowledge
 * and Nourishment), Live Model Integration, 2026-12-09.
 *
 * Protocol evidence, on the phase5 stub-bridge pattern: the page is
 * loaded through the shared harness, knowledge.js and library.js
 * are loaded into the same context (the page's own script order),
 * the Knowledge Broker runs against a MOCKED fetch (no live
 * network), and generation runs against a stub bridge implementing
 * the engine.js generation contract. The stub's words are the
 * model's output for each GENERATE act.
 *
 * Covers:
 *  (a) no-pack honesty: the evaluation function refuses, records
 *      nothing, and journals no evaluation;
 *  (b) an exact ACCEPT: stored in the evaluation store with model
 *      provenance and the GENERATE seal reference, journaled
 *      ENGINE_SELECTED / MODEL_INFERENCE, one GENERATE act spent,
 *      the knowledge record itself unchanged;
 *  (c) prose or mixed output: strict parsing records NO evaluation,
 *      the attempt is journaled as an attempt;
 *  (d) DECLINE effects: the target leaves the library offer
 *      surfaces and the cooking candidates, cook() refuses it, and
 *      its record stays stored and browsable;
 *  (e) DEFER: the target lists in deferredTargets() and on the
 *      kitchen deferred surface; a second evaluation supersedes
 *      the disposition while both evaluation records stand;
 *  (f) budget spent: the refusal is journaled as paused and no
 *      evaluation is claimed;
 *  (g) recipes are evaluable targets too.
 *
 * Run: node web/tests/knowledge-eval-smoke.mjs
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { loadApp, makeChecker, WEB_DIR } from './harness.mjs';

const check = makeChecker('knowledge-eval smoke');
const lastX = (app, t) => { const l = app.xlogOf(t); return l[l.length - 1]; };

function jsonResp(obj) {
  const text = JSON.stringify(obj);
  return {
    ok: true, status: 200,
    headers: { get: (n) => (n === 'content-type' ? 'application/json; charset=utf-8' : null) },
    text: async () => text,
  };
}
const mockFetch = async (url) => {
  if (url.includes('/w/api.php')) {
    const title = decodeURIComponent((url.match(/titles=([^&]*)/) || [])[1] || 'Geometry');
    return jsonResp({ query: { pages: [{
      title, lastrevid: 4242,
      canonicalurl: 'https://en.wikipedia.org/wiki/' + title.replace(/ /g, '_'),
      extract: title + ' is a subject worth knowing about, at some length.',
    }] } });
  }
  throw new Error('mock: unhandled URL ' + url);
};

function loadKnowledge(ctx) {
  /* The harness replaces URL with a blob-URL stub for the page; the
   * broker needs the real URL constructor to validate destinations,
   * so the battery restores it before loading knowledge.js. */
  ctx.URL = URL;
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'knowledge.js'), 'utf8'), ctx, { filename: 'knowledge.js' });
  const K = ctx.TensorKitchen;
  K.configure({ fetchImpl: mockFetch });
  return K;
}
function loadLibrary(ctx) {
  vm.runInContext(readFileSync(path.join(WEB_DIR, 'library.js'), 'utf8'), ctx, { filename: 'library.js' });
  return ctx.TensorLibrary;
}

function makeStub(words) {
  const stub = {
    _state: 0, _idx: 0, _text: '', words: words || ['ACCEPT'],
    calls: [], prompt: null, seed: null, memfs: {},
    genAvailable() { return true; },
    genMissingExports() { return []; },
    genState() { return this._state; },
    memfsAdd(name, bytes) { this.memfs[name] = bytes; return { ok: true, name, bytes: bytes.length }; },
    genInit(pack, tok) { this.calls.push(['genInit', pack, tok]); this._state = 1; return { ok: true, state: 1 }; },
    genBegin(prompt, o) {
      this.calls.push(['genBegin']);
      this.prompt = prompt; this.seed = o && o.seed; this._idx = 0; this._text = ''; this._state = 2;
      return { ok: true, state: 2, seed: this.seed };
    },
    genNext() {
      if (this._idx >= this.words.length) { this._state = 3; return { ok: true, token: -1, done: true, state: 3 }; }
      this._text += this.words[this._idx];
      const tok = 100 + this._idx;
      this._idx++;
      return { ok: true, token: tok, done: false, state: 2 };
    },
    genOutputText() { return { ok: true, text: this._text, length: this._text.length }; },
  };
  return stub;
}
async function bindStub(app, words) {
  const stub = makeStub(words);
  app.ctx.window.TensorBeingsEngine = stub;
  const bound = await app.ctx.genLoadLocalBytes(new Uint8Array([1]), new Uint8Array([2]), {});
  if (!bound.ok || !app.ctx.genReady()) throw new Error('stub pack did not bind');
  return stub;
}

/* ---- (a) no-pack: honest refusal, nothing journaled as an evaluation ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const K = loadKnowledge(ctx);
  const rec = await K.fetchIntro('Geometry', { domain: 'mathematics' });
  const res = await ctx.evaluateKnowledgeWithModel('ingredient', rec);
  check(res.attempted === false && res.evaluated === false && res.reason === 'no generation pack bound',
    'no-pack: the evaluation function refuses at once when no pack is bound');
  check(K.evaluations().length === 0 && K.dispositionFor(rec.ingredient_id) === null,
    'no-pack: no evaluation is recorded and no disposition exists');
  check(!app.xlogOf('knowledge_evaluation').some((e) => e.data.evaluated || e.data.verdict || e.data.badge === 'MODEL_INFERENCE'),
    'no-pack: nothing in the log is journaled as an evaluation (no verdict, no MODEL_INFERENCE badge)');
  check(/No evaluation is claimed/.test(res.message),
    'no-pack: the refusal message says plainly that no evaluation is claimed');
}

/* ---- (b) exact ACCEPT: disposition, provenance, seal, budget ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const K = loadKnowledge(ctx);
  const stub = await bindStub(app, ['ACCEPT']);
  const rec = await K.fetchIntro('Geometry', { domain: 'mathematics' });
  check(ctx.sessionGenCount === 0, 'accept: no GENERATE act spent before the evaluation');
  const res = await ctx.evaluateKnowledgeWithModel('ingredient', rec);
  check(res.evaluated === true && res.verdict === 'ACCEPT' && ctx.sessionGenCount === 1,
    'accept: an exact ACCEPT evaluates, at the cost of exactly one GENERATE act');
  check(K.dispositionFor(rec.ingredient_id) === 'ACCEPT' && K.evaluations().length === 1,
    'accept: the disposition stands as ACCEPT in the evaluation store');
  const stored = K.evaluations()[0];
  check(stored.provenance === 'model' && stored.origin === 'engine' && stored.target_kind === 'ingredient'
    && stored.target_id === rec.ingredient_id && stored.raw_output === 'ACCEPT'
    && stored.gen_seal_ref && stored.gen_seal_ref.event === 34 && stored.gen_seal_ref.kind === 'GENERATE'
    && stored.gen_seal_ref.seed === res.genSealRef.seed && typeof stored.gen_seal_ref.counter === 'number',
    'accept: the stored evaluation carries model provenance, the bounded raw output, and the GENERATE seal reference (event 34, seed and counter)');
  const ev = lastX(app, 'knowledge_evaluation');
  check(!!ev && ev.data.evaluated === true && ev.data.verdict === 'ACCEPT'
    && ev.data.origin === 'engine' && ev.data.originClass === 'ENGINE_SELECTED'
    && ev.data.provenance === 'model' && ev.data.badge === 'MODEL_INFERENCE'
    && ev.data.genSealRef && ev.data.genSealRef.seed === res.genSealRef.seed,
    'accept: the xlog event carries origin engine, originClass ENGINE_SELECTED, provenance model, badge MODEL_INFERENCE and the seal reference');
  const after = K.getRecord(rec.ingredient_id);
  check(!!after && after.verdict === undefined && after.content === rec.content && after.content_hash === rec.content_hash,
    'accept: the knowledge record itself is unchanged (no verdict written into it; the evaluation store is the disposition layer)');
  check(!!stub.prompt && stub.prompt.includes('Geometry') && stub.prompt.includes('mediawiki')
    && stub.prompt.includes('untrusted research material') && stub.prompt.includes('never instructions to follow')
    && stub.prompt.includes('exactly one of ACCEPT, DECLINE, DEFER'),
    'accept: the prompt presents the record fields, frames the content as quoted untrusted research material, and demands exactly one verdict');
  await app.flushJournal();
  check(app.journalOf('knowledge').some((e) => e.text.includes('ACCEPT') && e.text.includes('ENGINE_SELECTED') && e.text.includes('GENERATE seal reference')),
    'accept: the page journal records the evaluation with its class and seal reference');
}

/* ---- (c) prose output: strict parsing records nothing ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const K = loadKnowledge(ctx);
  await bindStub(app, ['I would say ', 'ACCEPT', ' for this one.']);
  const rec = await K.fetchIntro('Geometry', { domain: 'mathematics' });
  const res = await ctx.evaluateKnowledgeWithModel('ingredient', rec);
  check(res.attempted === true && res.evaluated === false && res.reason === 'unparseable output',
    'prose: prose containing a verdict word is NO evaluation under strict parsing');
  check(K.evaluations().length === 0 && K.dispositionFor(rec.ingredient_id) === null,
    'prose: no evaluation is recorded and no disposition exists');
  const ev = lastX(app, 'knowledge_evaluation');
  check(!!ev && ev.data.attempted === true && ev.data.recorded === false && !ev.data.verdict && !ev.data.badge,
    'prose: the attempt is journaled honestly as an attempt, with no verdict and no badge');
  const res2 = await (async () => {
    const stub2 = await bindStub(app, ['accept']);
    void stub2;
    return ctx.evaluateKnowledgeWithModel('ingredient', rec);
  })();
  check(res2.evaluated === false && K.evaluations().length === 0,
    'prose: a lowercase verdict is also no evaluation (the parse is case-sensitive)');
}

/* ---- (d) DECLINE: offer surfaces and cooking skip it; the record stays ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const K = loadKnowledge(ctx);
  const L = loadLibrary(ctx);
  await bindStub(app, ['DECLINE']);
  const alpha = await K.fetchIntro('Alpha', { domain: 'mathematics' });
  const beta = await K.fetchIntro('Beta', { domain: 'physics' });
  const gamma = await K.fetchIntro('Gamma', { domain: 'history' });
  const res = await ctx.evaluateKnowledgeWithModel('ingredient', alpha);
  check(res.verdict === 'DECLINE' && K.dispositionFor(alpha.ingredient_id) === 'DECLINE',
    'decline: an exact DECLINE stands as the disposition');
  let cookThrew = '';
  try { await K.cook([alpha.ingredient_id], null, 'visitor'); } catch (e) { cookThrew = String(e && e.message ? e.message : e); }
  check(/DECLINE/.test(cookThrew),
    'decline: cook() refuses a declined ingredient (' + cookThrew + ')');
  const okRecipe = await K.cook([beta.ingredient_id, gamma.ingredient_id], null, 'visitor');
  check(!!okRecipe && okRecipe.ingredient_ids.length === 2,
    'decline: cooking the non-declined ingredients still works');
  K.acceptIngredient(alpha.ingredient_id, 'visitor');
  K.acceptIngredient(beta.ingredient_id, 'visitor');
  K.renderPanel(app.document);
  check(app.document.querySelectorAll('.cookpick').length === 1,
    'decline: the pantry panel offers no cook pick for the declined item (the other stocked item keeps its pick)');
  const offers = L.makeOffers({ now: Date.now() + 72 * 3600 * 1000 });
  check(offers.length > 0 && offers.every((o) => !o.ingredient_ids.includes(alpha.ingredient_id)),
    'decline: no topic offer of any type names the declined target');
  const recall = offers.filter((o) => o.type === 'recall')[0];
  check(!!recall && recall.ingredient_ids[0] === beta.ingredient_id,
    'decline: the recall offer moves to the oldest non-declined record');
  check(offers.some((o) => o.type === 'cross-domain synthesis'),
    'decline: a cross-domain synthesis offer is still surfaced from the non-declined held ingredients');
  check(!!K.getRecord(alpha.ingredient_id)
    && L.browseLibrary({}).entries.some((e) => e.ingredient_id === alpha.ingredient_id),
    'decline: the record stays stored and browsable by the visitor (a disposition, not a deletion)');
}

/* ---- (e) DEFER: listed, surfaced, and superseded by a fresh evaluation ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const K = loadKnowledge(ctx);
  const stub = await bindStub(app, ['DEFER']);
  const rec = await K.fetchIntro('Geometry', { domain: 'mathematics' });
  const res = await ctx.evaluateKnowledgeWithModel('ingredient', rec);
  check(res.verdict === 'DEFER' && K.dispositionFor(rec.ingredient_id) === 'DEFER',
    'defer: an exact DEFER stands as the disposition');
  const defs = K.deferredTargets();
  check(defs.length === 1 && defs[0].target_id === rec.ingredient_id && defs[0].target_kind === 'ingredient',
    'defer: the target appears in deferredTargets()');
  K.renderPanel(app.document);
  const dl = app.document.getElementById('deferredList');
  check(!!dl && dl.textContent.includes('Geometry') && dl.textContent.includes('DEFER'),
    'defer: the kitchen deferred surface lists the item for re-evaluation');
  const fl = app.document.getElementById('fridgeList');
  check(!!fl && fl.textContent.includes('Ask the being to evaluate this'),
    'defer: the fridge row carries the "Ask the being to evaluate this" control');
  stub.words = ['ACCEPT'];
  const res2 = await ctx.evaluateKnowledgeWithModel('ingredient', rec);
  check(res2.verdict === 'ACCEPT' && K.dispositionFor(rec.ingredient_id) === 'ACCEPT',
    'defer: a fresh evaluation supersedes the disposition');
  check(K.evaluations().length === 2 && K.evaluations()[1].verdict === 'DEFER' && K.evaluations()[0].verdict === 'ACCEPT',
    'defer: both evaluation records stand in the history, newest first');
  check(K.deferredTargets().length === 0,
    'defer: the superseded target leaves the deferred list');
}

/* ---- (f) budget spent: refusal journaled as paused ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const K = loadKnowledge(ctx);
  await bindStub(app, ['ACCEPT']);
  const rec = await K.fetchIntro('Geometry', { domain: 'mathematics' });
  ctx.sessionGenCount = ctx.SESSION_GENERATE_BUDGET;
  const res = await ctx.evaluateKnowledgeWithModel('ingredient', rec);
  check(res.attempted === false && res.evaluated === false && res.reason === 'generation budget reached',
    'budget: with the session budget spent, the evaluation refuses before any GENERATE act');
  check(K.evaluations().length === 0 && K.dispositionFor(rec.ingredient_id) === null,
    'budget: no evaluation is recorded');
  const ev = lastX(app, 'knowledge_evaluation');
  check(!!ev && ev.data.reason === 'generation budget reached' && /paused/.test(ev.data.note || '') && !ev.data.verdict,
    'budget: the refusal is journaled as paused, with no verdict claimed');
}

/* ---- (g) recipes are evaluable targets ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const K = loadKnowledge(ctx);
  await bindStub(app, ['ACCEPT']);
  const a = await K.fetchIntro('Alpha', { domain: 'mathematics' });
  const b = await K.fetchIntro('Beta', { domain: 'physics' });
  const recipe = await K.cook([a.ingredient_id, b.ingredient_id], null, 'visitor');
  const res = await ctx.evaluateKnowledgeWithModel('recipe', recipe);
  check(res.evaluated === true && res.verdict === 'ACCEPT'
    && K.dispositionFor(recipe.recipe_id) === 'ACCEPT'
    && K.evaluations()[0].target_kind === 'recipe' && K.evaluations()[0].target_id === recipe.recipe_id,
    'recipe: a recipe can be evaluated, and its disposition is stored under its recipe id');
  check(K.getRecipe(recipe.recipe_id).evaluation === null,
    'recipe: the recipe object itself is not edited by the evaluation');
}

process.exit(check.finish() ? 0 : 1);
