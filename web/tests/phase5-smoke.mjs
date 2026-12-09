/* Phase 5 smoke battery: Crew E (PCHIE Integration), Cognitive
 * Integration, 2026-12-08.
 *
 * Covers, against the merged generation foundation (a stub bridge
 * implementing the engine.js generation contract, exactly as the gen
 * battery does):
 *  (a) strict selection parsing: only an exact offered registry id
 *      counts; prose, punctuation and unknown ids are NO selection;
 *  (b) live validation: an id that is not currently valid (jdvisit
 *      with no visitor present, door with no knock pending) is
 *      refused by validateModelSelection;
 *  (c) no-pack absence: with no pack bound the model path does not
 *      exist... no model_selection event, no behavior change, the
 *      scheduler's pick classes SCHEDULER_SELECTED as always;
 *  (d) a genuine model selection through a real deliberate cycle:
 *      journaled ENGINE_SELECTED with a GENERATE seal reference
 *      (event 34, seed and counter), provenance model, badge
 *      MODEL_INFERENCE, and the model's pick is the cycle's activity
 *      while the scheduler's own pick stays recorded as such;
 *  (e) unparseable model output: no selection, scheduler pick stands;
 *  (f) the rate bound: a second cycle inside the cooldown makes no
 *      attempt and journals the cooldown;
 *  (g) context assembly: DECIDED content only (pillar records,
 *      decided memories), budget explicit and respected, inclusion
 *      journaled as references in a gen_context event;
 *  (h) dream-to-wake full form: with a pack, the owed ponder runs as
 *      a GENERATE act on the dream's output, badged MODEL_INFERENCE,
 *      outcome journaled with the dream id cited; without a pack, the
 *      citation-only behavior stands and says so;
 *  (i) the hosted pack source: manifest and shards fetched through a
 *      MOCKED fetch (no live network), the real UrlSource and
 *      ShardPack from shards/loader.js verifying every shard, the
 *      assembled pack checked against the manifest and bound through
 *      the same memfs path as local files; a corrupted shard refuses
 *      the load and binds nothing.
 *
 * Run: node web/tests/phase5-smoke.mjs
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { loadApp, makeChecker, sleep, TESTS_DIR } from './harness.mjs';
import * as Loader from '../../shards/loader.js';

const check = makeChecker('phase5 smoke');
const lastX = (app, t) => { const l = app.xlogOf(t); return l[l.length - 1]; };

function makeStub(words) {
  const stub = {
    _state: 0, _idx: 0, _text: '', words: words || ['Hello', ' from', ' the stub model.'],
    calls: [], prompt: null, seed: null, memfs: {},
    genAvailable() { return true; },
    genMissingExports() { return []; },
    genState() { return this._state; },
    memfsAdd(name, bytes) { this.memfs[name] = bytes; return { ok: true, name, bytes: bytes.length }; },
    genInit(pack, tok) {
      this.calls.push(['genInit', pack, tok]);
      this._state = 1;
      return { ok: true, state: 1 };
    },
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
/* Keep the scheduler's own pick quick and harmless: everything but
 * the target is freshly done, and the rest clock just restarted. */
function engineerScheduler(ctx, winner) {
  ctx.lastRestEndAt = Date.now();
  ctx.lastDoneAt = {};
  ctx.ACTIVITY_REGISTRY.forEach((e) => { if (e.id !== winner) ctx.lastDoneAt[e.id] = Date.now(); });
}

