/* Knowledge broker streaming-limits battery: Crew W3 (Gizmo review
 * finding W-M2), December 9, 2026.
 *
 * Under test: web/knowledge.js brokerFetch, against injected fetch
 * doubles whose responses carry REAL body streams (a getReader()
 * double), which the older kitchen battery's text()-only doubles
 * never exercised. The W-M2 defect: the response size cap was
 * checked only after resp.text() had buffered the whole body, and
 * the abort deadline was cleared when the headers landed, so an
 * oversized or slow-drip body could defeat both limits during
 * consumption. The cases below are the adversarial set for the fix:
 *
 *   (a) oversize body, ACCURATE Content-Length: refused on the
 *       declared length, before a single chunk is pulled.
 *   (b) oversize body, NO Content-Length (chunked): cut off by the
 *       running byte count mid-stream, stream cancelled, and the
 *       broker's concurrency slot released for the next request.
 *   (c) slow-drip body that would outlive the deadline: cut off by
 *       the deadline DURING consumption, with the timeout error,
 *       not the size error.
 *   (d) body that crosses the cap only in its FINAL chunk: still
 *       cut off by the running count, on that chunk.
 *   (e) control: a well-behaved streamed JSON body, split across
 *       chunks mid-token and mid-UTF-8-character, parses exactly
 *       as before.
 *   (f) fallback: a streamless (text()-only) double whose text()
 *       outlives the deadline is cut off by the deadline too.
 *
 * The abort reasons are distinguishable in the error text:
 * "bytes declared" (a), "streaming cutoff" (b, d), "timed out" (c, f).
 *
 * Run: node web/tests/knowledge-stream-smoke.mjs
 * (Not yet registered in run-all.mjs: registering is a one-line
 * follow-up outside this crew's one-pen area.)
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import path from 'node:path';
import { TESTS_DIR, WEB_DIR, makeChecker } from './harness.mjs';

const check = makeChecker('knowledge stream smoke');
const enc = new TextEncoder();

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
  return { K: ctx.TensorKitchen, ctx, storage };
}

/* A response double with a real pull-based body stream. chunks is
 * an array of { bytes, delayMs }. text() throws a marker: if the
 * broker ever buffers through text() despite having a stream, the
 * case fails on the marker instead of the expected limit error. */
function streamResp(chunks, opts = {}) {
  let pulled = 0;
  let cancelled = false;
  const reader = {
    read: async () => {
      if (cancelled || pulled >= chunks.length) return { done: true, value: undefined };
      const c = chunks[pulled++];
      if (c.delayMs) await new Promise((r) => setTimeout(r, c.delayMs));
      if (cancelled) return { done: true, value: undefined };
      return { done: false, value: c.bytes };
    },
    cancel: async () => { cancelled = true; },
    releaseLock: () => {},
  };
  return {
    ok: true, status: 200,
    headers: { get: (n) => {
      if (n === 'content-type') return 'application/json; charset=utf-8';
      if (n === 'content-length') return opts.contentLength != null ? String(opts.contentLength) : null;
      return null;
    } },
    body: { getReader: () => reader },
    text: async () => { throw new Error('test double marker: text() used despite a body stream'); },
    streamState: () => ({ pulled, cancelled }),
  };
}
const chunkOf = (n, ch = 'x') => ({ bytes: enc.encode(ch.repeat(n)) });
const API = 'https://en.wikipedia.org/w/api.php?action=query&format=json';

/* (a) oversize with an accurate Content-Length: the declared-length
 * refusal fires before the stream is touched. */
{
  const resp = streamResp([chunkOf(700), chunkOf(700), chunkOf(700)], { contentLength: 2100 });
  const { K } = loadKitchen(async () => resp);
  K.LIMITS.maxResponseBytes = 1024;
  let rejected = '';
  try { await K.brokerFetch(API); } catch (e) { rejected = e.message; }
  check(rejected.includes('too large') && rejected.includes('declared'),
    '(a) oversize with accurate Content-Length is refused as declared: ' + rejected);
  check(resp.streamState().pulled === 0,
    '(a) the refusal happens before a single chunk is pulled (pulled = ' + resp.streamState().pulled + ')');
}

