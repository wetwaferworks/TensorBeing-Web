# The In-Browser Pack Converter: Design

Workstream 4 of Tensor Beings — Web Edition. This document designs the converter that lives in the
visitor's browser: pick a model locally, convert it to an NTSE `.nq2` pack, seat it as the
being's left and/or right hemisphere, breed the two hemispheres into a recombinant child
pack, and download the weights back. Everything is client-side. Nothing is uploaded
anywhere; the site has no server side.

JD's charge to the crew, which this design follows throughout: be dedicated, thorough and
detail oriented, and optimization oriented as well, because this is a website and we want
to eke out as much performance as possible.

Status markers used in every section:

- **NATIVE** — exists and is proven in the native NTSE / Tensorpets / PCHIE code today.
- **PORT** — the native code or recipe carries to wasm/WebGPU with engineering, not research.
- **NEW** — genuinely new work, named as such.

---

## 1. The settled defaults (JD's rulings, Dec 8 2026)

These are not proposals; they are the rulings this design is built on.

- **The preferred family is UDEC**: UDEC8, UDEC12, UDEC16, JD's decimal formats. The
  uniform ladder (U4 / U6 / U8) remains in the converter as secondary options, presented
  after the decimal family.
- **Default conversion: UDEC8.** The default pass converts the picked model at UDEC8 and
  seats **both hemispheres** (left and right) with the resulting pack, the same way the
  native `pchie_pet` seats one pack in the left seat, the right seat and the metacognate
  seat. A second, different model may later be converted to give one hemisphere a
  different parent.
- **Default recombinant output: UDEC8** (UDEC8 in, UDEC8 out). **UDEC12 is the preferred
  step-up output option**, offered first among the alternatives. UDEC16 remains available.
- **Rationale, in JD's words in substance:** UDEC8 is fairly precise, and the goal is a
  generally intelligent result that loses no fidelity, with lofty performance goals.
- **The campaign plan (staged):** UDEC8 is the starting format *because performance comes
  first*. The project measures tokens in and tokens out on UDEC8. If throughput is really
  good, **UDEC12 becomes the preferred working format for its fidelity**. So: UDEC8 is
  phase one; UDEC12 is the intended promotion once performance is proven (section 9 gives
  the measurement protocol). The defaults above stay exactly as ruled until that
  promotion is earned by measurement, not by enthusiasm.

### Why decimal: the measured precision case

Cited as measured claims from the NTSE UDEC battery (Dec 7 2026), not marketing. Storage
fidelity, relative L2 error against fp32, over 2,097,152 real bf16 weights, group-128
quantization with a binary16 scale per group:

| Format | Levels | Rel L2 error |
|---|---|---|
| U6 | 64 | 0.027964 |
| UDEC8 | 199 | 0.008757 |
| U8 | 256 | 0.006828 |
| UDEC12 | 1,999 | 0.000871 |
| UDEC16 | 19,999 | 0.000095 |

On the synthetic-signal test the same week, UDEC16's storage error (0.000089) sat far
below bf16's own round-trip rounding noise (0.001654). The headline in JD's phrasing:
**UDEC16 stores with about 10x less error than bf16's own rounding adds, and UDEC12 sits
at that floor.** UDEC8 is honestly U8-class on raw fidelity (slightly above U8's number);
the family's case rests on three legs, all measured: exact decimal steps everywhere in
range (0.1 and 0.01 are exact in UDEC; a binary float only approximates them), the
UDEC12/UDEC16 fidelity above, and Split DTC's table economics (a UDEC12 code factors by
decimal digit place into 30 table entries per activation instead of a 1,999-entry table;
UDEC16 needs 40).

Honest costs, recorded the same day and kept here: the codes are decimal-exact, but the
per-group scale is binary16 and accumulation is fp32, so the scaled tensor is **not**
decimal-exact end to end. In cold streaming, U8 beat UDEC12 by about 1.9x, and a UDEC12
pack is about 49% more bytes than the same model at U8. The campaign plan exists
precisely to weigh those costs against live throughput before any promotion.

---

## 2. Accepted local inputs

All parsing happens in the browser, streaming. The converter never holds a whole
checkpoint's fp32 expansion in memory (section 5).

