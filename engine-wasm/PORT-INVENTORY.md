# TensorPets-Web, engine-wasm: Port Inventory

Workstream 1 of 4: the NTSE engine + PCHIE being layer, ported to wasm32 with
stock clang. No Emscripten anywhere (no emcc, no EM_ASM/EM_JS, no vendor
headers or macros); the libc surface is an in-house shim (LithoRoot
doctrine). Runtime code is pure C. No model weights live in this repo.

> **Rename note (2026-12-08, JD's ruling: they are Tensor Beings, not pets).**
> The vendored pet-layer files and API were renamed in place in this repo:
> `pet_seat.c` -> `being_seat.c`, `pet_session.c` -> `being_session.c`,
> `pet_engine_setup.c` -> `being_engine_setup.c` (and the matching
> `pchie_c/` headers), `pchie_pet_*` -> `pchie_being_*`, and every
> `tpw_pet_*` export -> `tpw_being_*`. Entries below keep the names as they
> stood when each piece was vendored and wired, as the provenance record;
> read pet names below as their being- successors. The vendored contents
> therefore differ from upstream by exactly this rename (plus the flag-32
> divergence recorded in place); error strings, the `pet: ` memory speaker
> tag and the `PET-STATE` canonical header were renamed with everything
> else (`being: `, `BEING-STATE`).

- Date: 2026-12-08
- Sources (fresh clones; unmodified except the one marked divergence in
  `nq2_stream.c`, see the seat-gap section):
  - NanoTensorStreamEngine-o2 @ 3d95ad6
  - bolt-pch-ie @ cf39b50
  - Tensorpets @ f5e2fb5 (pet files byte-identical to bolt-pch-ie; bolt-pch-ie
    is the single vendoring source)
  - bolt-pchie reflective-functions work (Stage A, 2026-12-08) @ 9dba1de +
    2528001: `include/pchie_c/reflect.h` and `src/harness/reflect.c`,
    vendored byte-identical as `src/pchie/include/pchie_c/reflect.h` and
    `src/pchie/reflect.c` (Stage C, below). Stage A touched no other
    vendored file (outside the new module it changed only its Makefile,
    CLAIMS.md and its own test), so no other vendored source moved.
  - bolt-pchie rest & dream work (2026-12-08) @ ecab57e, branch
    `rest-dream-functions-2026-12-08` (based on the reflective-functions
    branch): `include/pchie_c/dream.h` and `src/harness/dream.c`, vendored
    byte-identical as `src/pchie/include/pchie_c/dream.h` and
    `src/pchie/dream.c` (the dream port, below). That work likewise touched
    no other vendored file (outside the new module: its Makefile, CLAIMS.md
    and its own test).
  - bolt-pchie body schema work (2026-12-08) @ 502b72d, branch
    `body-schema-2026-12-08` (based on the rest & dream branch):
    `include/pchie_c/body.h` and `src/harness/body.c`, vendored
    byte-identical as `src/pchie/include/pchie_c/body.h` and
    `src/pchie/body.c` (the body port, below; `cmp`-verified against the
    native worktree). Its one cross-module touch is the garment
    vocabulary widening in the native `reflect.c` (10 words to 24),
    which the vendored `reflect.c` does NOT carry: the body module
    never reads the vocabulary (it splits the decided record's own
    garment words), so the port needs nothing from it. The vendored
    `reflect.h`, `pillars.h`, `chain.h` and `common.h` are
    byte-identical to the body branch's, so `body.h` compiles against
    them unchanged.
- Toolchain: LLVM 20.1.8 (official Linux-X64 tarball), `clang --target=wasm32`
  + `wasm-ld`. Build: `./build.sh` (see BUILD-REPORT.md). Smoke: `node
  test/smoke.mjs`, self-test ALL PASS, 0 failures (106 check() calls in
  `src/tpw_api.c`: 100 print individual PASS lines, the other 6 are the
  libm spot checks, which fail the run without printing; the first build
  report's "32" understated the original battery, which counts 35). The
  body port (below) adds a sixth self-test session with 17 more check()
  calls, for 123, likewise ALL PASS. The mirror rewire (below) then
  replaced session 4's two fail-closed mirror checks with the new
  contract's five (fail-closed only with no session; a bootstrapped
  body reflects with no avatar; a PROPOSED record adds no self-image
  layer; after DECIDE both layers, the body wearing shirt/trousers/
  shoes), for 125, likewise ALL PASS.

## JD's format rulings, as implemented

1. (2026-12-08) The DECIMAL family leads. Default conversion path = UDEC8;
   preferred methods UDEC8, UDEC12, UDEC16 (`u_dec.h`, container flag 32,
   generation tag "NQ2D"). The uniform U4/U6/U8 ladder (flag 8) remains
   supported as the secondary path. Port priority followed the ruling: the
   UDEC decode path and its Split DTC lanes were compiled and smoke-tested
   first; the uniform path follows and also passes.
2. (2026-12-08) Default pipeline: UDEC8 converts seated as BOTH hemispheres;
   recombinant output defaults to UDEC8, with UDEC12 the preferred step-up.
   In the port: `TPW_DEFAULT_SEAT_BITS = 8` over family 32, and the
   default pipeline seats through the harness's own seat route
   (`tpw_pet_seat` -> seat_all), journal-sealed, since the flag-32
   extension below. `tpw_pet_seat_udec()` remains as a lighter
   adapter-level bind (no seating ceremony, not sealed).

## The UDEC seat gap, and the port's fix (2026-12-08)

**The finding (at the vendored HEADs).** Upstream
`src/harness/nq2_stream.c` (vendored as `src/pchie/nq2_stream.c`) accepted
only the uniform family: pack acceptance required `flags == 8 && sfmt == 1
&& (bits == 4 || bits == 6 || bits == 8)`. Every harness seat route verifies
through nq2_stream:

- `pchie_pet_session_seat` -> `seat_all` -> stream + verify (uniform only),
- `pchie_metacognate_system_load_hemisphere_pack` -> `verified_for_seat`,
- `pchie_metacognate_system_switch_hemisphere_pack` -> `verified_for_seat`
  (the directed path also verifies first at this HEAD; the port tried it and
  its refusal, "nq2_stream: not a valid uniform .nq2 pack (v3, block 128,
  flag 8)", is the direct evidence).

So UDEC packs were refused by pet seat/session at the source HEADs, even
though JD's ruling makes UDEC8 the default seat format. The port initially
seated UDEC by a port-level ceremony (`tpw_pet_seat_udec`: family deep
check + adapter verify-then-bind), which worked but was NOT journal-sealed,
because the harness cannot seal what its stream verifier cannot read.

**The fix (JD authorized, 2026-12-08, web tree only).** The port's copy of
`nq2_stream.c` now carries the port's ONE deliberate divergence from the
vendored sources, in three sites marked `[TPW-DIVERGENCE]` in the file,
with a full note at its top:

1. `pchie_nq2_open` accepts flag 32 (bits 8/12/16) beside flag 8; the pack
   struct records the family.
2. A flag-32 pack is verified at open by NTSE's own UDEC reader:
   `ud_open` (header and tensor-table discipline: shapes, group counts,
   byte counts, alignment, ordering, exact end of file) plus
   `ud_deep_check` (every payload: code ranges, scale sanity, padding and
   zero-scale groups, and the full generation-hash recomputation). A pack
   that fails either is refused at open, so no seat route can bind an
   unverified UDEC pack.
3. `pchie_nq2_stream_all` folds the family's own generation tag ("NQ2D"
   for decimal, "NQ2U" for uniform, exactly as NTSE's converters fold
   them); the chain's structure is otherwise unchanged, so the streamed
   recomputation a seat performs is the same chain `ud_deep_check`
   verifies.

