# Tensor Beings — Web Edition — WebGPU Compute Layer: Design

Workstream 2 of 4. This document is the design for the GPU compute layer
of the browser Tensor Beings: buffer layout, upload path, decode-step flow,
precision, feature fallbacks, and the staged performance campaign. The
prototype kernels live in `kernels/`, and the CPU reference model that
pins their math to the NTSE C semantics lives in `ref/`.

Direction (JD, 2026-12-08), which orders everything below:

- The **decimal family is the engine's preferred format family**. Default
  = **UDEC8**; preferred = UDEC8, UDEC12, UDEC16, for their precision.
  The uniform U4/U6/U8 ladder stays as secondary options.
- The default pipeline seats **both hemispheres as UDEC8 converts** and
  the **recombinant output defaults to UDEC8**, with **UDEC12 as the
  preferred step-up output**.
- Campaign order: **UDEC8 first, for performance.** Measure tokens in
  and tokens out on the UDEC8 path before anything else; if UDEC8
  throughput is really good, the project moves up to UDEC12 as the
  preferred format (its fidelity is the draw).

Architecture constraints inherited from the project: weight shards live
in browser local storage (OPFS / Cache API); weights are uploaded into
WebGPU storage buffers and **never sit in wasm linear memory** (the wasm
module is the conductor); compute runs as WGSL compute shaders.

Target model class for all sizing below: Qwen3-1.7B (28 layers, hidden
2048, intermediate 6144, 16 Q heads / 8 KV heads, head_dim 128, vocab
151,936, tied embeddings, ~1.72B parameters). These are the published
configuration values; the shards crew should re-verify them against the
actual checkpoint's `config.json` before the loader hard-codes anything.

---

## 1. Kernel inventory and priority order

| # | Kernel | Role | Status |
|---|--------|------|--------|
| 1 | `kernels/udec8_gemv.wgsl` | **Hot path.** UDEC8 GEMV, full-table DTC (199 entries/activation) | prototype |
| 2 | `kernels/build_tables.wgsl` | Per-token DTC table construction, modes: full / sign-sum / digit-split | prototype |
| 3 | `kernels/quantize_udec.wgsl` | In-browser conversion: fp32 weights → UDEC8 (primary) / UDEC12 codes + scales | prototype |
| 4 | `kernels/udec_split_gemv.wgsl` | Step-up inference: UDEC12 (30 entries) and UDEC16 (40) digit-split GEMV; also runs UDEC8's split form (20) | prototype |
| 5 | `kernels/gemv_u8_sgn.wgsl` | Secondary: uniform U8 sign-sum GEMV for existing packs | prototype |
| 6 | `kernels/gemv_u6_full.wgsl` | Secondary: uniform U6 full-table GEMV | prototype |

Specified here at interface level, prototyped in a later pass (they are
not GEMV-shaped and do not block the Stage 1 measurements): RMSNorm,
RoPE, attention score/apply over the KV cache, SiLU-gated MLP epilogue,
residual add, argmax sampling. Section 4 gives their contracts.

All GEMV kernels share one data-flow skeleton, chosen for determinism:
one workgroup (128 threads) computes one output row; the threads stage
one 128-weight group of packed codes into workgroup memory as u32 words,
each thread produces one product term (a table gather, in DTC form), and
a fixed tree reduction (stride 64, 32, …, 1) sums the group before the
group's scale is applied exactly once. The summation order is fixed by
construction, so a given input gives bit-identical output on a given
device — the browser echo of the C lanes' thread-count invariance.

## 2. DTC in shader form

Dense Tensor Compute means: **compute on packed weights; never expand
them.** In shader form this holds literally. The weight matrix exists
only as packed codes in GPU buffers. The only x-dependent "expansion" is
the per-token table, which is a function of the activation vector, not
of the weights:

- **Full table** (uniform, UDEC8): `TF[k][c] = x[k] * (c - off)`, one
  gather per weight. UDEC8's table is 199 entries per activation —
  small enough that the full lane is the hot path (Section 7).
