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
- JD's default pipeline works through that same route: a UDEC8 pack seats
  in all three seats and its binding is journal-sealed like a uniform
  seat's, since the port's flag-32 extension to `nq2_stream` (the one
  deliberate divergence from the vendored sources; PORT-INVENTORY.md's
  seat-gap section has the details and the upstream diff).
- The reflective functions (Stage C, 2026-12-08): the avatar record,
  mirror, meditate and contemplate from Stage A's PCHIE module, vendored
  byte-identical and exposed through the API over the live pet session
  (see PORT-INVENTORY.md's pet-layer table). Mirror fails closed until a
  self-image is decided; meditate seals exactly one act event per call;
  contemplate lands a PROPOSED pillar entry and its decide bypass refuses.
- The rest & dream functions (2026-12-08): rest, sleep, dream and wake
  from the native dream module (Gizmo Addendum v0.3 + JD's wake-ponder
  amendment; native work @ ecab57e), vendored byte-identical and exposed
  over the same session. The state machine fails closed at the boundary;
  a dream seals exactly one metadata record (event 29) over a snapshot
  built from the session's captured record log; waking from a dreamt
  sleep seals the event-31 wake-ponder citation, reported as owed.
- The transformer forward is NOT ported; `interpret` refuses honestly. The
  metacognate composer is a labelled placeholder.

Smoke result: **self-test ALL PASS, 0 failures** under node. The count,
stated plainly: the battery holds 106 `check()` calls in `src/tpw_api.c`;
100 of them print individual PASS lines in the smoke output, and the
other 6 are the libm spot checks, which count into the
module's failure counter like every other check (any failure among them
breaks the ALL PASS verdict) but whose lines do not appear in the
harness output. Libm worst deviation vs host `Math.*` ~1.8e-15 over
samples, journal export visible to the host (4,430 bytes). Module:
`build/engine.wasm`, 198,170 bytes, 74 exports, only 2 undefined symbols
(the two intended host imports). Count note: the original report's "32/32"
understated the original battery, which counts 35 assertions; the flag-32
battery adds 23, for 58 check() calls, the Stage C reflective battery
adds 25, for 83, and the rest & dream battery adds 23, for 106. The module's own failure counter
is the verdict either way: 0.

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
      --export=<56 names in build.sh> <objects> -o build/engine.wasm
```

(`shim/tpw_libm.c` is the one TU compiled without `-fno-builtin`: it needs
`__builtin_sqrt` for the `f64.sqrt` instruction.)

## What compiles

- Shim: `tpw_libc.c`, `tpw_libm.c`, `tpw_memfs.c`, `tpw_stdio.c`, `tpw_rt.c`
  (in-house libc/libm/stdio over a memory file system; two host imports).
- Vendored byte-identical: NTSE `u_dec.h`, `u_pack.h`, `u_fused.h`,
  `u8_dtc.h`, `u8_direct.h`, `glimmer_tok.h`, `ntse_speed.h`,
  `ntse_prefix.h`; PCHIE `sha256.c`, `common.c`, `chain.c`, `pillars.c`,
  `metacognate.c`, `pet_seat.c`, `pet_session.c`, `pet_engine_setup.c`,
  `interleave_text.c`, plus all 73 `pchie_c` headers. Stage C adds PCHIE
  `reflect.c` + `reflect.h` (Stage A @ 9dba1de), also byte-identical; its
  dependencies were already vendored, and Stage A changed no other
  vendored file. The rest & dream port adds PCHIE `dream.c` + `dream.h`
  (@ ecab57e), also byte-identical, and one more header (74 in all); its
  dependencies (`chain`, `common`, `sha256`) were already vendored, and
  the native work changed no other vendored file.
- Vendored with ONE marked divergence: PCHIE `nq2_stream.c`, the flag-32
  extension (three sites marked `[TPW-DIVERGENCE]`, note at the top of the
  file; the change is enclosed as `nq2-stream-flag32.diff` and verified to
  apply to the pristine upstream file and reproduce the port's file
  byte-for-byte).
- The UDEC Split DTC kernels, extracted from `u_dtc_dec.c`'s bench harness
  into `src/ntse/udec_dtc_lane.h` (single-threaded; the harness's own
  summation order).
- The port's own: `src/tpw_adapter.c` (in-process engine adapter),
  `src/tpw_api.c` (74 exports, synthetic-pack writers, the self-test).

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
UDEC8 adapter bind into both hemispheres + binding inspection; journal
write + replay-verify. Then the flag-32 battery (23 checks): the stream
verifier opens the UDEC8 pack (flag 32, generation intact) and the U8 pack
as before; a second session seats UDEC8 through the harness route and the
journal is inspected record by record (FEED_HEMI carrying the pack's
generation and width; LOAD_PACK_DONE reporting the bind as bound), then
written and replay-verified; a one-byte-corrupted UDEC8 copy is refused by
the adapter bind with the journal and the good binding untouched; a third
session (a session seats once, so the harness-level refusal needs an
unseated one) shows the verifier and the seat route refusing the corrupted
pack, and the uniform U8 seat unchanged afterwards. Then the Stage C
reflective battery (25 checks, fourth session): mirror refuses with no
avatar and with only a proposed one; the default record is proposed,
decided (event 26), and mirror returns it (form, floor parts, dressed,
non-zero digest); the five pillar files are snapshotted and pinned
byte-identical, with the journal head and length pinned too, across three
mirror calls; each of two meditates seals exactly one act event (journal
length +1, the meditation reporting the length and window it saw), the
journal verifies after the seal, and no pillar file moves; a contemplate
seals exactly two records (its event-24 act plus the proposal path's own
propose record), the change sits PROPOSED in the preferences pillar, the
contemplate-decide bypass refuses and leaves it PROPOSED, an empty
reasoning is refused, and the journal verifies at the end. Then the rest
& dream battery (23 checks, fifth session): dream and wake refuse from
AWAKE; rest seals event 27 and enters RESTING, a repeated rest refuses,
an unbounded sleep refuses; sleep seals event 28 (id 1); a mode-2 dream
seals exactly one event-29 record (4 distinct in-range fragments, 0
generated tokens), a second dream in the same sleep refuses and seals
nothing; the wake reports the ponder debt as owed and the journal's last
two records are WAKE (30) then PONDER OWED (31); a dreamless sleep's
wake seals 30 only; DREAM-00 refuses; a DREAM-01 dream's fragments are
chronological; the journal verifies at the end. Full output is
reproducible with the commands above.

## Repo hygiene

No model weights anywhere (synthetic test packs exist only inside the
module's memory at runtime). Other crews' directories (`webgpu/`, `shards/`,
`web/`) untouched. The 2.0 GB toolchain tarball was deleted after
extraction; disk is healthy (80 GB free).
