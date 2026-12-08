// smoke.mjs - instantiate build/engine.wasm under node and run its self-test.
// Usage: node test/smoke.mjs [path-to-engine.wasm]
import { readFileSync } from 'node:fs';

const path = process.argv[2] ?? new URL('../build/engine.wasm', import.meta.url).pathname;
const bytes = readFileSync(path);

let mem = null;
const dec = new TextDecoder();
const imports = {
  env: {
    tpw_host_log: (ptr, len) => {
      const s = dec.decode(new Uint8Array(mem.buffer, ptr, len));
      process.stdout.write(s);
    },
    tpw_host_now_ms: () => BigInt(Date.now()),
  },
};

const { instance } = await WebAssembly.instantiate(bytes, imports);
const ex = instance.exports;
mem = ex.memory;
console.log(`instantiated: memory ${(mem.buffer.byteLength / 1048576).toFixed(1)} MB, ${Object.keys(ex).length} exports`);

// libm sanity: the in-house libm vs host Math over sample points.
function worst(fn, math, xs) {
  let w = 0;
  for (const x of xs) { const d = Math.abs(fn(x) - math(x)); if (d > w) w = d; }
  return w;
}
const xs = [0.1, 0.5, 1, 1.7, 3.3, 9.25];
console.log('libm worst |ours - Math| over samples:',
  'exp', worst(ex.exp, Math.exp, xs).toExponential(2),
  '| log', worst(ex.log, Math.log, xs.map(v => v + 0.3)).toExponential(2),
  '| sin', worst(ex.sin, Math.sin, xs).toExponential(2),
  '| cos', worst(ex.cos, Math.cos, xs).toExponential(2),
  '| tanh', worst(ex.tanh, Math.tanh, xs).toExponential(2));

const fails = ex.tpw_selftest();
console.log(`tpw_selftest -> ${fails} failure(s)`);
if (fails !== 0) { console.log('SMOKE: FAIL'); process.exit(1); }

// Loader roundtrip: read the self-test's journal back out through the
// exported store interface, the way the web loader will.
const namePtr = ex.tpw_alloc(64);
new Uint8Array(mem.buffer).set(new TextEncoder().encode('selftest-journal.jsonl\0'), namePtr);
const jlen = ex.tpw_memfs_size(namePtr);
console.log(`journal visible to the host: ${jlen} bytes`);
ex.tpw_free(namePtr);
console.log('SMOKE: PASS');