- **Sign-sum** (uniform U8): code `c = 2j + s` splits the level into
  `(2j - off) + s`; the table halves to 128 entries and the low-bit term
  becomes one predicated add of `x[k]`. Transplant note: the C lane
  (`u_dtc_sgn.c`) reads that term from a QN table of nibble sums. QN is a
  CPU device — it turns 8 sequential adds into 2 lookups. On a GPU each
  thread owns exactly one weight, so QN buys nothing and is not built.
  The half-size table is the part that matters here: table size drives
  cache residency.
- **Digit split** (UDEC): a UDEC count factors by decimal place,
  `h = 100*D + 10*T + U` (UDEC12), so the table factors with it:
  `TP[(k*NP + p)*10 + d] = (x[k] * place_p) * d`, 10·NP entries per
  activation — **20 / 30 / 40 for UDEC8 / UDEC12 / UDEC16** — instead of
  199 / 1999 / 19999. Per weight the kernel gathers NP entries, applies
  the sign, and the group multiplier `gm = sd / step` lands once per
  group, exactly as `u_dec.h` folds it. Digits are recovered
  arithmetically (integer div/mod by the place) rather than from the C
  lane's per-code digit LUT: div/mod is cheap on a GPU and the LUT would
  be one more buffer to bind. For UDEC16 the split is not an
  optimization but the only form: its full table is 19,999 entries per
  activation (~0.5 GB per activation vector at C = 6656).

Table sizes (f32) at the two GEMV widths of the target model:

| Lane | entries/act | C = 2048 | C = 6144 |
|------|------------|----------|----------|
| UDEC8 full | 199 | 1.63 MB | 4.90 MB |
| UDEC8 split | 20 | 0.16 MB | 0.49 MB |
| UDEC12 split | 30 | 0.25 MB | 0.74 MB |
| UDEC12 full (not used) | 1999 | 16.4 MB | 49.1 MB |
| UDEC16 split | 40 | 0.33 MB | 0.98 MB |
| UDEC16 full (infeasible) | 19999 | 164 MB | 492 MB |
| U8 sign-sum (secondary) | 128 | 1.05 MB | 3.15 MB |
| U6 full (secondary) | 64 | 0.52 MB | 1.57 MB |

Tables are rebuilt per projection (each GEMV has its own x), are reused
by every row of that projection, and live in one scratch buffer reused
across the whole decode step.

## 3. Buffer layout

Platform limits (verified): `maxBufferSize` defaults to 256 MiB and
`maxStorageBufferBindingSize` to 128 MiB. Both are requestable higher on
desktop adapters, but **this design targets the defaults** so the same
build runs on mobile GPUs.

Rules:

1. **One buffer per tensor chunk.** A chunk is a run of whole rows of
   one tensor, capped at **96 MiB** of codes (headroom under the 128 MiB
   binding limit). Splitting at row boundaries is free for GEMV: rows
   are independent outputs, so a chunked tensor is just several
   dispatches writing disjoint `y` ranges — no cross-chunk reduction,
   no atomics. The one tensor that forces this in the target model is
   the tied embedding / lm_head: 311M weights = 316 MB at UDEC8
   (4 chunks), 471 MB at UDEC12 (5 chunks).