Nothing else in the harness changed: `metacognate.c`, `pet_seat.c` and
`pet_session.c` remain byte-identical, because every seat route (the seat
guard, `verified_for_seat`, the verify memo) already funnels through this
one reader. A UDEC seat now seals exactly like a uniform seat: FEED_HEMI
records carrying the pack's generation, tensors and width, the file-hash
FEED_TENSOR, and LOAD_PACK / LOAD_PACK_DONE around the directed bind. The
self-test proves it end to end (session 2 of the battery: seat, journal
inspection, JSONL write + replay-verify), proves a one-byte-corrupted
UDEC8 pack is refused by the verifier, the seat route and the adapter bind
with the journal and the good binding untouched (session 3), and proves
the uniform U8 seat is unchanged.

Two honest costs, stated plainly. (a) For a decimal pack, `pchie_nq2_open`
is a full read (the deep check), so the seat guard's "reads only the
header, so it is cheap" property now holds for uniform packs only; no
verdict changes, only the guard's cost for flag 32. Upstream may hoist
the deep check to stream time if it prefers the cheap guard; the port
prefers refusing before anything is handed out. (b) `pet_seat.c`'s
human-readable seat line prints the width as `U<bits>` for both families
(a UDEC8 seat prints "U8"); the sealed records themselves carry the
generation, which is unambiguous. Cosmetic; left as upstream wrote it.