/* ---- (a) strict parsing, and (b) live validation (pure paths) ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  const entries = [{ id: 'paint', room: 'art' }, { id: 'observe', room: 'living' }, { id: 'rest', room: 'living' }];
  check(ctx.parseModelSelection('paint', entries) === 'paint',
    'parse: an exact offered id is a selection');
  check(ctx.parseModelSelection('  observe\n', entries) === 'observe',
    'parse: surrounding whitespace is trimmed, the id itself must be exact');
  check(ctx.parseModelSelection('I choose paint.', entries) === null
    && ctx.parseModelSelection('paint please', entries) === null
    && ctx.parseModelSelection('Paint', entries) === null
    && ctx.parseModelSelection('dance', entries) === null
    && ctx.parseModelSelection('', entries) === null,
    'parse: prose, extra words, wrong case, an unknown id and empty output are all NO selection');
  check(ctx.serializeActivityOffer(entries) === 'paint|art\nobserve|living\nrest|living',
    'offer: the canonical serialization is one id|room line per entry, in order');
  const vJd = ctx.validateModelSelection('jdvisit', [{ id: 'jdvisit', room: 'living' }]);
  check(vJd.ok === false && /not in the room/.test(vJd.reason),
    'validate: jdvisit offered in a fixture but with no visitor present is refused (' + vJd.reason + ')');
  const vDoor = ctx.validateModelSelection('door', [{ id: 'door', room: 'living' }]);
  check(vDoor.ok === false && /no longer pending|not.*pending/.test(vDoor.reason),
    'validate: door with no knock pending is refused (' + vDoor.reason + ')');
  check(ctx.validateModelSelection('paint', entries).ok === true,
    'validate: a live registry id validates');
  check(ctx.validateModelSelection('dance', entries).ok === false,
    'validate: an id outside the offered set is refused');
}

/* ---- (c) no-pack absence of the path ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  engineerScheduler(ctx, 'observe');
  const attempt = await ctx.attemptModelSelection(ctx.ACTIVITY_REGISTRY, 1);
  check(attempt.attempted === false && attempt.reason === 'no generation pack bound',
    'no-pack: attemptModelSelection reports the path does not exist without a pack');
  check(app.xlogOf('model_selection').length === 0,
    'no-pack: no model_selection event is journaled at all');
  await ctx.deliberate('scheduler');
  const d = lastX(app, 'deliberate');
  check(!!d && d.data.originClass === 'SCHEDULER_SELECTED' && d.data.modelSelected === null
    && app.xlogOf('model_selection').length === 0,
    'no-pack: a deliberate cycle is purely the scheduler\u2019s, badged SCHEDULER_SELECTED, with no model path in sight');
}

/* ---- (d) a genuine model selection in a real cycle ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const stub = makeStub(['observe']);
  ctx.window.TensorBeingsEngine = stub;
  const bound = await ctx.genLoadLocalBytes(new Uint8Array([1]), new Uint8Array([2]), {});
  check(bound.ok && ctx.genReady() === true, 'selection: stub pack bound, generation ready');
  ctx.MODEL_SELECTION_COOLDOWN_MS = 0;
  engineerScheduler(ctx, 'rest');
  await ctx.deliberate('scheduler');
  const ms = lastX(app, 'model_selection');
  check(!!ms && ms.data.selected === 'observe' && ms.data.origin === 'engine'
    && ms.data.originClass === 'ENGINE_SELECTED' && ms.data.provenance === 'model'
    && ms.data.badge === 'MODEL_INFERENCE',
    'selection: a genuine model selection is journaled ENGINE_SELECTED, provenance model, badge MODEL_INFERENCE');
  check(!!ms && ms.data.genSealRef && ms.data.genSealRef.event === 34
    && ms.data.genSealRef.kind === 'GENERATE' && ms.data.genSealRef.seed === ms.data.seed
    && typeof ms.data.genSealRef.counter === 'number',
    'selection: the journal entry carries the GENERATE seal reference (event 34, seed and counter)');
  const d = lastX(app, 'deliberate');
  check(!!d && d.data.modelSelected === 'observe' && d.data.selected === 'observe'
    && d.data.originClass === 'SCHEDULER_SELECTED' && typeof d.data.schedulerSelected === 'string',
    'selection: the cycle executed the model\u2019s pick, the scheduler\u2019s own pick stays recorded as schedulerSelected, and the cycle event itself still classes SCHEDULER_SELECTED (never relabeled)');
  check(!!stub.prompt && stub.prompt.includes('observe|living') && stub.prompt.includes('paint|art')
    && stub.prompt.includes('Reply with exactly one activity id'),
    'selection: the model was offered the canonical registry serialization and the exact-id instruction');
  await app.flushJournal();
  check(app.journalOf('deliberate').some((e) => e.text.includes('ENGINE_SELECTED') && e.text.includes('GENERATE seal reference')),
    'selection: the page journal records the model selection with its seal reference');

  /* ---- (f) the rate bound ---- */
  ctx.MODEL_SELECTION_COOLDOWN_MS = 1000000000;
  engineerScheduler(ctx, 'observe');
  await ctx.deliberate('scheduler');
  const cd = lastX(app, 'model_selection');
  check(!!cd && cd.data.attempted === false && cd.data.reason === 'cooldown' && cd.data.selected === null,
    'cooldown: a cycle inside the cooldown makes no attempt and journals the bound; the scheduler pick stands');
  ctx.MODEL_SELECTION_COOLDOWN_MS = 0;
  ctx.lastModelSelectAt = 0;
}