2. **Codes and scales are separate buffers.** Codes are the big,
   read-only stream; scales are small (2 bytes per 128 weights: the
   whole model's scales are ~27 MB at any width) and are bound from a
   per-tensor scales buffer, two binary16 values per u32, decoded
   in-shader by a bit-exact port of `up_h2f`.
3. **Weights are immutable after upload.** Buffers are created
   `STORAGE | COPY_DST` (plus `COPY_SRC` only where readback is needed),
   written once, and never mapped.
4. **Scratch is small and fixed:** activation vectors (f32, ≤ 6144
   floats), one table buffer sized for the widest projection in use
   (≤ 4.9 MB on the UDEC8 path), logits (151,936 f32 = 0.61 MB), and the
   KV cache (Section 5). Total scratch excluding KV stays under ~8 MB.
5. **VRAM budget** for the default configuration (UDEC8 weights
   1.75 GB + 4k-context f16 KV 0.45 GB + scratch) is ≈ **2.25 GB** —
   comfortable on desktop, tight on phones. The mobile profile is UDEC8
   with a 2k context and int8 KV (≈ 1.9 GB); nothing in the layout
   changes, only the KV allocation and the context cap.

## 4. Decode-step command flow

One token = one command encoder, submitted once. Per layer, in order
(the wasm conductor builds this sequence; all buffers persist across
tokens):

1. RMSNorm over the hidden vector (small kernel; contract: reads x,
   writes x̂, f32).
2. Table build (`build_tables.wgsl`) for the attention input, then GEMV
   dispatches for q, k, v projections (chunked as needed).
3. RoPE applied to q/k as they are written (epilogue of the projection
   step or a tiny standalone kernel); k appended to the KV cache.
4. Attention: scores of q against cached K (a GEMV-shaped read over the
   cache), softmax, weighted sum of V. Contract only in this pass.
5. o-projection GEMV + residual add (add fused as the GEMV epilogue
   where the binding layout allows, else a vector-add kernel).
6. RMSNorm, table build, gate/up GEMVs, SiLU·mul epilogue, down GEMV,
   residual add.

After the last layer: final norm, lm_head GEMV over the embedding chunks
(the largest single read of the step: the full 316 MB at UDEC8), and an
argmax kernel whose only readback is the sampled token id (4 bytes).
No other readback ever happens during decode — readbacks stall the
pipeline and are treated as defects.

Launch count is ≈ 28 layers × ~12 dispatches ≈ **340 dispatches per
token**. At batch 1 this is the second cost after weight bandwidth
(Section 7): the mitigations are fusion (norm into table build, adds
into GEMV epilogues) and keeping every dispatch's bind groups
pre-built and cached per tensor.

**Prompt processing** (tokens in) is a different shape — many tokens at
once — and reuses the same buffers with GEMM-shaped variants of these
kernels. It is deliberately out of scope for Stage 1: the campaign
measures decode first, because decode is where the format lives or
dies (every weight is read once per generated token).

## 5. KV cache

Per token, the cache grows by
28 layers × 8 KV heads × 128 head_dim × 2 (K and V) = **57,344
elements**:

| Element type | per token | 2k context | 4k context |
|--------------|-----------|------------|------------|
| f32 | 224 KiB | 448 MiB | 896 MiB |
| f16 (default) | 112 KiB | 224 MiB | 448 MiB |
| int8 (mobile profile) | 56 KiB | 112 MiB | 224 MiB |

Layout: **one buffer per layer per K/V** (56 buffers). At 4k f16 each
is 8 MiB — far under the binding limit, and per-layer buffers let the
attention dispatch bind exactly the layer it needs. A monolithic
two-buffer layout would put 224 MiB in a single binding at 4k and break
the design-for-defaults rule. The cache is preallocated at the context
cap (no growth allocations mid-conversation); K is stored RoPE-rotated
(the rotation is applied once, at append time). Accumulation in the
attention kernel is f32 regardless of storage type.

## 6. Precision

- **Accumulation is f32 everywhere** in the GEMV and attention paths.
  This is the C lanes' arithmetic (their fp64 pass is a test control,
  not a runtime mode), and it is what the reference model in `ref/`
  validates.
- **Scales** are binary16 in the pack, converted in-shader by a
  bit-level port of `up_h2f` — including subnormals — so a group's scale
  on the GPU is the identical f32 value the C decode computes.
- **Quantizer rounding** in `quantize_udec.wgsl` reproduces `up_f2h`
  exactly (RNE, with finite overflow saturating to 0x7bff, the C quirk)
  and `rint` ties-to-even; WGSL's built-in `round()` is half-away-from-
  zero and is **not** used.
- **Activations** are stored f32. They are tiny next to the weights;
  spending bandwidth to shrink them buys nothing and costs parity.
- **KV storage** defaults to f16 (Section 5), read as f32.
- **`shader-f16`**, when present, is an optional later optimization for
  table storage only, and it changes rounding — it ships only if a
  parity battery like `ref/test_gemv.mjs`'s is run against it first.
  The base path never requires it.

## 7. Performance: the UDEC8 headline, and the staged campaign

Decode is bandwidth-bound by construction: a GEMV reads every weight
exactly once per generated token, and nothing else in the step is
within an order of magnitude of that traffic. So the format question
*is* the throughput question. Bytes per token (weights only; scale
overhead is 2 bytes per 128 weights = 0.125 bits/weight at every
width):