**Upstream convergence, for the PCHIE lane:** apply
`engine-wasm/nq2-stream-flag32.diff` to bolt-pch-ie's
`src/harness/nq2_stream.c` (the three marked sites above; the diff was
verified to apply to the pristine upstream file and reproduce the port's
file byte-for-byte), put NTSE's `main/tools/plusone/u_dec.h` and
`u_pack.h` on the include path as `plusone/u_dec.h`, and refresh the
"uniform" wording in `nq2_stream.h` (the module comment and the
`pchie_nq2_bits` comment); no other harness file needs to change, because
every seat route already funnels through this one reader, and the
Tensorpets copy of the pet files takes the same diff, its `nq2_stream.c`
being the same file.

**Stage C re-verification (2026-12-08):** the Stage A reflective-functions
clone did not change `nq2_stream.c` upstream (0-line diff against cf39b50),
the re-vendor for Stage C left the port's file untouched, and
`nq2-stream-flag32.diff` was re-checked in a scratch directory: it applies
to the pristine upstream file and reproduces the port's file byte-for-byte,
exactly as previously established.

## NTSE live engine inventory

`main/tools/nq2_glimmer_live.c` (2,480 lines) is the live engine and is
heavily platform-bound. It is NOT the v1 port subset; the pack + DTC layers
beneath it are. Evidence and dispositions:

| Dependency in nq2_glimmer_live.c | Evidence | Disposition |
|---|---|---|
| Positional file streaming of weights | `pread()` row-block reads, lines 193-197, 376-389; `win_pread.h` shim include, line 120 | REDESIGN (later): the forward pass, when ported, reads through the memfs ref entries instead of an fd |
| Thread pool for GEMM | `pthread_create` workers, lines 487-492 | STUB for now: the port is single-threaded; batch invariance makes results identical |
| Windows overlapped I/O / VirtualAlloc arena | win32 branches throughout | DROP for wasm (POSIX-in-browser has no counterpart; the memfs + allocator replace it) |
| Vulkan / GPU resident paths | vk headers, device code | REDESIGN: owned by workstream 2 (`webgpu/`) |
| Serve mode (sockets) | serve entry points | DROP for the web build (the page is the server) |
| Directory scan for safetensors shards | `opendir/readdir` + pread header parse | REDESIGN (later): the JS loader feeds named buffers; no directory walk inside the module |
| Transformer forward (attention, KV, sampling) | the bulk of the file | REMAINS: next milestone, stands on the decode + DTC layers ported here |

What WAS ported from NTSE, and how:

| Source | Disposition | Notes |
|---|---|---|
| `tools/plusone/u_dec.h` | KEEP (vendored byte-identical, runs on the memfs stdio shim) | The lead path. `ud_open/ud_read_tensor/ud_decode_row/ud_quant_row/ud_deep_check` all exercised by the self-test for UDEC8 and UDEC12 |
| `tools/plusone/u_pack.h` | KEEP (vendored byte-identical) | Secondary path: `up_open/up_read_tensor/up_decode_row/up_deep_check` exercised for U8 |
| `tools/plusone/u_dtc_dec.c` | REDESIGN (extraction) | Its `tjob`/`ajob` kernels were lifted into `src/ntse/udec_dtc_lane.h` as single-threaded loops (`tpw_udec_dtc_build`, `tpw_udec_dtc_run`); the bench harness (threads, timing, main) stays behind. Summation order is the harness's own, so results are thread-count independent by construction |
| `tools/plusone/u_dtc_sgn.c` | KEEP LATER | The uniform family's sign-split DTC tool; the uniform lane in v1 uses `u8_dtc.h` (below). Port when the forward lands |
| `tools/u8_dtc.h` | KEEP (vendored byte-identical) | Header-only U8 DTC; scalar path `u8t_row_c` exercised vs decode-row control |
| `tools/u8_direct.h` | KEEP (vendored) | Direct-decode dot header, available to the forward port |
| `tools/plusone/u_fused.h` | KEEP (vendored byte-identical) | Its AVX path is behind `#ifdef __x86_64__`; the portable C path compiles unmodified on wasm32 |
| `tools/glimmer_tok.h` | KEEP (vendored, not yet wired) | Tokenizer; its one `fopen` (table load) works on memfs once the JS loader feeds the table. Wiring waits for the forward |
| `ntse_speed.h`, `ntse_prefix.h` | KEEP (vendored) | Speed/prefix helpers the live engine and tools share |

## PCHIE being layer inventory

Vendored byte-identical from bolt-pch-ie (pet files are byte-identical in
Tensorpets, so there is one canonical source):

