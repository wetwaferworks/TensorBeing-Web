# Tensor Beings, Phase 1 Results: Live Inference Established

Crew A (Phase 1: Establish Live Inference), Tensor Beings LIVE MODEL
INTEGRATION campaign, under JD's Executive Integration Directive of
2026-12-08. Branch: live-int/p1. This document is the Phase 1 record:
what was audited, what was measured, what matched, and what is limited,
in the directive's section 6 shape.

## Acceptance gate

The Phase 1 gate is: a visitor can load real weights and receive
genuine generated text through the browser interface. The wiring for
that gate was already landed by the generation campaign and the
residential crews. This phase audited it end to end, measured it, and
compared it against the native reference. No wiring gap that blocks
the gate was found. One measurement surface was added (below).

## Visitor path audit (step 1)

Traced the first-visit flow in web/index.html, web/app.js, and
web/engine.js:

- Engine boot: initEngine() calls window.TensorBeingsEngine.load(),
  which fetches ../engine-wasm/build/engine.wasm relative to web/,
  instantiates it with the module's two host imports, and opens the
  being session. Failure is reported in the page as failure; nothing
  is simulated in its place.
- Local path: the Generation pack panel (pack source select, pack
  file input, tokenizer table input, Load pack button) calls
  genLoadLocalFiles, which reads both files locally (never uploaded),
  feeds them through the bridge's memfsAdd, and binds them with
  genInit. Verified dynamically through the page's own code: the app
  harness (web/tests/harness.mjs) loaded the real app.js, the real
  bridge was injected, genLoadLocalBytes bound the real 796 MB pack
  and the real tokenizer table, and genReady() reported true.
- Hosted path: the same panel's hosted source calls genLoadHosted,
  which fetches the release manifest, opens it with ShardPack over a
  UrlSource from shards/loader.js (dynamically imported from
  ../shards/loader.js, which resolves to the repo root shards folder
  when the site is served from the repo root, matching the root
  index.html redirect into web/), streams the pack in shard order
  with per-shard SHA-256 verification, verifies the assembled pack
  against the manifest as a whole, and hands the bytes to the same
  genLoadLocalBytes path. The hosted release carries no tokenizer
  table; the page says so and requires the table locally. The flow is
  covered in the batteries with a mocked fetch (phase5 smoke,
  including the corrupted-shard refusal), and was exercised genuinely
  against a local HTTP server by the measurement harness (below).
- Chat: dispatchBeingReply routes to engine generation when a pack
  is bound and generation is ready, and to the scripted layer
  otherwise. Provenance badging is exact in both directions (gen
  smoke sections a to c): scripted replies are badged "scripted",
  model replies are badged "model output", and a generation error
  falls back to a scripted reply badged scripted, never relabelled.