| Format | bits/weight | bytes/token (1.72B) |
|--------|------------|---------------------|
| **UDEC8 (default)** | 8.125 | **1.747 GB** |
| UDEC12 (step-up) | 12.125 | 2.606 GB |
| UDEC16 | 16.125 | 3.467 GB |
| U8 (secondary) | 8.125 | 1.747 GB |
| U6 (secondary) | 6.125 | 1.317 GB |
| U4 (secondary) | 4.125 | 0.887 GB |

The headline: **UDEC8 costs exactly the uniform U8's bandwidth** — same
bytes per token, same table-driven data flow — and buys the decimal
family's precision story (exact decimal steps; the NTSE fidelity
battery measured UDEC8's tensor error at 0.00876 rel L2 against U8's
0.00683, and UDEC12 at 0.000871, an order of magnitude tighter). The
campaign exists to find out what that parity costs or earns in
practice on real GPUs.

Tokens/sec ceilings (bandwidth ÷ bytes/token; these are ceilings at
100% bandwidth efficiency — a good GEMV realizes 50–80%):

| Effective bandwidth | UDEC8 | UDEC12 | UDEC16 | U6 | U4 |
|-----------------------|-------|--------|--------|----|----|
| 25 GB/s (phone/integrated) | 14.3 | 9.6 | 7.2 | 19.0 | 28.2 |
| 50 GB/s | 28.6 | 19.2 | 14.4 | 38.0 | 56.4 |
| 100 GB/s (unified-memory laptop) | 57.2 | 38.4 | 28.8 | 75.9 | 112.8 |
| 200 GB/s | 114.5 | 76.8 | 57.7 | 151.9 | 225.5 |
| 400 GB/s (desktop discrete) | 229.0 | 153.5 | 115.4 | 303.8 | 451.1 |

Secondary costs, in expected order: (1) kernel-launch overhead,
~340 dispatches/token (Section 4); (2) table builds — on the UDEC8
path, 199 multiplies per activation per projection, amortized over
every row of the projection (2048–151,936 rows); (3) the attention
read, which grows linearly with context and at 4k f16 is 448 MiB of
cache traffic per token in the worst case — at long contexts it rivals
the weight read and becomes the Stage 2 problem.

### Staged benchmark plan (JD's campaign)

**Stage 1 — UDEC8, before anything else.**
- Tokens in: prompt-processing throughput on fixed prompts (128 / 512 /
  2048 tokens), reported as tokens/sec and as achieved GB/s against the
  1.747 GB weight footprint.
- Tokens out: decode tokens/sec at contexts 128 / 1024 / 4096, same
  achieved-bandwidth reporting, on three device classes (phone-class
  integrated, unified-memory laptop, desktop discrete).
- Micro-benchmarks that isolate the design's bets: the GEMV kernel
  alone on the model's real shapes (2048×2048, 6144×2048, 2048×6144,
  151936×2048), full-table vs digit-split UDEC8 (199 gathers of a
  1.6–4.9 MB table vs 20 gathers of a 0.16–0.49 MB table — the split's
  cache story may beat the full table's single gather; measure, don't
  assume), and table-build cost as a fraction of step time.
- Gate: if UDEC8 decode achieves ≥ 60% of the bandwidth ceiling on the
  laptop class, the path is healthy and Stage 2 unlocks.

**Stage 2 — UDEC12 readiness.**
- Same harness, UDEC12 split path (30-entry tables; 2.606 GB/token):
  the fidelity step-up costs a predictable 1.49× in bytes/token; the
  question is whether achieved bandwidth holds, making the trade a
  clean fidelity-for-throughput dial.
- Conversion-side measurements: `quantize_udec.wgsl` throughput
  (weights/sec) for UDEC8-out (default recombinant) and UDEC12-out
  (step-up), since a breeding run converts whole models in the browser.
- Long-context attention traffic (the 4k numbers above) measured and
  the KV int8 profile evaluated.

### Top three optimizations, in the order they will be applied

1. **Protect the bandwidth**: keep the GEMV's code stream perfectly
   sequential (u32-staged group loads, one pass, no re-reads), keep
   tables L2-resident (the split lanes exist for this), and never let
   a non-weight read (activations, logits, readbacks) into the hot
   loop. Every percentage point of achieved bandwidth is worth more
   than any arithmetic trick at batch 1.