| Source | Disposition | Notes |
|---|---|---|
| `src/core/chain.c`, `src/sha256.c` | KEEP | Pure C, no platform calls |
| `src/common.c` (`pchie_buf`, `pchie_err_set`) | KEEP | Pure |
| `src/harness/pillars.c` | KEEP on shim | Uses `fopen/fsync(fileno(f))/rename` + a directory fsync; fsync is a no-op over the memory store (documented below) |
| `src/harness/metacognate.c` | KEEP on shim | Only platform surface in its POSIX branch is `stat()` (served by memfs stat); pack verification streams via `nq2_stream` (see the seat-gap section) |
| `src/harness/nq2_stream.c` | DIVERGED (marked) | The port's one deliberate divergence: the flag-32 extension (three sites marked `[TPW-DIVERGENCE]`, diff enclosed as `nq2-stream-flag32.diff`); everything else in the file is byte-identical to upstream. See the seat-gap section |
| `src/harness/pet_seat.c`, `pet_session.c`, `pet_engine_setup.c` | KEEP | The seat/session logic; runs end-to-end in the self-test (seat, verify, journal write, journal replay-verify) |
| `src/harness/interleave_text.c` | KEEP | `metacognate.c` calls `pchie_it_stream_free`; vendored to satisfy it |
| `src/harness/reflect.c` + `include/pchie_c/reflect.h` (Stage A @ 9dba1de) | KEEP (vendored byte-identical) | The reflective functions: avatar record, mirror, meditate, contemplate. Depends only on already-vendored `chain`, `common`, `pillars` and `sha256`; no new platform surface (its stdio is the avatar file save/load, served by the memfs shim like the pillars). Wired in Stage C: the session-held avatar is bound to the session's journal (`g_sess.sys.journal`), meditate/contemplate run over the session's pillars and that same journal, so their act seals (events 23/24, and the avatar's 25/26) land in the session log the journal write/verify path already exports. API: `tpw_pet_avatar_propose_default/decide/decide_default/state`, `tpw_pet_mirror` (+ form/parts/garments/digest getters; REWIRED 2026-12-08 at the boundary only, the vendored module untouched: the mirror now reflects the session's body and layers the decided record over it, with mirror body getters alongside; see "The mirror rewire" below), `tpw_pet_meditate` (+ journal length/window/emotion getters), `tpw_pet_contemplate`, `tpw_pet_contemplate_decide` (the named bypass; upstream always refuses and the boundary passes the refusal through). Fail-closed throughout: plain -1 + `tpw_last_error`, no invented defaults |
| `src/harness/dream.c` + `include/pchie_c/dream.h` (rest & dream work @ ecab57e) | KEEP (vendored byte-identical) | The rest & dream functions: rest, sleep, dream, wake as harness operations (Gizmo Addendum v0.3 + JD's wake-ponder amendment). Depends only on already-vendored `chain` and `common` (and `sha256` through chain.h); no stdio, no new platform surface at all. Wired like Stage C: the session-held dreamer is bound to the session's journal (`g_sess.sys.journal`), so its seals (events 27 REST, 28 SLEEP, 29 DREAM, 30 WAKE, 31 PONDER OWED) land in the same session log. The dream's episodic snapshot is built in `tpw_api.c` from the session's captured record log (`g_sess.log`: journal index + payload length per record); record contents are never read at the boundary, and an incomplete capture (the log's oom flag) refuses the dream. API: `tpw_pet_rest`, `tpw_pet_sleep` (+ `tpw_pet_sleep_id`), `tpw_pet_dream` (+ id/sleep-id/fragments/fragment/eligible/termination/generated getters), `tpw_pet_wake` (+ dreamt/ponder-owed/dream-id/sleep-id getters), `tpw_pet_dream_state`, `tpw_pet_dream_set_model`. The wake-ponder citation is reported as OWED, never as executed: ponder is not a native op yet, at either layer. Fail-closed throughout: plain -1 + `tpw_last_error` |
| `src/harness/body.c` + `include/pchie_c/body.h` (body schema work @ 502b72d) | KEEP (vendored byte-identical) | The modular body schema (Gizmo Modular Body System Brief v0.1, section 7's AvatarState): the harness-held AnimState, its six components, the deterministic expression composer, and the appearance read through the bound avatar record. Depends only on already-vendored `chain`, `common`, `reflect` (the avatar state/record reads) and `sha256` (through reflect.h); no stdio, no new platform surface at all. Wired like Stage C and the dream port: the session-held body is bound at `tpw_pet_open` to the session's avatar (`g_avatar`) and journal (`g_sess.sys.journal`), and `pchie_body_open` seals the BODY_BOOTSTRAP (event 33) exactly once on the first open of a stateless body, never re-sealed (a restored body is marked opened without sealing); `tpw_pet_close` resets the binding with the session. Its transitions seal BODY_STATE (event 32). Event 31 is the dream module's PONDER OWED; the body's codes were ratified natively as 32/33 for that reason. API: `tpw_pet_body_snapshot` (+ `is_open`), the appearance getters (`appearance_state`, `form`, `digest`, `outfit_count`/`outfit`, `accessory_count`/`accessory`), the AnimState getters (position, facing, posture, activity, animation, frame, tick lo/hi, clip tick), the component getters (`component_count`, `comp_present`, `comp_anchor_x/y`, `comp_part`), the composed-expression getters (`expr_top`, `expr_top_value`, `expr_eye/mouth/head/posture_mod/arms/indicator`), the verbs `tpw_pet_body_tick`, `tpw_pet_body_step`, `tpw_pet_body_apply`, `tpw_pet_body_update_expression`, and the ten vocabulary name getters. The page reports the room's activity execution through these verbs (one step per completed journey with the full anchor delta, one apply per pose, one tick per page tick, one alignment apply when the engine loads) and reads the worn outfit from the body's appearance getters; the gaps in that agreement are named in BUILD-REPORT.md. Fail-closed throughout: plain -1 + `tpw_last_error` |
| `src/harness/glimmer_process.c` | REDESIGN | fork/exec/pipe child-process engine driver (CreateProcess on Windows). A browser tab has no child processes: replaced by the in-process adapter, `src/tpw_adapter.c`, behind the same `pchie_rec_interp_ops` table |

## The generation campaign (2026-12-08, JD's order: builds 1 to 5)

Generation landed as the port's OWN new modules (not vendored; there is
no upstream counterpart yet, so there is nothing to diverge from... the
convergence direction runs the other way, and the C shapes here follow
JD's pipeline rule: the native-shaped C interface first, the web bridge
wearing the same shape):

| Module | What it is |
|---|---|
| `src/gen/qwen_tok.{h,c}` | Qwen-family byte-level BPE tokenizer in pure C. The definition is NOT compiled in: `qwen_tok_load` consumes a compact QWT1 table generated from a checkpoint's tokenizer.json by `test/make_qwen_tok_table.py` (3,170,792 bytes for Qwen2.5-1.5B-Instruct; the same loader serves Qwen3's table). Byte-exact parity against the reference `tokenizers` library: 76/76 fixed corpus cases and 3000/3000 seeded fuzz cases on BOTH checkpoints, encode and decode (`test/tok_test.c`, vectors in `test/tok-vectors/`). One stated limit: tokenizer.json declares an NFC normalizer; this encoder does not renormalize and expects NFC input. |
| `src/gen/qwen_fwd.{h,c}` | The Qwen2.5 forward pass (Qwen2ForCausalLM: 28 layers, hidden 1536, 12q/2kv GQA, head_dim 128, intermediate 8960, RoPE theta 1e6 rotate-half, RMSNorm eps 1e-6, SwiGLU, q/k/v biases, tied embeddings) over a packed U4 pack (flag 8 only), computing on the packed weights through NTSE's `u_pack.h` surface: codes stream in row blocks and decode on the fly, nothing is expanded wholesale. KV cache bounded at 2048 positions, push fails closed beyond it. Verified natively against an independent same-pack numpy reference: identical greedy ids, token for token (`test/fwd_test.c`). No bf16 reference exists on the bench (no torch), so pack-vs-bf16 divergence is unmeasured, not assumed. The U4 pack is coarse (manifest rel L2 median 0.126) and the verified output shows it early ("The capital of France is 1"); that is the pack speaking, both implementations agree. Speed is scalar-doctrine: about 5.3 s/token natively on the shared bench; this is a correctness build. |
| `src/pchie/being_gen.c` + `include/pchie_c/gen.h` | GENERATE as a harness operation, shaped like the dream/body modules: bound to the session journal, fail-closed, one terminal seal per generation. Event code **34 GENERATE** (the ledger now runs: reflective 23..26, rest/dream 27..31, body 32/33, generate 34). Payload: pack generation hash, the caller's seed, prompt token count + SHA-256 over the prompt ids, the sampling parameters in milli fixed point, the produced token ids (EOS included), the stop reason. Sampling is the module's own splitmix64 stream seeded ONLY from the sealed seed; temperature 0 is greedy argmax, ties to the lowest id. Hard caps: 512 produced tokens, 4096 prompt tokens. A failed generation seals nothing. Prompt construction is the CALLER's business (persona conditioning is composed into the prompt string by the caller; the seal hashes the exact prompt ids used). |
| `src/tpw_api.c` generation section | The boundary: `tpw_being_gen_init` (opens the forward on a memfs pack path, loads the QWT1 table from a memfs entry, opens the gen handle bound to the session journal when one is open; rebound at every `tpw_being_open`, unbound at `tpw_being_close`), `tpw_being_gen_begin` (prompt as bytes, the u64 seed as two 32-bit halves), `tpw_being_gen_next`, `tpw_being_gen_output_text` (the decoded text so far; the stop tokens are skipped in this TEXT surface only, the sealed ids carry them), `tpw_being_gen_state` (the page contract's numbering: 0 unbound, 1 ready, 2 generating, 3 done, -1 error; the module's own 0/1/2 is translated at this line), plus stop-reason and output-id getters and `tpw_being_gen_close`. |

Two honest scopings. (a) Generation v1 does NOT run through the
adapter's `interpret` op or the metacognate compose placeholder: the
gen handle binds the pack given to `tpw_being_gen_init` directly, one
pack speaking through the harness. The two-hemisphere interpret/compose
layer is designed for (the gen payload already seals the pack
generation) but is not what v1 does, and `interpret` still refuses with
its plain-words error. (b) The web bridge's `memfsAdd` had a live bug
this campaign caught: it freed the allocation it had just registered
as a memfs ref, leaving the entry aliasing reusable memory; the
forward pass's KV allocation then overwrote the registered tokenizer
table and the first integrated `genInit` failed closed on the
corruption. `memfsAdd` no longer frees on success (ownership passes to
the memfs entry, exactly the ref semantics above); the coordinator's
real-pack check (`test/gen_wasm_check.mjs`, needs the local pack, runs
in minutes at wasm speed) is the regression proof.

### The adapter (`tpw_adapter.c`)

- `load_pack`: verify-then-bind. UDEC packs verify with `ud_open`, uniform
  packs with `up_open`; the current binding is replaced only after the new
  pack fully validates. On failure the interpreter keeps the pack it had.
- `swap`: records the context reset (the forward's KV drop lands here).
- `interpret`: honest refusal with a plain-words error ("the transformer
  forward pass is not ported to wasm yet"). Seating, verification and the
  journal all work today; generation does not, and the port says so rather
  than inventing a reading.
- The metacognate `compose` op is a deterministic placeholder that joins the
  two readings, labelled as such; the real main-model composer replaces it
  behind the same ops table.

## The mirror rewire (2026-12-08, JD's direction)

[TPW-DIVERGENCE] The divergence is at the port boundary only, in
`src/tpw_api.c`; no vendored file changed, and no harness event code
was added or moved (the generation campaign is allocating codes after
33 concurrently, and the rewire needed none).

Before the rewire, `tpw_being_mirror` was a direct pass-through of
the native `pchie_reflect_mirror`: a pure read of the DECIDED
self-image record only, failing closed whenever no record was
decided, which in practice was every live session, because the body
and the mirror were never connected. JD's ruling: the mirror should
feed the being its own body back, so that when it looks, it sees
itself.

`tpw_being_mirror` now composes the two native pure reads at the
boundary:

- the BODY layer (always present once a body exists): a fresh
  `pchie_body_snapshot` of the session's engine-held body, cached for
  the new getters (`tpw_being_mirror_body_appearance_state`, position,
  facing, posture, activity, animation, frame, and the outfit /
  accessory name lists the snapshot carries: the decided record's
  garment names when the appearance is DECIDED, empty lists while
  UNDECIDED). A body exists from BODY_BOOTSTRAP (event 33) onward, so
  a session's mirror always has something true to show.
- the SELF-IMAGE layer (present only when decided):
  `pchie_reflect_mirror` itself, called exactly as before; its
  decided-only semantics are unchanged beneath the boundary. No
  record, or only a proposed one, leaves the layer absent, reported
  by `tpw_being_mirror_has_self_image`; the form/parts/garments/
  digest getters then refuse plainly, as before. The two layers are
  never merged: the record is the description the being chose, laid
  over the body it has.

The mirror fails closed (-1, plain error) only when there is no body
to reflect: no session, or the session's body not open (the
pre-bootstrap case). Both reads are pure, so the mirror still seals
nothing and writes nothing; the session-4 byte-identity pins (journal
head/length and all five pillar files across mirror calls) hold
unchanged. Any avatar propose/decide invalidates the mirror cache
(`tpw_mirror_invalidate`), so the getters never serve a stale
reflection.

Page side, wearing the same shape (the C-first rule): the bridge's
`mirror()` returns `{ ok, hasBody, hasSelfImage, form?, parts?,
garments?, digest?, body }` with `body` in `bodySnapshot`'s shape;
the page narrates what was reflected (garments worn, posture), draws
the reflection from the room renderer's own composition (front view,
mirror-reversed) into the room's mirror glass and a Reflect-panel
mirror view, and a successful look leaves a one-shot appearance
subject for the being's next directed ponder (what it is wearing;
or, while UNDECIDED, whether to visit the closet next), badged
scaffold like the other directed ponders and taking the subject only
when a ponder runs, under the same one-ponder cap, with a pressing
cat need still outranking it. Coverage: the engine self-test session
4 (above), `web/verify-engine.mjs` (both layers, plus a mirror call
sealing nothing), and `web/tests/mirror-smoke.mjs` (21 checks: the
narration, the glass and panel surfaces, and the appearance ponder
taken up, spent, and logged by a deliberate cycle).