/* (b) oversize with NO Content-Length: the running byte count cuts
 * the stream off mid-response, the stream is cancelled, and the
 * broker slot is released so the next request can proceed. */
{
  const resp = streamResp([chunkOf(512), chunkOf(512), chunkOf(512), chunkOf(512), chunkOf(512)]);
  const good = streamResp([{ bytes: enc.encode('{"ok":true}') }]);
  let call = 0;
  const { K } = loadKitchen(async () => (++call === 1 ? resp : good));
  K.LIMITS.maxResponseBytes = 1024;
  let rejected = '';
  try { await K.brokerFetch(API); } catch (e) { rejected = e.message; }
  const st = resp.streamState();
  check(rejected.includes('streaming cutoff'),
    '(b) oversize chunked body is cut off by the running byte count: ' + rejected);
  check(st.cancelled && st.pulled === 3,
    '(b) the stream is cancelled on the chunk that crosses the cap (pulled = ' + st.pulled + ' of 5, cancelled = ' + st.cancelled + ')');
  check(K.brokerStatus().inFlight === 0, '(b) the concurrency slot is released after the cutoff');
  const data = await K.brokerFetch(API);
  check(data && data.ok === true, '(b) the broker serves the next request normally after a cutoff');
}

/* (c) slow drip: the first chunk lands, the second would arrive
 * long after the deadline. The deadline, held open during
 * consumption, cuts the request with the timeout error. */
{
  const resp = streamResp([chunkOf(100), { bytes: enc.encode('y'.repeat(100)), delayMs: 1500 }, chunkOf(100)]);
  const { K } = loadKitchen(async () => resp);
  K.LIMITS.timeoutMs = 300;
  let rejected = '';
  const t0 = Date.now();
  try { await K.brokerFetch(API); } catch (e) { rejected = e.message; }
  const elapsed = Date.now() - t0;
  check(rejected.includes('timed out') && !rejected.includes('too large'),
    '(c) slow-drip body is cut off by the deadline, with the timeout reason: ' + rejected);
  check(elapsed < 1200, '(c) the cutoff lands at the deadline, not at the drip (elapsed ' + elapsed + ' ms of a 1500 ms drip)');
  check(resp.streamState().cancelled, '(c) the drip stream is cancelled when the deadline fires');
}

/* (d) the cap is crossed only by the FINAL chunk: the running count
 * is checked on every chunk, including the last one. */
{
  const resp = streamResp([chunkOf(600), chunkOf(400), chunkOf(100)]);
  const { K } = loadKitchen(async () => resp);
  K.LIMITS.maxResponseBytes = 1024;
  let rejected = '';
  try { await K.brokerFetch(API); } catch (e) { rejected = e.message; }
  const st = resp.streamState();
  check(rejected.includes('streaming cutoff') && st.pulled === 3 && st.cancelled,
    '(d) a body crossing the cap only in its final chunk is cut off on that chunk: ' + rejected);
}

/* (e) control: a well-behaved streamed body, split mid-token and in
 * the middle of a multi-byte UTF-8 character, parses exactly. */
{
  const full = enc.encode(JSON.stringify({ title: 'Café ☃', pages: [1, 2, 3] }));
  const cut1 = 9;                       /* inside the JSON text */
  const cut2 = full.indexOf(0xC3) + 1;  /* between the two bytes of é */
  const resp = streamResp([
    { bytes: full.slice(0, cut1) },
    { bytes: full.slice(cut1, cut2) },
    { bytes: full.slice(cut2) },
  ]);
  const { K } = loadKitchen(async () => resp);
  const data = await K.brokerFetch(API);
  check(data && data.title === 'Café ☃' && Array.isArray(data.pages) && data.pages.length === 3,
    '(e) a streamed body split mid-token and mid-character parses exactly as before');
  check(resp.streamState().pulled === 3 && !resp.streamState().cancelled,
    '(e) a well-behaved stream is consumed to completion, never cancelled');
}

/* (f) fallback: a streamless double whose text() outlives the
 * deadline is cut off by the deadline as well. */
{
  const slowText = {
    ok: true, status: 200,
    headers: { get: (n) => (n === 'content-type' ? 'application/json' : null) },
    text: async () => { await new Promise((r) => setTimeout(r, 1500)); return '{"ok":true}'; },
  };
  const { K } = loadKitchen(async () => slowText);
  K.LIMITS.timeoutMs = 300;
  let rejected = '';
  const t0 = Date.now();
  try { await K.brokerFetch(API); } catch (e) { rejected = e.message; }
  const elapsed = Date.now() - t0;
  check(rejected.includes('timed out') && elapsed < 1200,
    '(f) the deadline also binds the streamless fallback (elapsed ' + elapsed + ' ms): ' + rejected);
}

process.exit(check.finish() ? 0 : 1);