### 2.1 safetensors — NATIVE format knowledge, PORT reader

- Layout: 8-byte little-endian header length, a JSON header mapping tensor name to
  `{dtype, shape, data_offsets}`, then raw tensor bytes. Sharded checkpoints add a
  `model.safetensors.index.json` weight map; the browser flow accepts the index plus its
  shards as a multi-file pick.
- Dtypes the converter must read: BF16 (the common case), F16, F32. Integer embeddings
  and exotic dtypes are refused with a plain message, not silently mangled.
- The reader is a straightforward port: the native converters already consume bf16
  checkpoints (the Glimmer and Little Nemo packs on record were built from them).

### 2.2 GGUF — NEW reader, NATIVE destination

- Layout: `GGUF` magic, header metadata key-values, tensor infos, then tensor data,
  much of it already quantized in GGUF's own block formats (Q4/Q6/Q8 families and
  others).
- Conversion means dequantizing GGUF blocks back to a float stream and requantizing
  into `.nq2`, tensor by tensor. Each GGUF quant type needs its own dequantizer; that
  is real, bounded, unglamorous work, and it is NEW. Until a type's dequantizer lands,
  files using it are refused by name.
- Honesty rule: a GGUF to `.nq2` conversion is a *re*quantization. The pack's manifest
  records the source format so nobody later mistakes the child for a from-bf16 original.

### 2.3 An existing .nq2 pack — NATIVE

- A pack can be re-seated as-is (no conversion), re-quantized to another width or
  family (decode, then the standard quantize pass), or used directly as a breeding
  parent. The container reader is `up_open` / `ud_open` natively, with their full
  header validation discipline; the wasm port keeps every check.

### 2.4 The architecture question (read this before promising a seat)

A pack is architecture-shaped: tensor names, counts and shapes belong to a specific
model family. The NTSE engine today speaks **Glimmer** (validated end to end) and
**Little Nemo** (workstation). Seating an arbitrary checkpoint (say, a Qwen3 download)
requires engine support for that architecture, which is NEW work per architecture and
belongs to workstream 1's roadmap, not to this converter. The converter's contract is
therefore precise: it will convert any accepted input into a correct `.nq2` pack and say
exactly which architectures the seated engine can run. A pack the engine cannot run is
still a valid, downloadable artifact (and a valid breeding parent); it is never
presented as a live seat. The demo flow in the page today uses synthetic tensors shaped
like a tiny generic model, labelled as such.

---

## 3. The .nq2 container, as the converter writes it

Everything in this section is **NATIVE**: it is the format of record, specified by
`main/tools/plusone/u_pack.h` (uniform family) and `main/tools/plusone/u_dec.h` (UDEC
family) in the NTSE repo, and validated by `pk_check` / `up_deep_check` / `ud_deep_check`.

- Container: `.nq2` version 3, block (group) size 128, 256-byte alignment of every
  tensor's code and scale sections.
- Header: magic `NQ2\0`, version, block, entries (`1 << bits`), total weights, total
  groups, tensor count, the per-tensor group-count table, the **generation ID**, the
  family flags (**8** uniform, **16** plus-one, **32** UDEC), then six u32 slots
  (bits, qmax-or-hmax, offset-or-hmax, scale format 1 = binary16, alignment 256,
  reserved 0), the body offset, and the tensor table (name, rows, cols, groups per row,
  code offset/bytes, scale offset/bytes).
- Per tensor: codes first, then scales, each section 256-aligned; the file ends exactly
  at the last tensor's scales. A short final group is padded with the zero code.
- **Generation ID (the hash chain of a pack):** FNV-1a 64-bit from the fixed seed
  `1469598103934665603`, over the family tag (`NQ2U` / `NQ2D`), bits, tensor count, then
  per tensor (name, rows, cols), then per tensor its code bytes and scale bytes. The
  generation is a pure function of the pack's content: recompute it from the file bytes
  and it must equal the header, or the pack was changed after it was written. This
  recompute is the **birthmark check**, and the browser runs it on every pack it writes,
  in the page, before offering the download.