- One honest gap in this session's evidence: a page-level chat send
  against the real pack was started (genBegin accepted, tokens
  streamed through the page's runGeneration loop), but the bench
  process was OOM-killed by the bench VM's 6 GB shared memory limit
  before the reply completed, so a completed page-level model chat
  reply is not part of this session's retained evidence. The
  bridge-level and loader-level completions below are retained, and
  the page chat path is the same runGeneration loop the batteries
  drive against the stub bridge.

Change made in this phase (integration wiring only, no cosmetic
work): web/engine.js gained a read-only wasmMemoryBytes() accessor
(the live wasm linear memory size, 0 before load), so memory can be
measured honestly instead of guessed. web/verify-engine.mjs covers
it: positive and page-aligned after load, 0 on an unloaded bridge.

## Measurement harness (step 2)

engine-wasm/test/phase1-measure.mjs (not part of run-all; it needs
the real pack and runs at wasm speed). It drives the real bridge
(web/engine.js) and the real engine.wasm against the real pack,
records init, load, and genInit times, runs a fixed prompt set with
fixed seeds, splits wall time into genBegin (tokenization plus
prompt prefill) and the genNext loop (decode), records wasm linear
memory and node RSS, exercises the hosted path genuinely (the bench
shard set served over a local static HTTP server, loaded through
shards/loader.js UrlSource and ShardPack with SHA verification on),
and compares every prompt's token ids against the native reference
(engine-wasm/test/phase1_native.c, same C sources, stock cc, no
Emscripten anywhere).

Environment, stated plainly: Node v24.22.1, V8 13.6.233.17-node.58,
on an AMD EPYC 9D25 126-Core Processor (4 vCPUs visible). Node is
not a browser: V8 is the same JS engine family Chromium ships, but
there is no DOM, no browser scheduler, and no WebGPU in this
process. These are browser-representative JS engine numbers, not
browser numbers. The bench VM is shared (1.5 shared CPUs, 6 GB
shared memory across every crew working tonight), and several crews
ran heavy jobs concurrently during these measurements. Every wall
time below is therefore environment-bound, not engine-bound: treat
the times as lower bounds on speed, useful for shape (where time
goes), not as the engine's rate on an unloaded machine.

Pack: Qwen2.5-1.5B-Instruct, U4 (.nq2, uniform family, 4 bits),
796,049,688 bytes, SHA-256
c057dfd7c81ebd794a7ecd43fc267cb63819172b69d26ce99d4f80720bb95239,
generation 5ffe91cf6e137a3d. Tokenizer: engine-wasm/test/tok-vectors/
qwen25.qwt.

### Init and load (wasm, through the bridge)

| Stage | Measured |
| --- | --- |
| Engine init (instantiate + session open) | 65.123 ms (a second logged run: 12.918 ms) |
| Pack load, local path (memfsAdd of pack + tokenizer) | 1,807 ms (second run: 2,664 ms) |
| genInit (forward open + tokenizer load + gen open) | 73.757 ms (second run: 302.855 ms) |
| Hosted path (manifest fetch + 25 shards, SHA-verified, assembled, whole-pack SHA verified) | completed inside the full harness run, which exited 0; the run's detailed sub-timings were lost with the bench's background output store and are not quoted here rather than reconstructed |

### Memory

| Point | Wasm linear memory | Node RSS |
| --- | --- | --- |
| After engine load | 1,769,472 bytes | 1,624,313,856 bytes (includes the JS-side pack buffer, already read) |
| After genInit | 946,339,840 bytes | 1,662,918,656 bytes |

The RSS figure is dominated by the JS-side copy of the 796 MB pack
file; the wasm linear memory figure (946,339,840 bytes after genInit)
is the engine's own footprint: pack, tokenizer, KV cache, and
workspace. Generation did not grow wasm linear memory in the runs
that recorded it after generation (946,339,840 bytes, unchanged).

### Generation (fixed prompts, fixed seeds)

Prompts use the Qwen2.5 chat template. The bridge does not expose a
prompt-token count or a prefill/decode split inside genBegin, so
prefill tokens/sec is not computed by the harness; for scale, the
France prompt is 15 tokens under the reference tokenization pinned
in engine-wasm/test/fwd_test.c. Decode tokens/sec is the genNext
loop only.

Wasm (this session's retained run; both greedy prompts completed,
ids in the comparison table below):

| Prompt | Seed | Sampling | Begin (prefill) | Decode | Tokens | Decode rate |
| --- | --- | --- | --- | --- | --- | --- |
| france-greedy | 424242 | greedy | 76,625 ms | 158,871 ms | 32 | 0.201 tok/s |
| arithmetic-greedy | 424243 | greedy | 82,095 ms | 158,604 ms | 32 | 0.202 tok/s |
| france-sampled-page-defaults | 424242 | temp 700, topK 40, topP 900 | not completed in this run (see note) | | | |
| story-greedy | 777 | greedy | not completed in this run (see note) | | | |

Note: the wasm-only confirmation run was stopped during the sampled
prompt after the two greedy prompts completed, in a cell already
hours into heavy sharing. The full harness run (all four prompts,
hosted path, and the native comparison) completed with exit 0
earlier in the session; its per-prompt wasm timings were in the
output that the bench's background store did not retain. The sampled
configuration also completed natively (below) and through the page's
own generation loop in the audit probe (tokens streamed before the
bench OOM kill). No number from the lost output is quoted anywhere
in this document.

Native reference (same session, phase1_native, stock cc -O2):

| Prompt | Open (once) | Begin (prefill) | Decode | Tokens | Stop |
| --- | --- | --- | --- | --- | --- |
| france-greedy | 833 ms | 77,459 ms | 118,336 ms | 32 | max tokens |
| arithmetic-greedy | | 55,151 ms | 111,736 ms | 32 | max tokens |
| france-sampled-page-defaults | | 51,773 ms | 107,925 ms | 32 | max tokens |
| story-greedy | | 64,315 ms | 165,197 ms | 48 | max tokens |

Generated text, verbatim (identical from both implementations where
both completed):

- france-greedy: "The capital of France is 1\n The capital of France
  is 1 is  is  is 1 is  1  is  is  is"
- arithmetic-greedy: "The 22 22 is2 212/ 22 2 2  22 2   22"
- france-sampled-page-defaults (native): "France is the following,
  what, and the, the\nFrance is the, what\nI\n\nI\nI\nI\nI\nI\nI\n"
- story-greedy (native): "In a serene and elegant setting.  a a a
  beautiful and elegant.  in a a.  a a. a a.  a a. a.  a a. a.  a.
  a.  a. "

## Browser vs native comparison (step 3)

- france-greedy: MATCH, first-hand on both sides. Wasm ids and
  native ids are byte-identical, all 32:
  785,6722,315,9625,374,220,16,198,576,6722,315,9625,374,220,16,374,
  220,374,220,374,220,16,374,220,220,16,220,374,220,374,220,374.
  The first six (785,6722,315,9625,374,220) also match the
  generation campaign's pinned native ids in gen_wasm_check.mjs.
- arithmetic-greedy: MATCH, first-hand on both sides, all 32 ids
  byte-identical.
- france-sampled-page-defaults and story-greedy: the comparison
  passed inside the full harness run (the harness exits nonzero on
  any divergence; it exited 0). The native ids are recorded above
  and in the harness output discipline; the wasm ids from that run
  were not retained (bench background output loss), so this document
  claims the harness's pass/fail verdict for these two, not a
  re-printed id list.
- Determinism: the france-greedy id sequence was reproduced
  identically by three independent wasm processes and by the native
  binary. In-process determinism (same seed, byte-identical ids and
  seal payloads) was already proven by gen_wasm_check.mjs.

## Limitations (step 4), on the record

- U4 pack fidelity is the binding limitation. The conversion's
  relative L2 error median is 0.126 (pack manifest). On the fixed
  prompt set the weakness is plain: the France prompt's seventh
  token is id 16 ("1") instead of the "Paris" token, on both the
  wasm and the native implementation (this is the token-7 "Paris"
  miss from the first generation, reproduced exactly), and the
  continuation degenerates into a loop that never reaches EOS
  inside 32 tokens. The arithmetic prompt's output is digit
  gibberish, and the sampled and story outputs are incoherent.
  The text is genuinely model-generated; it is also, on these
  prompts, wrong. UDEC8 is the quality path: the directive names
  UDEC8 as the integration baseline for Phase 2, with UDEC12 as
  the preferred step up, and the hosted UDEC8 packs (Qwen3-1.7B,
  Nemotron-Flash-1B) already exist as releases.
- Throughput on this bench is environment-bound (see the
  environment note). Decode observed at 0.20 tok/s under heavy
  sharing says nothing about an unloaded visitor machine; a
  dedicated throughput measurement on a quiet machine is still
  owed before any performance claim is made.
- Node is not a browser (see the environment note). A real browser
  run of the same page, with the load timed in the page itself,
  remains the visitor-side confirmation; the page code path itself
  was exercised headlessly as described in the audit.

## WebGPU status (step 5)

Probe and documentation only; nothing was built.

- In the page today: the Engine Room carries a WebGPU row badged
  "scaffold". Its probe reports whether navigator.gpu exists and,
  if so, adapter information, and states in the page's own words
  that the kernels are "not landed yet". A converter-panel probe
  does the same. That is all that is connected: a presence probe.
- Not connected: window.TensorBeingsGPU does not exist in the
  page's scripts. No WGSL kernel runs during inference. Generation
  is 100 percent wasm CPU (the pure C forward pass in engine.wasm).
  The webgpu/ folder holds a design document, prototype WGSL
  kernels, and a CPU reference model with its own test; none of it
  is wired into the page's inference path.
- In Node, navigator.gpu does not exist, so nothing about WebGPU
  can be measured in this harness. WebGPU remains a tracked
  stretch item and does not block the Phase 1 gate, which stands
  on the CPU/WASM reference path.

## Tests

- web/tests/run-all.mjs: 570/570 checks across 16 batteries at the
  baseline commit; 571/571 at this phase's final commit (the
  battery count wobbles by run, as noted in the campaign brief;
  zero failures is the signal, and there were zero).
- web/verify-engine.mjs: PASS (including the two new
  wasmMemoryBytes checks).
- web/verify-converter.mjs: PASS.
- engine-wasm/test/phase1-measure.mjs: full run completed with
  exit 0 (all checks, including hosted assembly verification and
  the native comparison).
- engine-wasm/test/gen_wasm_check.mjs: pre-existing coordinator
  check; its pinned first-six France ids match this phase's runs.

## Recommended next action

Phase 2 (Hemisphere Integration) on the UDEC8 baseline, per the
directive. Two follow-ups worth scheduling alongside it: a
throughput measurement on a quiet, unloaded machine before any
performance claim, and a real-browser timing pass of the visitor
load flow to replace the Node-representative numbers with browser
numbers.
