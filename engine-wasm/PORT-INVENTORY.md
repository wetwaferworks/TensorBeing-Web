# TensorPets-Web, engine-wasm: Port Inventory

Workstream 1 of 4: the NTSE engine + PCHIE pet layer, ported to wasm32 with
stock clang. No Emscripten anywhere (no emcc, no EM_ASM/EM_JS, no vendor
headers or macros); the libc surface is an in-house shim (LithoRoot
doctrine). Runtime code is pure C. No model weights live in this repo.

- Date: 2026-12-08
- Sources (fresh clones, unmodified):
  - NanoTensorStreamEngine-o2 @ 3d95ad6
  - bolt-pch-ie @ cf39b50
  - Tensorpets @ f5e2fb5 (pet files byte-identical to bolt-pch-ie; bolt-pch-ie
    is the single vendoring source)
- Toolchain: LLVM 20.1.8 (official Linux-X64 tarball), `clang --target=wasm32`
  + `wasm-ld`. Build: `./build.sh` (see BUILD-REPORT.md). Smoke: `node
  test/smoke.mjs`, 32/32 self-test checks pass.

## JD's format rulings, as implemented

1. (2026-12-08) The DECIMAL family leads. Default conversion path = UDEC8;
   preferred methods UDEC8, UDEC12, UDEC16 (`u_dec.h`, container flag 32,
   generation tag "NQ2D"). The uniform U4/U6/U8 ladder (flag 8) remains
   supported as the secondary path. Port priority followed the ruling: the
   UDEC decode path and its Split DTC lanes were compiled and smoke-tested
   first; the uniform path follows and also passes.
2. (2026-12-08) Default pipeline: UDEC8 converts seated as BOTH hemispheres;
   recombinant output defaults to UDEC8, with UDEC12 the preferred step-up.
   In the port: `TPW_DEFAULT_SEAT_BITS = 8` over family 32, and
   `tpw_pet_seat_udec()` binds one UDEC pack into the left and right
   hemispheres (see the seat finding below for how, and why not through the
   harness's own seat routes).

## Headline finding: the harness cannot seat a UDEC pack at this HEAD

`src/harness/nq2_stream.c` (vendored as `src/pchie/nq2_stream.c`), line 138:
pack acceptance requires `flags == 8 && sfmt == 1 && (bits == 4 || bits == 6
|| bits == 8)`. Every harness seat route verifies through nq2_stream:

- `pchie_pet_session_seat` -> `seat_all` -> stream + verify (uniform only),
- `pchie_metacognate_system_load_hemisphere_pack` -> `verified_for_seat`,
- `pchie_metacognate_system_switch_hemisphere_pack` -> `verified_for_seat`
  (the directed path also verifies first at this HEAD; the port tried it and
  its refusal, "nq2_stream: not a valid uniform .nq2 pack (v3, block 128,
  flag 8)", is the direct evidence).

So UDEC packs are refused by pet seat/session at the source HEADs, even
though JD's ruling makes UDEC8 the default seat format. The port's response,
in order of preference:

1. Vendored `nq2_stream.c` and `metacognate.c` are kept BYTE-IDENTICAL. No
   silent semantics change to the harness from a port.
2. The UDEC seat is a port-level ceremony (`tpw_pet_seat_udec`): the pack is
   verified by its own family's full rules (`ud_open` + `ud_deep_check`, the
   generation-hash recomputation over header, table, codes and scales), then
   each hemisphere's adapter `load_pack` re-verifies with `ud_open` before
   binding and keeps its old pack on any failure (the ops contract's failure
   duty). The binding works and is exercised by the self-test.
3. The one honest gap: that binding is NOT journal-sealed, because the
   harness cannot seal what its stream verifier cannot read. The session
   journal still verifies for everything it does record.

**Top convergence follow-up (upstream, one pen in the source):** extend
`nq2_stream` to accept flag 32 (bits 8/12/16, decimal generation recipe) so
UDEC packs seat through the harness's own verified, journal-sealed routes.
Until then the port-level seat above is the default UDEC pipeline.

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

## PCHIE pet layer inventory

Vendored byte-identical from bolt-pch-ie (pet files are byte-identical in
Tensorpets, so there is one canonical source):

| Source | Disposition | Notes |
|---|---|---|
| `src/core/chain.c`, `src/sha256.c` | KEEP | Pure C, no platform calls |
| `src/common.c` (`pchie_buf`, `pchie_err_set`) | KEEP | Pure |
| `src/harness/pillars.c` | KEEP on shim | Uses `fopen/fsync(fileno(f))/rename` + a directory fsync; fsync is a no-op over the memory store (documented below) |
| `src/harness/metacognate.c` | KEEP on shim | Only platform surface in its POSIX branch is `stat()` (served by memfs stat); pack verification streams via `nq2_stream` (see the headline finding) |
| `src/harness/nq2_stream.c` | KEEP, byte-identical | Uniform-family only at this HEAD; see headline finding |
| `src/harness/pet_seat.c`, `pet_session.c`, `pet_engine_setup.c` | KEEP | The seat/session logic; runs end-to-end in the self-test (seat, verify, journal write, journal replay-verify) |
| `src/harness/interleave_text.c` | KEEP | `metacognate.c` calls `pchie_it_stream_free`; vendored to satisfy it |
| `src/harness/glimmer_process.c` | REDESIGN | fork/exec/pipe child-process engine driver (CreateProcess on Windows). A browser tab has no child processes: replaced by the in-process adapter, `src/tpw_adapter.c`, behind the same `pchie_rec_interp_ops` table |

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
2. Upstream: extend `nq2_stream` to flag 32 so UDEC seats through the
   harness's journal-sealed routes (headline finding).
3. The real metacognate composer behind the placeholder `compose` op.
4. v128 twin of `ud_decode_row`; the UDEC16 Split DTC path is compiled and
   shares the UDEC8/12 lane code but is not yet in the self-test battery
   (UDEC8 + UDEC12 are).
5. Multi-vector DTC batching at the API surface (the lane already runs
   nb <= 8 vectors per pass internally; the export is single-vector today).
