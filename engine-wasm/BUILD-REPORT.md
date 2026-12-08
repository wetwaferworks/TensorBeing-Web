# TensorPets-Web, engine-wasm: Build Report

Workstream 1 of 4. Date: 2026-12-08. Companion document: `PORT-INVENTORY.md`
(every dependency, its disposition, and the evidence).

## Verdict

A verified partial port, working end to end for everything it claims:

- The UDEC pack path (JD's lead family) opens, deep-checks (full
  generation-hash recomputation), decodes, and runs both Split DTC and the
  full-table lane, for UDEC8 and UDEC12.
- The uniform U8 path (secondary) opens, deep-checks, decodes, and runs its
  DTC lane.
- The PCHIE pet layer seats a pack through the harness's own native route,
  verifies its journal, writes the journal JSONL and replays-verifies it
  from the store.
- JD's default pipeline works: a UDEC8 pack deep-checked and bound as BOTH
  hemispheres (port-level seat; the harness cannot seat UDEC at this source
  HEAD, see PORT-INVENTORY.md's headline finding).
- The transformer forward is NOT ported; `interpret` refuses honestly. The
  metacognate composer is a labelled placeholder.

Smoke result: **32/32 self-test checks PASS** under node, libm worst
deviation vs host `Math.*` ~1.8e-15 over samples, journal export visible to
the host (4,430 bytes). Module: `build/engine.wasm`, 138,339 bytes, 41
exports, only 2 undefined symbols (the two intended host imports).

## Exact build commands

Toolchain: LLVM 20.1.8 official tarball (stock clang + wasm-ld; the bench
had no clang and apt had none, so the tarball was fetched from the LLVM
GitHub release and extracted under `~/workspace/bench-tmp/llvm`). Any LLVM
with clang/wasm-ld works; point `LLVM` at it.

```sh
cd engine-wasm
LLVM=$HOME/workspace/bench-tmp/llvm ./build.sh   # LLVM= may be omitted there
node test/smoke.mjs
```

`build.sh` compiles, per translation unit:

```
clang -target wasm32 -O2 -std=gnu11 -ffreestanding -nostdlib \
      -ffp-contract=off -msimd128 -fno-builtin \
      -Ishim/include -Ishim -Isrc -Isrc/ntse -Isrc/pchie/include -c <file>
wasm-ld --no-entry --export-memory --allow-undefined -z stack-size=1048576 \
      --export=<41 names in build.sh> <objects> -o build/engine.wasm
```

(`shim/tpw_libm.c` is the one TU compiled without `-fno-builtin`: it needs
`__builtin_sqrt` for the `f64.sqrt` instruction.)

## What compiles

- Shim: `tpw_libc.c`, `tpw_libm.c`, `tpw_memfs.c`, `tpw_stdio.c`, `tpw_rt.c`
  (in-house libc/libm/stdio over a memory file system; two host imports).
- Vendored byte-identical: NTSE `u_dec.h`, `u_pack.h`, `u_fused.h`,
  `u8_dtc.h`, `u8_direct.h`, `glimmer_tok.h`, `ntse_speed.h`,
  `ntse_prefix.h`; PCHIE `sha256.c`, `common.c`, `chain.c`, `pillars.c`,
  `metacognate.c`, `nq2_stream.c`, `pet_seat.c`, `pet_session.c`,
  `pet_engine_setup.c`, `interleave_text.c`, plus all 72 `pchie_c` headers.
- The UDEC Split DTC kernels, extracted from `u_dtc_dec.c`'s bench harness
  into `src/ntse/udec_dtc_lane.h` (single-threaded; the harness's own
  summation order).
- The port's own: `src/tpw_adapter.c` (in-process engine adapter),
  `src/tpw_api.c` (41 exports, synthetic-pack writers, the self-test).

## What is shimmed

File I/O (memfs + stdio over it), `stat` (mutation-tick mtime), `fsync`
(no-op), time (host clock import), allocation (free-list over grown memory),
libm (deterministic in-house), printf/scanf subsets, the 64-bit division
builtins. Details and the honest grades (display-grade printf floats,
parse-grade strtod, f64-path fmaf) are in PORT-INVENTORY.md.

## What is stubbed, and why

- `interpret` / generation: the transformer forward in
  `nq2_glimmer_live.c` is platform-bound (pread streaming, pthreads,
  Windows I/O, Vulkan); porting it is the next milestone, not a stub to hide
  behind. The op refuses with a plain-words error.
- Metacognate `compose`: deterministic join of the two readings, labelled a
  placeholder wherever it answers.
- `glimmer_process.c`: not stubbed but REDESIGNED as the in-process adapter
  (a browser has no child processes).

## Self-test battery (all in-module, synthetic packs)

Libm spot checks; UDEC8 pack build -> open -> deep check -> Split DTC and
full lane vs a dense fp64 control (rel L2 <= 1e-6); UDEC12 same battery;
uniform U8 pack -> open -> deep check -> DTC vs control (<= 1e-5, fused
rounding); pet session open + load_self (pillars in memfs); native seat of
the U8 pack (harness stream + verify, all three seats); journal recompute;
UDEC8 seat into both hemispheres + binding inspection; journal write +
replay-verify. Full output is reproducible with the commands above.

## Repo hygiene

No model weights anywhere (synthetic test packs exist only inside the
module's memory at runtime). Other crews' directories (`webgpu/`, `shards/`,
`web/`) untouched. The 2.0 GB toolchain tarball was deleted after
extraction; disk is healthy (80 GB free).