2. **Cut dispatch count by fusion**: norm fused into table build,
   residual adds and SiLU·mul fused as GEMV epilogues, bind groups
   pre-built per tensor. Target: under ~200 dispatches/token.
3. **Subgroup reductions where available**: with the `subgroups`
   feature, the first 32 lanes of each group reduction collapse into
   subgroup ops, removing most workgroup-memory traffic; the tree
   reduction in the prototypes is the portable fallback and stays the
   reference behavior. (Plus, on the load path only: double-buffered
   shard prefetch — upload layer n+1 while layer n computes — which
   hides OPFS latency at session start, not during decode.)

## 8. Upload path: shards to GPU buffers

1. The shards crew's manifest names each shard, its tensors, and a
   SHA-256 per shard, all tied to the pack's generation ID. Shards are
   fetched from OPFS / Cache API (first visit: from the network; the
   weights then persist locally — Chrome-class storage quotas are
   ~60% of free disk; the page should request persisted storage, as
   Safari evicts non-persisted origin data after ~7 days idle).
2. Each shard's hash is verified **before** upload (in the wasm
   conductor or JS — never after; a bad shard must not reach a buffer).
3. Upload is `queue.writeBuffer` in ≤ 4 MiB slices directly into the
   chunk buffers of Section 3. Codes and scales go to their separate
   buffers in the same pass.
4. Layer-pipelined: upload is ordered by layer, and decode of the
   first tokens may start once the embedding and layer 0 are resident
   (the conductor tracks per-chunk readiness). In practice, at 1.75 GB
   the honest default is "load fully, then chat" — the pipeline is for
   perceived latency on slow storage, not a requirement.

## 9. Feature detection and fallbacks

Detection happens once, at device creation, and selects kernel
variants; the base path (everything prototyped here) needs nothing
beyond core WebGPU:

| Feature | If present | If absent |
|---------|-----------|-----------|
| (core WebGPU) | full design as written | wasm CPU lane (engine-wasm crew) is the fallback runtime |
| `subgroups` | subgroup reduction variant (optimization 3) | workgroup tree reduction (the prototypes) |
| `shader-f16` | candidate f16 table storage, gated on a parity battery | f32 tables (the prototypes) |
| `timestamp-query` | per-kernel timing for the Stage 1/2 harness | whole-step timing only |
| adapter limits above defaults | larger chunks permitted (fewer buffers) | 96 MiB chunk rule as designed |

## 10. Verification status — honesty ledger

**Proven here (ran, green):**
- The JS reference model (`ref/upack_ref.mjs`) is pinned to the C
  semantics: binary16 conversion is bit-exact against the platform's
  own IEEE implementation over all 65,536 patterns (h2f) and 200k
  randomized inputs (f2h, including the saturate-on-overflow quirk);
  code packing round-trips at every width; quantizer edge rows (zero
  row, scale-underflow row) match the C prescriptions.
- Every GEMV lane — UDEC8 full, UDEC8/12/16 split, both shader-faithful
  models (full-table and split tree-reduction data flows), uniform
  full-table, sign-sum, and the U8 shader model — agrees with an fp64
  reference and an fp32 dense control to rel L2 ≤ 3.9e-7, under the
  C harness's own 1e-6 PASS bar, on synthetic matrices at 48×640 and
  13×200 (the second shape exercises short last groups). Lanes are
  deterministic across repeat runs. `node ref/test_gemv.mjs` → 37/37.

**Paper-only (designed and modelled, not executed):**
- The WGSL kernels themselves: their data flow is modelled line-for-
  line by the validated JS shader sims, but no WGSL compiler or GPU
  has seen them in this environment.
- All performance numbers in Section 7 are bandwidth arithmetic, not
  measurements. The staged campaign exists precisely to replace them.

**Needs a real browser / GPU to verify:**
- WGSL compilation of all six kernels (and the quantizer's `atomicOr`
  scale-packing under concurrent workgroups).
- Achieved bandwidth of the GEMV kernels per device class; whether
  UDEC8 full-table or split wins on real caches (Stage 1 measures it).
- Per-tab GPU budget behavior at the 2.25 GB default footprint,
  especially on phones; Safari's storage eviction in practice.
- Cross-device determinism of the tree reduction (fixed order by
  construction; f32 addition order is the only variable and it is
  pinned — but "pinned by construction" is a claim to test, not a
  result).