## The platform shim (`shim/`)

One idea carries the whole port: **stdio over a memory file system**, so the
vendored pack readers and harness compile UNMODIFIED. Zero edits to math or
validation code.

- `tpw_memfs`: named byte buffers inside the module. Pack files are "ref"
  entries: zero-copy aliases of host-fed buffers the JS loader writes into
  wasm memory (writes to a ref copy-on-write). Owned entries (pillars,
  sitting files, the journal) are created inside the module and are
  exportable to the host (`tpw_memfs_size`/`tpw_memfs_read`). Directories are
  implicit in path prefixes.
- Host imports: exactly TWO. `env.tpw_host_log(ptr, len)` (the stdout/stderr
  sink) and `env.tpw_host_now_ms()` (the clock). `llvm-nm --undefined-only`
  on the built module shows nothing else undefined.
- `stat()`: `st_mtime`/`st_mtim` carry the store's monotone mutation tick,
  not a wall clock. Interaction to know about: the harness's verify-reuse
  memo is keyed on path+size+mtime (the Dec 7 review finding, in both PCHIE
  and Tensorpets). In this store the pair means "same registration or a later
  mutation", which is the correct strength for a single-tab session.
- `fsync`/`fdatasync`: no-ops. The store is memory; durability is the host's
  job (the web crew persists exported bytes to OPFS/Cache API).