- **Deep check as acceptance test:** a browser-written pack is not "done" when the bytes
  are written; it is done when the ported deep check passes over it (shapes, byte
  counts, scale finiteness, padding discipline, generation recompute). The native
  checkers are the spec; the port must agree with them pack for pack.

### 3.1 The uniform recipe (flags 8) — NATIVE

Per row, per group of 128 consecutive weights along the row:

- `qmax = 2^(b-1) - 1` (7 / 31 / 127 / 2047 for U4 / U6 / U8 / U12); levels are the
  symmetric range `-qmax..+qmax`.
- `m = max|w|` over the group's real weights; scale `s = m / qmax` (1.0 if `m = 0`),
  stored as binary16 round-to-nearest-even; decode uses the stored scale exactly.
- `q_k = rint(w_k / sd)` (ties to even), clamped to `[-qmax, +qmax]`; stored code
  `c_k = q_k + 2^(b-1)` (offset binary; code 0 is never written; padding takes the zero
  code `2^(b-1)`).
- A group whose scale underflows binary16 to zero is stored with scale 0 and every code
  equal to the zero code; nothing ever divides by it.
- Byte packing: U8 one byte per code; U4 low nibble = even index; U6 and U12 as
  little-endian bit streams (code k at bits `width*k`).
- Rows containing NaN or Inf are refused by the writer, always.

### 3.2 The UDEC recipe (flags 32) — NATIVE

Same container, same group discipline; the number itself is decimal:

- UDEC8: values `±D.D`, exact tenths, count `t` in `[-99, +99]`, 199 levels, one byte
  per code. UDEC12: `±D.DD`, exact hundredths, count in `[-999, +999]`, 1,999 levels,
  12-bit codes. UDEC16: `±DD.DD`, exact hundredths, count in `[-9999, +9999]`, 19,999
  levels, a plain uint16 stream.
- Per group: `sd = max|w| / vmax` with `vmax = 9.9 / 9.99 / 99.99`, stored binary16;
  `code_k = rint((w_k / sd) * step)` with `step = 10` (UDEC8) or `100` (UDEC12/16),
  clamped to the count range; stored code is the count in offset binary (zero code =
  hmax). Decode: `w'_k = (code_k - hmax) / step * sd`.
- Underflowed scale: scale 0 and all zero codes, same rule as the uniform family.

### 3.3 The converter pipeline, step by step

1. **Open and inventory** (PORT): stream the input's header only; build the tensor list
   (name, shape, dtype, byte range). Refuse early and plainly: unknown dtype, truncated
   file, architecture the visitor did not expect (show the tensor names found).
2. **Plan** (PORT): choose family and width (default UDEC8); compute the output tensor
   table, group counts, and exact output size before writing a byte.
3. **Quantize pass** (PORT, WebGPU-accelerated per section 4): for each tensor, for each
   row, for each group of 128: read the source weights once, compute absmax, derive the
   binary16 scale, emit codes and scales. Rows are independent; groups are independent;
   the pass is embarrassingly parallel and streamable, and it is the only O(weights)
   step.