/* ---- (e) unparseable output: no selection, scheduler stands ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const stub = makeStub(['I think I will ', 'observe', ' for a while.']);
  ctx.window.TensorBeingsEngine = stub;
  await ctx.genLoadLocalBytes(new Uint8Array([1]), new Uint8Array([2]), {});
  ctx.MODEL_SELECTION_COOLDOWN_MS = 0;
  engineerScheduler(ctx, 'observe');
  await ctx.deliberate('scheduler');
  const ms = lastX(app, 'model_selection');
  check(!!ms && ms.data.attempted === true && ms.data.selected === null
    && ms.data.reason === 'no exact registry id in the model output',
    'unparseable: prose containing an id is NO selection under strict parsing');
  const d = lastX(app, 'deliberate');
  check(!!d && d.data.modelSelected === null && d.data.selected === d.data.schedulerSelected,
    'unparseable: the scheduler\u2019s pick stands as the cycle\u2019s activity');
}

/* ---- (g) context assembly: decided only, budgeted, journaled ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  ctx.state.pillars.Preferences = 'Warm tensors and quiet corners';
  ctx.state.art.push({ id: 'art-p5', seed: 5, palette: { name: 'Test', colors: [] }, motif: 'grid',
    title: 'Phase Five Piece', grid: [], createdAt: new Date().toISOString(), origin: 'being-deliberate' });
  const c = ctx.buildGenContext('chat');
  check(c.pillarRefs.join(',') === 'Personality,Preferences,Mood' && c.text.includes('Warm tensors and quiet corners'),
    'context: the decided pillar records (Personality, Preferences, Mood) are included');
  check(c.memoryRefs.includes('artwork:art-p5') && c.text.includes('Phase Five Piece'),
    'context: a decided memory (an artwork the being actually made) is included by reference');
  check(c.withinBudget === true && c.chars <= c.charBudget && c.charBudget === ctx.GEN_CONTEXT_MAX_CHARS
    && c.memoryCount <= ctx.GEN_CONTEXT_MAX_MEMORIES && c.approxTokens === Math.ceil(c.chars / 4),
    'context: the budget is explicit (max chars, max memories) and respected, with the approximate token count stated');
  check(!/PROPOSED/.test(c.text),
    'context: no PROPOSED content is presented to the model as fact about itself');
  const ev = lastX(app, 'gen_context');
  check(!!ev && ev.data.purpose === 'chat' && ev.data.decidedOnly === true
    && Array.isArray(ev.data.memoryRefs) && ev.data.withinBudget === true,
    'context: the inclusion is journaled as references (pillars, memory refs, count, budget) in a gen_context event');
  const prompt = ctx.buildGenPrompt('hello');
  check(prompt.includes('Warm tensors and quiet corners') && prompt.includes('Phase Five Piece'),
    'context: the chat prompt is assembled from the same decided context');
}

/* ---- (h) dream-to-wake: full form with a pack, citation-only without ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const stub = makeStub(['The dream felt like ', 'rain on warm tensors.']);
  ctx.window.TensorBeingsEngine = stub;
  await ctx.genLoadLocalBytes(new Uint8Array([1]), new Uint8Array([2]), {});
  ctx.SLEEP_DURATION_MS = 3000; ctx.SLEEP_DREAM_AT_MS = 800; ctx.SLEEP_POLL_MS = 100; ctx.WAKE_BEAT_MS = 60;
  await ctx.startSleep('visitor', 4242);
  const dream = ctx.lastDream;
  check(!!dream, 'dream-ponder: a dream occurred during the sleep');
  const ev = lastX(app, 'dream_ponder_model');
  check(!!ev && ev.data.badge === 'MODEL_INFERENCE' && ev.data.provenance === 'model'
    && ev.data.dreamId === dream.id && ev.data.text === 'The dream felt like rain on warm tensors.'
    && ev.data.genSealRef && ev.data.genSealRef.event === 34,
    'dream-ponder: with a pack, the owed ponder ran as a GENERATE act on the dream\u2019s output, badged MODEL_INFERENCE, its outcome journaled with the dream id cited');
  check(!!dream.modelPonder && dream.modelPonder.text === 'The dream felt like rain on warm tensors.',
    'dream-ponder: the dream record carries the model ponder outcome');
  check(!!stub.prompt && stub.prompt.includes(dream.id),
    'dream-ponder: the generation prompt cites the dream by id and presents it as a dream');
  await app.flushJournal();
  check(app.journalOf('ponder').some((e) => e.text.includes('MODEL_INFERENCE') && e.text.includes(dream.id)),
    'dream-ponder: the page journal records the model ponder with its badge and the dream citation');
}
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  ctx.SLEEP_DURATION_MS = 3000; ctx.SLEEP_DREAM_AT_MS = 800; ctx.SLEEP_POLL_MS = 100; ctx.WAKE_BEAT_MS = 60;
  await ctx.startSleep('visitor', 777);
  const dream = ctx.lastDream;
  check(!!dream && dream.ponderedOnWaking === true,
    'dream-ponder (no pack): the citation path still runs: WAKE, then the ponder citing the dream');
  const ev = lastX(app, 'dream_ponder_model');
  check(!!ev && ev.data.ran === false && !dream.modelPonder,
    'dream-ponder (no pack): the model ponder is recorded as not run, and no model ponder is claimed');
  check(!app.xlogOf('dream_ponder_model').some((e) => e.data.badge === 'MODEL_INFERENCE'),
    'dream-ponder (no pack): nothing in the log claims MODEL_INFERENCE');
}

/* ---- (i) hosted pack via UrlSource, mocked fetch ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  /* A crafted 200-byte pack-shaped byte string: header fields where
   * the loader's header check reads them (tensor count at 32, the
   * generation u64 at 44, flags at 52), one shard covering it. */
  const packBytes = new Uint8Array(200);
  const dv = new DataView(packBytes.buffer);
  dv.setUint32(32, 1, true);
  dv.setBigUint64(44, 0x5ffe91cf6e137a3dn, true);
  dv.setUint32(52, 8, true);
  for (let i = 100; i < 200; i++) packBytes[i] = i & 0xff;
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const packSha = sha(packBytes);
  const manifest = {
    format: 'nq2-shard-manifest', version: 1, created_by: 'phase5 battery fixture',
    pack: { family: 'uniform', flags: 8, bits: 4, container_version: 3, block: 128,
      generation: '5ffe91cf6e137a3d', pack_bytes: 200, pack_sha256: packSha,
      body_offset: 0, tensor_count: 1, total_weights: 0, total_groups: 0 },
    policy: { target_bytes: 200, max_bytes: 200 },
    shards: [{ id: 0, file: '5ffe91cf6e137a3d-s0000.nq2s', pack_offset: 0, bytes: 200, sha256: packSha }],
    tensors: [{ index: 0, name: 'fixture', rows: 1, cols: 1, groups_per_row: 1,
      codes: { pack_offset: 100, bytes: 50, fragments: [{ shard: 0, shard_offset: 100, bytes: 50 }] },
      scales: { pack_offset: 150, bytes: 50, fragments: [{ shard: 0, shard_offset: 150, bytes: 50 }] } }],
    signature: null,
  };
  let corrupt = false;
  const mockFetch = async (url) => {
    if (url.endsWith('.manifest.json'))
      return { ok: true, status: 200, json: async () => manifest,
        arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(manifest)).buffer };
    if (url.endsWith('.nq2s')) {
      const bytes = corrupt ? packBytes.map((b, i) => (i === 120 ? b ^ 0xff : b)) : packBytes;
      return { ok: true, status: 200, arrayBuffer: async () => bytes.slice().buffer };
    }
    return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const stub = makeStub(['hosted']);
  ctx.window.TensorBeingsEngine = stub;
  ctx.genLoaderModule = Loader;
  ctx.fetch = mockFetch;
  const prevFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    const r = await ctx.genLoadHosted(new Uint8Array([7, 7]), { expectedPackSha256: packSha });
    check(r.ok === true && ctx.genReady() === true,
      'hosted: the hosted source loads through the mocked fetch and binds the pack');
    check(!!stub.memfs['being-pack.nq2'] && Buffer.from(stub.memfs['being-pack.nq2']).equals(Buffer.from(packBytes)),
      'hosted: the bytes fed into engine memfs are exactly the verified, reassembled pack');
    const ev = lastX(app, 'gen_hosted_load');
    check(!!ev && ev.data.ok === true && ev.data.shards === 1 && ev.data.packSha256 === packSha
      && /hosted release/.test(ctx.genPack.source),
      'hosted: the load is journaled with the shard count and the pack SHA-256, sourced as the hosted release');
    /* Corruption: one flipped byte in the shard must refuse all. */
    ctx.genPack = { bound: false, packName: null, tokName: null, source: null };
    corrupt = true;
    const r2 = await ctx.genLoadHosted(new Uint8Array([7, 7]), { expectedPackSha256: packSha });
    check(r2.ok === false && ctx.genPack.bound === false && /hosted pack load failed/.test(r2.error || ''),
      'hosted: a corrupted shard is refused by the loader\u2019s SHA verification and binds nothing (' + (r2.error || '') + ')');
    const noTok = await ctx.genLoadHosted(new Uint8Array(0), { expectedPackSha256: packSha });
    check(noTok.ok === false && /no tokenizer/.test(noTok.error || ''),
      'hosted: without locally supplied tokenizer bytes the flow refuses and says why (the release carries no tokenizer)');
  } finally {
    globalThis.fetch = prevFetch;
  }
}

process.exit(check.finish() ? 0 : 1);