- `sysconf(_SC_NPROCESSORS_ONLN)` = 1. Single-threaded port; the DTC lane's
  output never depended on thread count.
- Allocator: free-list over memory grown from `__heap_base` via
  `__builtin_wasm_memory_grow`; first-fit, split + address-ordered coalesce,
  16-byte alignment. Deterministic layout for a given call sequence.
- Libm (`tpw_libm.c`): in-house and deterministic, so every browser computes
  the same bits (the native build's own notes record host-libm last-bit
  variance; one libm everywhere serves the hash discipline). Self-test spot
  checks plus a host comparison in the smoke harness: worst deviation vs
  `Math.*` over samples is ~1.8e-15. Two documented grades:
  - printf float formatting is DISPLAY-GRADE only. Sealed records are binary
    + hex and never pass through printf floats, so this cannot reach a hash.
  - `fmaf` is computed through f64 (the f32 product is exact in f64); it can
    differ from a hardware fmaf only on a within-half-f64-ulp tie, and it is
    the same code on every machine. `strtod` is parse-grade (~1 ulp).
- `tpw_rt.c`: the 64-bit division builtins (`__udivdi3` family) the LLVM
  tarball does not ship for wasm32, as binary long division (shifts and
  compares only, so the C cannot recurse).
- Compile doctrine: `clang --target=wasm32 -O2 -std=gnu11 -ffreestanding
  -nostdlib -ffp-contract=off` (NTSE doctrine: a fused multiply-add may not
  change a single bit), `-msimd128` where marked below; link with `wasm-ld
  --no-entry`, explicit export list, `--export-memory`, 1 MB stack.