4. **Assemble** (PORT): write header, tensor table, codes and scales into the output
   (an OPFS file for real models; a Blob for the demo's toy sizes), computing the
   generation chain as the bytes land.
5. **Verify** (PORT): run the ported deep check over the finished pack, including the
   birthmark recompute from the written bytes. A failed check deletes the artifact and
   reports; it never downloads a suspect pack.
6. **Seat and/or download** (sections 6 and 8): the verified pack is offered for
   download and, on the visitor's word, seated.

Determinism rule for the whole pipeline: the same input bytes and the same settings
produce the same pack bytes and the same generation, on any machine, at any thread
count. The native tools already hold this line (their test batteries check hash
identity across 1 to 12 threads); the port inherits the obligation.

---

## 4. How WebGPU accelerates the quantize pass

**Native precedent:** the NTSE converters already have a GPU lane natively (the CUDA
scale-search converter behind `nq2_uconv`, `accel/build-gpuconv.bat`, and its design
note `research/docs/GPU-QUANTIZER.md`). GPU-assisted conversion is therefore PORT in
spirit: the web version re-implements the same idea in WebGPU/WGSL.

Where the GPU earns its keep in the quantize pass:

- **Absmax reduction** per group of 128: a workgroup per row-chunk, a tree reduction;
  this is the pass's only cross-weight dependency and it is tiny.
- **Scale search (optional recipe):** the native `u_conv.h` recipes search for a better
  binary16 scale per group than plain absmax (bounded clip search, occupied-lattice
  fit). On CPU that search is the expensive part of quality conversion; on GPU it is a
  per-group independent sweep, which is exactly the shape GPUs are for. The default
  absmax recipe stays the reference: with all options off, the native converter is
  byte-identical to `up_quant_row`, and the web converter must be too.
- **Code emission:** rint, clamp and the bit-stream packing are per-weight arithmetic
  with no dependencies; a compute shader emits packed codes directly into the output
  buffer layout the container wants.

Where the GPU does **not** help, said plainly: reading the source file (I/O bound;
OPFS and streamed fetches dominate), the header and table assembly (trivial), and the
FNV generation chain (a serial byte walk; it runs once, at memory speed, and can hash
each tensor's bytes as they are produced rather than in a second pass).

The fallback ladder, in order: **WebGPU compute → wasm SIMD → wasm scalar.** Every rung
must produce **byte-identical packs** for the same input and settings. That is the house
rule carried over from the DTC GPU brief: the GPU and CPU paths produce identical
hashes, or the difference is a documented, JD-approved move. A converter that quietly
produces different weights on different visitors' machines would break the generation
ID's meaning, so this rule is load-bearing, not decorative. (The one place care is
needed: floating-point division and `rint` ties in WGSL versus the C reference. The
quantizers are specified so the scale is a stored binary16 and every code derives from
division by that exact stored value; the port's test battery includes adversarial
groups: ties, subnormal scales, all-zero groups, short final groups.)

The same WebGPU layer (workstream 2) later serves inference; the converter uses only
its buffer and dispatch plumbing, not the DTC lanes.

---

## 5. Memory and streaming discipline (the performance charge)

- **Never materialize the model.** Peak memory target for conversion is
  O(largest tensor row-block + output staging), not O(model). The native tools stream;
  the port streams. A 30B checkpoint converts on a machine that could never hold it in
  fp32.
- **Storage:** real conversions stage input and output in OPFS (origin private file
  system, sync access handles in a worker), which reads at SSD speed and is not bound
  by the 4 GB wasm linear-memory wall. Converted packs persist there between visits
  (workstream 3's shard loader reads the same store).
- **Weights for inference live in GPU buffers**, outside wasm memory, sharded per
  tensor (WebGPU's default binding limit is 128 MB, which the per-tensor layout
  respects by construction). The wasm module conducts: orchestration, sampling, the
  PCHIE journal.
- **The UI never blocks.** Conversion, seating and breeding run in a Web Worker; the
  page stays at 60 fps for the being, which is, after all, the point of the site.
- **Progress is honest:** progress is reported per tensor from bytes actually written,
  never from a timer pretending to be a measurement.

---

## 6. Hemisphere seating: the seat.json contract

### 6.1 What exists natively — NATIVE

In the Tensorpets repo, `pchie_pet` (and the live `pchie_playground` over
`pchie_pet_session`) seats a pack and writes a `seat.json` snapshot
(format tag `tensor-pet-seat-v1`) that the prototype page loads. The seating sequence,
from `include/pchie_c/pet_seat.h` and `pet_session.h`:

- One pack is seated in **all three seats**: left hemisphere, right hemisphere, and the
  metacognate seat (journal events 11, 11, 3).
- The pack file's SHA-256 (streamed) is sealed into the journal through `feed_tensor`
  (event 3), after checking the file size every seat recorded agrees.
- Both live interpreters are then directed to bind the pack (event 12, twice).
- A sitting's every record is kept in `journal-sitting-NNNN.jsonl`; a new sitting opens
  a fresh chain and links the previous sitting's final head into its load records
  (event 0x74 family), refusing to link if the previous journal does not recompute to
  the head the sitting file names.
- The seat snapshot carries, per seat: family/bits, generation, tensor count, file
  SHA-256, file size and tensor-byte count; plus the metacognate seat, an `exchange`
  (what was said, the reply off the weights, engine timing), the `journal_head`, the
  captured `records` (kind + payload hex, so the page recomputes the head itself), the
  34 `emotion_names` and held `emotion` values, `mood` (valence/arousal with decided
  flags), and the pillars. The web edition's demo seat file (downloadable from the
  page today) carries these same fields, marked `"demo": true` with a provenance note,
  an empty records list and a zero journal head, because no live harness sealed it.

### 6.2 The browser flow — PORT, with one NEW piece

- Converting with the seat selector at **Both** (the default) seats the fresh pack in
  the left seat, the right seat and the metacognate seat, mirroring the native
  sequence. **Left only** / **Right only** exist so a second conversion can give one
  hemisphere a different parent; the unseated side keeps its previous pack.
- When the wasm PCHIE port (workstream 1) lands, seating performs the real journal
  events in the page's harness and the seat file becomes a true snapshot, identical in
  shape to the native one. Until then the page's seat files are labelled demo
  artifacts: correct shape, honest provenance, no sealed journal claimed.
- **The seat-width question, faced squarely:** the native prototype page enforces a
  U8-only rule for live seats (JD, Dec 6 2026: a U4 pack let one pack dominate from the
  first load), and it will refuse a seat file whose packs are not U8. The web
  converter's default family is decimal (JD, Dec 8 2026). These are different surfaces:
  the prototype's rule governs the prototype's live seat; the web edition's engine
  follows the web converter's ruling. The converter never relabels a pack to slip past
  a check: a UDEC seat file says UDEC, and if it is carried to the older page, that
  page's refusal is the correct behaviour. Whether the *web* engine should also adopt a
  minimum-fidelity seat rule (for example UDEC8 as the floor, since UDEC8 is U8-class)
  is an open question for JD, recorded in section 11.

---

## 7. Breeding: the recombinant step

### 7.1 What exists natively — NATIVE

- The breed pipeline of record (NTSE breed work, Dec 5 2026) produced the consortium's
  two validated child packs (U6 child gen `21f35069053f4c74`, U8 child gen
  `3a283b42b7ea3a85`, both kept by JD's ruling: "the only proven kids in existence").
  The recipe shape: decode both parents, recombine weight by weight, requantize into a
  fresh pack, and assign the child its own generation ID from its own bytes.
- A child is not believed until it passes its **birthmark battery**: the generation
  recomputed from the file bytes equals the header, and the child's first-token
  behaviour agrees with the reference on the standard prompt battery (the validated
  children and the UDEC12 conversion all passed 5/5 first-token agreement against both
  the bf16 reference and the U8 parent pack, with the transitive-claim wording kept
  precise where a conversion was pack-to-pack rather than from bf16).
- In this NTSE checkout, `nq2-merge-refine.c` is the pack-composition tool on record
  (it appends a refinement pack's tensors to a base pack and recomputes the merged
  generation, publishing atomically and never overwriting), and `nq2_uconv.c` /
  `nq2_udec_conv.c` are the from-checkpoint converters. The breed operator itself
  (the exact per-weight recombination rule of the validated children) lives in the
  breed work tree; porting it verbatim is PORT work, and until it is ported the
  browser must not claim to reproduce the native children.

### 7.2 The browser mapping — PORT / NEW, honestly split

- **Inputs:** the two seated packs (each already deep-checked at conversion time).
- **Decode:** both parents are decoded tensor by tensor through the ported decoders
  (the same code paths the engine uses), streamed, never both fully resident for real
  models.
- **Recombine:** per-weight recombination of the two decoded parents. The page's demo
  implements the simplest honest recipe, the per-weight mean, and labels it
  "demo recipe" in the UI and the log. The production recipe is the native breed
  operator, ported (PORT) once workstream 4 and the breed tree are reconciled; any
  additional recipes (weighted blends, per-layer picks) are NEW and ship only with
  their own validation batteries.
- **Requantize:** at the output format from the breed selector: **UDEC8 by default,
  UDEC12 the preferred step-up, UDEC16 available** (JD's ruling, section 1).
- **Verify:** the child's birthmark recompute runs in the page before the download is
  offered (the demo does this today, genuinely, over the written bytes). The
  first-token half of the battery needs a runnable engine and joins when workstream 1
  lands; until then a browser-bred child is labelled *birthmark-verified,
  behaviour battery pending*, in those words, wherever it is offered.
- **Outputs:** the child `.nq2`, and on request a child seat file (section 6) so the
  child can immediately sit in a hemisphere, here or in the native tools.

### 7.3 Download-back

- Packs and seat files download as Blobs with generation-bearing names
  (`tensorbeing-<format>-<generation>.nq2`, `tensorbeing-child-<format>-<generation>.nq2`),
  so two downloads can never silently collide on a visitor's disk, the lesson the house
  learned with APK names.
- With the visitor's consent, converted and bred packs also persist in OPFS, where the
  shard loader (workstream 3) can stream them into the engine on the next visit with
  no re-conversion. Persistence is opt-in and erasable from the page; the default is
  download-only.
- Nothing about the visitor's files, names or weights is transmitted anywhere. There
  is no endpoint to transmit to.

---

## 8. What the demo on the page today actually does

So that nobody has to guess: the converter panel in `web/index.html` / `web/app.js`
**runs today**, in the browser, with no build step. The converter core itself (the
quantizers, the writer, the generation chain) lives in `web/converter.js`, loaded
before `app.js`, so the headless verifier below exercises the exact code the page
runs. It implements, in JavaScript, the
genuine uniform and UDEC quantizers (group 128, binary16 scales, offset-binary codes,
ties-to-even rounding matched to `u_pack.h` / `u_dec.h`), the genuine `.nq2` v3 writer,
and the genuine FNV-1a generation chain. Its input is synthetic tensors seeded from the
picked file's name and size (the file itself is read only for name, size and magic
bytes: GGUF, safetensors and NQ2 headers are detected and reported). It seats both
hemispheres by default, breeds by the labelled demo recipe (per-weight mean), runs the
birthmark recompute over every pack it writes, and downloads real `.nq2` artifacts and
a contract-shaped `seat.json`. The core is verified headlessly by
`web/verify-converter.mjs` (run `node web/verify-converter.mjs`): all six
formats produce packs whose generations recompute to a match from their written bytes,
a breed runs end to end with its own matching birthmark, and decoded error shrinks
with width exactly as the recipes predict.

What the demo is **not**: it does not parse a real checkpoint, does not use WebGPU, and
does not run a model. Each of those is designed above and marked PORT or NEW. The UI
carries the `demo` badge at the panel head and repeats the label at every step.

---

## 9. The campaign plan: UDEC8 first, UDEC12 on proof

Phase one exists to answer one question with numbers: **how fast is the decimal
pipeline, end to end, in a browser?**

Measurements to take on UDEC8, on reference hardware JD can reproduce (his workstation
and the RG556 class of device):

- **Tokens in / tokens out:** decode throughput (tokens/sec) and prefill throughput
  (tokens/sec) of the web engine on a UDEC8 pack, at a fixed prompt set, reported with
  the pack's generation so the numbers are tied to an artifact.
- **Conversion throughput:** weights/sec of the in-browser quantize pass (each fallback
  rung measured separately), and wall time for a 1B-class model end to end.
- **Streaming cost:** time to first token from OPFS-resident shards versus from a cold
  download, per shard size.

Promotion rule (JD's, restated as a gate): when UDEC8's throughput is measured and
judged really good, **UDEC12 becomes the preferred working format** (the converter's
default and the breed selector's default move to UDEC12; UDEC8 remains the
performance option). The fidelity case for the promotion is already measured
(section 1); only the performance evidence is outstanding. Until the gate is passed,
no default moves. When it is passed, the change is a defaults change in exactly two
places (the two selectors) plus this paragraph, and the measured numbers that earned
it are recorded here.

---

## 10. Status of every step

| Step | Status | Where it lives / lands |
|---|---|---|
| `.nq2` container, uniform + UDEC recipes | NATIVE | NTSE `u_pack.h`, `u_dec.h`; spec in NTSE `research/docs/` |
| Generation ID + deep check | NATIVE | `up_deep_check`, `ud_deep_check`, `pk_check` |
| From-bf16 conversion (native) | NATIVE | `nq2_uconv.c`, `nq2_udec_conv.c`, plusone converters |
| GPU quantize assist (native CUDA) | NATIVE | NTSE `accel/` GPU converter lane |
| Pack composition | NATIVE | `nq2-merge-refine.c` |
| Breeding (validated children) | NATIVE | NTSE breed work tree, Dec 5 2026 records |
| Seating + seat.json | NATIVE | Tensorpets `pchie_pet`, `pchie_pet_seat_all`, `pet_session` |
| JS quantizers/writer/generation (demo) | DONE (this workstream) | `web/app.js`, synthetic inputs only |
| safetensors reader in browser | PORT | converter worker, workstream 4 |
| GGUF reader + dequantizers | NEW | converter worker, per-quant-type |
| Real conversion in browser (CPU/wasm) | PORT | converter worker over the ported recipes |
| WebGPU quantize pass | PORT | workstream 2 plumbing + workstream 4 shaders |
| Seat events in the page (live journal) | PORT | workstream 1 (wasm PCHIE) |
| Breed operator port | PORT | from the breed work tree, with its battery |
| First-token battery in browser | PORT | workstream 1 engine + the Dec 4 prompt set |
| Engine support for new architectures | NEW | workstream 1, per architecture |
| Hosted weights for first visits | RESERVED | not designed to build; JD's ruling pending |

---

## 11. Open questions, reserved for JD

1. **Web-engine seat floor:** does the web engine adopt a minimum seat fidelity
   (UDEC8 as the floor is the natural candidate), mirroring the prototype's U8 rule in
   decimal terms?
2. **Hosted weights:** still reserved. If ever opened, the manifest-and-shard design
   (workstream 3) already covers delivery; the question is purely whether to offer it.
3. **Breed recipes beyond the native operator:** weighted or per-layer recombination
   ships only with validation batteries JD approves.
4. **Architecture order:** after Glimmer and Nemo, which architecture earns engine
   support first for the web edition (Qwen3-1.7B is the standing candidate from the
   Dec 8 size survey)?

---

## 12. Testability: JD runs this himself

The site is directly testable today, not just designed. From the repo root:

```sh
python3 -m http.server 8000 --directory web
# open http://localhost:8000/
```

(Opening `web/index.html` as a file also works for most of the page; the local server
is the reliable route for the storage and WebGPU probes, and for OPFS when it lands.)

Click-through checklist for the current build:

1. The being renders, bounces on click, and can be renamed and recolored; the emotion
   panel drifts; the pillars show.
2. Chat answers, labelled scripted; "Feed a tensor snack" nudges the emotions and
   writes a journal entry.
3. The Journal panel's **Verify chain** reports PASS over every entry, including the
   entries the converter adds.
4. Engine Room probes report this browser's real WebAssembly / WebGPU / storage facts,
   and label the unlanded pieces as scaffolds.
5. Converter: pick any file (a real `.safetensors`, `.gguf` or `.nq2` if handy; any
   file at all works for the demo). Its kind is detected and reported. Press
   **Convert**: the log shows the UDEC8 default, both hemispheres seat, and the
   birthmark check reports MATCH. Download the pack and the seat file; both are real
   artifacts with the generation in their names/fields.
6. Press **Breed the hemispheres**: a child pack is produced at UDEC8 (change the
   output selector to UDEC12 to see the preferred step-up), its birthmark reports
   MATCH, and it downloads.

Acceptance tests for the real converter, when the PORT rows land: (a) byte-for-byte
agreement with the native converters on a reference checkpoint, per format; (b) the
native `pk_check` accepts a browser-written pack without a murmur; (c) a browser-bred
child passes the full birthmark battery, first tokens included, once the engine is in
the page; (d) the WebGPU and CPU quantize rungs produce identical generations on the
adversarial-group battery (ties, subnormal scales, zero groups, short groups).

---

*Direction by JD. Design and demo implementation by Elfie (Muse Wonder), workstream 4.
Format facts are cited from the NTSE and Tensorpets sources named inline; measured
claims are the Dec 7 2026 NTSE UDEC battery's, kept at the size they were measured.*
