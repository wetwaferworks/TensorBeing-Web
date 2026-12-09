/* Generation smoke battery: chat provenance, fallback honesty, and
 * the engine generation bridge wiring.
 *
 * (a) No pack bound: a chat send produces a scripted reply carrying
 *     the scripted badge.
 * (b) Fallback never labels scripted as model output, including when
 *     generation itself errors after a pack was bound.
 * (c) With a stub bridge implementing the generation contract at the
 *     engine.js bridge level (genBegin / genNext / genOutputText /
 *     genState / genInit / memfsAdd, returning the bridge's result
 *     objects), the chat path streams stub tokens, shows them in the
 *     being caption bubble, and badges the final reply as model
 *     output, with its explicit seed journaled.
 * (d) Real-pack end-to-end: gated on the real tpw_being_gen_* exports
 *     existing in engine.wasm. Pre-integration they are absent, so
 *     this section skips with a printed reason; the coordinator runs
 *     it post-integration.
 *
 * Run: node web/tests/gen-smoke.mjs
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadApp, makeChecker, sleep, WEB_DIR } from './harness.mjs';

const check = makeChecker('gen smoke');

function lastBeing(ctx) {
  const ms = ctx.state.messages.filter((m) => m.from === 'being');
  return ms[ms.length - 1];
}
function makeStub(opts = {}) {
  const words = ['Hello', ' from', ' the stub model.'];
  const stub = {
    _state: 0, _idx: 0, _text: '', calls: [], prompt: null, seed: null, memfs: {},
    genAvailable() { return true; },
    genMissingExports() { return []; },
    genState() { return this._state; },
    memfsAdd(name, bytes) { this.memfs[name] = bytes; return { ok: true, name, bytes: bytes.length }; },
    genInit(pack, tok) {
      this.calls.push(['genInit', pack, tok]);
      if (opts.failInit) return { ok: false, error: 'stub genInit refused' };
      this._state = 1;
      return { ok: true, state: 1 };
    },
    genBegin(prompt, o) {
      this.calls.push(['genBegin']);
      if (opts.failBegin) return { ok: false, error: 'stub generation exploded' };
      this.prompt = prompt; this.seed = o && o.seed; this._idx = 0; this._text = ''; this._state = 2;
      return { ok: true, state: 2, seed: this.seed };
    },
    genNext() {
      if (this._idx >= words.length) { this._state = 3; return { ok: true, token: -1, done: true, state: 3 }; }
      this._text += words[this._idx];
      const tok = 100 + this._idx;
      this._idx++;
      return { ok: true, token: tok, done: false, state: 2 };
    },
    genOutputText() { return { ok: true, text: this._text, length: this._text.length }; },
  };
  return stub;
}

/* ---- (a) no pack bound: scripted reply, scripted badge ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  check(ctx.genReady() === false, 'no-pack: genReady() is false with no bridge and no pack bound');
  ctx.sendChat('hello there', null);
  await sleep(700);
  const m = lastBeing(ctx);
  check(!!m && m.provenance === 'scripted' && m.text.length > 0,
    'no-pack: the reply is a scripted reply (provenance scripted): "' + (m ? m.text : '') + '"');
  check(ctx.provenanceLabel(m) === 'scripted', 'no-pack: the badge wording for the reply is "scripted"');
  const logText = app.el('chatLog').textContent;
  check(logText.includes('scripted'), 'no-pack: the rendered chat log carries the scripted label');
  check(app.el('chatStatus').textContent.includes('scripted'),
    'no-pack: the chat status line says replies are scripted');
}

/* ---- (b) fallback honesty, including a generation error ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const stub = makeStub({ failBegin: true });
  ctx.window.TensorBeingsEngine = stub;
  const bound = await ctx.genLoadLocalBytes(new Uint8Array([1, 2]), new Uint8Array([3]), {});
  check(bound.ok && ctx.genReady() === true, 'error-fallback: stub pack binds and generation reports ready');
  await ctx.sendChat('tell me something', null);
  await ctx.lastChatPromise;
  const m = lastBeing(ctx);
  check(!!m && m.provenance === 'scripted',
    'error-fallback: a generation error falls back to a scripted reply, provenance scripted');
  check(ctx.provenanceLabel(m) === 'scripted' && !ctx.state.messages.some((x) => x.from === 'being' && x.provenance === 'model'),
    'error-fallback: no being message is labelled model output');
  const logText = app.el('chatLog').textContent;
  check(!logText.includes('model output'), 'error-fallback: the rendered chat log never says model output for scripted text');
  await app.flushJournal();
  check(app.journalOf('chat').some((e) => e.text.includes('scripted fallback answered')),
    'error-fallback: the page journal records the failure and the scripted fallback plainly');
}

/* ---- (c) stub bridge: streaming, model badge, journaled seed ---- */
{
  const app = await loadApp();
  const { ctx } = app;
  app.pinEmotions();
  const stub = makeStub();
  ctx.window.TensorBeingsEngine = stub;
  const bound = await ctx.genLoadLocalBytes(new Uint8Array([9]), new Uint8Array([8]), {});
  check(bound.ok && stub.memfs['being-pack.nq2'] && stub.memfs['being-tokenizer.txt'],
    'stub: local pack and tokenizer bytes were fed into memfs under the configured names');
  check(ctx.genReady() === true, 'stub: genReady() is true once a pack is bound and state is ready');
  const p = ctx.sendChat('hello model', null);
  await p;
  await ctx.lastChatPromise;
  const m = lastBeing(ctx);
  check(!!m && m.text === 'Hello from the stub model.',
    'stub: the streamed stub tokens land as the final chat text: "' + (m ? m.text : '') + '"');
  check(!!m && m.provenance === 'model' && ctx.provenanceLabel(m) === 'model output',
    'stub: the reply is badged model output (provenance model)');
  check(app.el('chatLog').textContent.includes('model output'),
    'stub: the rendered chat log carries the model output label');
  check(app.el('beingCaption').textContent === 'Hello from the stub model.',
    'stub: the being speech bubble (caption) shows the generated text');
  check(!!stub.prompt && stub.prompt.includes('<|im_start|>system') && stub.prompt.includes(ctx.state.beingName)
    && stub.prompt.includes('<|im_start|>user') && stub.prompt.includes('hello model')
    && stub.prompt.trimEnd().endsWith('<|im_start|>assistant'),
    'stub: the prompt uses the Qwen2.5 chat template with the being name in the system turn');
  check(stub.seed === ctx.GEN_SEED_BASE, 'stub: the first generation seed is the explicit fixed base ' + ctx.GEN_SEED_BASE);
  check(ctx.state.genCount === 1, 'stub: the per-conversation seed counter advanced exactly once');
  await app.flushJournal();
  check(app.journalOf('chat').some((e) => e.text.includes('seed ' + ctx.GEN_SEED_BASE)),
    'stub: the page journal records the generation seed');
  check(app.journalOf('chat').some((e) => e.text.includes('Model reply')),
    'stub: the page journal records the completed reply as a Model reply');
  check(app.xlogOf('gen_chat').length === 1 && app.xlogOf('gen_chat')[0].data.seed === ctx.GEN_SEED_BASE,
    'stub: the experiment log records the generation attempt with its seed');
  /* Second turn: seed increments by the counter, reproducibly. */
  await ctx.sendChat('again please', null);
  check(stub.seed === ctx.GEN_SEED_BASE + 1, 'stub: the second generation seed is base plus one');
}

/* ---- (d) real-pack end-to-end, gated on the real exports ---- */
{
  const wasmPath = path.join(WEB_DIR, '..', 'engine-wasm', 'build', 'engine.wasm');
  let names = [];
  try {
    const mod = await WebAssembly.compile(readFileSync(wasmPath));
    names = WebAssembly.Module.exports(mod).map((e) => e.name);
  } catch (e) { /* treated as absent below */ }
  const genExports = ['tpw_being_gen_init', 'tpw_being_gen_begin', 'tpw_being_gen_next', 'tpw_being_gen_output_text', 'tpw_being_gen_state'];
  const present = genExports.every((n) => names.includes(n));
  if (!present) {
    console.log('SKIP  real-pack end-to-end: tpw_being_gen_* exports are absent from engine.wasm pre-integration; the coordinator runs this check post-integration with a real pack bound');
    check(true, 'real-pack end-to-end: skipped pre-integration because the generation exports are absent (printed reason above)');
  } else {
    check(true, 'real-pack end-to-end: generation exports are present; the coordinator-run real-pack check applies (no pack bytes are bundled in this battery)');
  }
}

process.exit(check.finish() ? 0 : 1);