## SIMD (wasm_simd128) map

Performance was a stated priority ("eke out as much performance as
possible"). Where the 128-bit lanes are, and where they deliberately are
not:

| Spot | Status | Why |
|---|---|---|
| `memcpy`/`memset` in `tpw_libc.c` | LIVE (v128 bulk paths) | Every pack read and table build flows through these |
| UDEC DTC table build (`tpw_udec_dtc_build`) | LIVE (f32x4) | The build is elementwise multiply by a constant/ramp; IEEE f32 multiply is exact per element, so SIMD and scalar agree BIT FOR BIT. 16 `f32x4.mul` in the built module, 446 v128 instructions total |
| UDEC decode-row widen + multiply | MARKED, next | `ud_decode_row` is vendored byte-identical this pass; a v128 twin (i16x8 widen, f32x4 scale-multiply) can be added beside it without touching the original |
| DTC apply inner loop | DELIBERATELY scalar | It is a digit gather (table lookups by index); wasm gather does not exist in the base SIMD set, and shuffles would change nothing but complexity |
| Dense dot products | DELIBERATELY scalar order | Summation order changes bits. A lane-split dot is a different rounding, so it is a numerics decision for JD, not a port shortcut. The DTC lanes exist precisely to avoid decode-then-dot |

## What remains

1. The transformer forward (from `nq2_glimmer_live.c`): attention, KV cache,
   sampling, standing on the decode + DTC layers here; `interpret` then stops
   refusing. Includes the tokenizer table feed for `glimmer_tok.h`.
   (2026-12-08: the Qwen2.5 forward + tokenizer + GENERATE op landed as
   the port's own modules, see the generation campaign section above;
   what remains of this item is the GLIMMER forward behind `interpret`
   itself, the two-hemisphere composition, and the Qwen3/Nemotron
   architectures.)
2. Upstream: adopt the flag-32 extension into bolt-pch-ie's `nq2_stream`
   (diff enclosed, round-trip verified; see the seat-gap section). The
   port side is done: UDEC seats through the harness's journal-sealed
   routes today.
3. The real metacognate composer behind the placeholder `compose` op.
4. v128 twin of `ud_decode_row`; the UDEC16 Split DTC path is compiled and
   shares the UDEC8/12 lane code but is not yet in the self-test battery
   (UDEC8 + UDEC12 are).
5. Multi-vector DTC batching at the API surface (the lane already runs
   nb <= 8 vectors per pass internally; the export is single-vector today).

## The art studio port (Crew D, Phase 2, 2026-12-08)

New module, written for this port (not vendored): `src/pchie/art.c` +
`src/pchie/include/pchie_c/art.h`, the deterministic pixel-art canvas of
Gizmo's directive section 5. 32x32 initial canvas (structure supports
64x64), 16-entry configurable palette, bounded op budget (1024 ops),
ordered drawing operations (select, pixel, line, rectangle, circle,
fill, erase), undo/redo by op replay, symbolic inspection (per-row
color runs plus named shapes; labeled SYMBOLIC, never visual), SHA-256
content hash over dimensions + palette + ordered ops (identical op
sequences hash identically natively and in wasm; the JS mirror in
`web/artstudio.js` produces the same hash for the same ops), artwork
records (id, resident id, title, caller-supplied creation timestamp,
dimensions, palette, ordered ops, content hash, description, origin,
revision, display location), and an eight-plus gallery registry.

Event codes: codes 1..33 were allocated at baseline and the generation
campaign allocates next after 33, so this module takes codes 48..55,
recorded here explicitly: 48 ART_CREATE, 49 ART_OP, 50 ART_UNDO,
51 ART_REDO, 52 ART_SAVE, 53 ART_DISPLAY, 54 ART_REMOVE, 55 ART_ARCHIVE.
No code under 48 is taken. The block was [PROVISIONAL, pending
ratification] until Dec 10, 2026, when bolt-pch-ie's event ledger
(include/pchie_c/event_ledger.h) ratified 48..55 for ART and 34 for
GENERATE at the numbers already in use here; the block did not move.

The slot registry is a data table (SLOT_TABLE in art.c, mirrored in
web/artstudio.js): 15 placement records owned by resident state
(stable id, room, kind, position on the room percentage grid), per
JD's gallery distribution ruling (2026-12-08): living room 3, bedroom
2, study 2, studio 4 (two wall slots plus two display easels, distinct
from the working easel), kitchen 2, meditation space 2. The
directive's eight slots are the floor, not the target. Per-room counts
adjust in the table only. The placement-record shape (stable id, kind,
room, position) matches the shape Crew B models room furniture in,
per JD's roadmap note (2026-12-08); no shopping or refurnishing
behavior is built on it in this phase.

Wired like the body port: the studio holder is session-held in
tpw_api.c, bound to the session journal, so its acts seal into the
same session log. API: `tpw_being_art_create`, `art_select`,
`art_pixel`, `art_line`, `art_rect`, `art_circle`, `art_fill`,
`art_erase`, `art_undo`, `art_redo`, `art_pixel_at`, `art_op_count`,
`art_current_color`, `art_hash`, `art_inspect`, `art_save`,
`art_last_id`, `art_name`, `art_record_count`, `art_record` (+ title /
resident / origin / revision / slot / archived / hash getters),
`art_display`, `art_remove_display`, `art_archive`, `art_slot_artwork`,
`art_replay`, and the slot registry getters (`art_slot_count`,
`art_slot_name`, `art_slot_room`, `art_slot_kind`, `art_slot_x`,
`art_slot_y`). Self-test session 7 adds 18 art check() calls (141 total), ALL PASS.
