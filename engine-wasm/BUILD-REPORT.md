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
- The PCHIE being layer seats a pack through the harness's own native route,
  verifies its journal, writes the journal JSONL and replays-verifies it
  from the store.
- JD's default pipeline works through that same route: a UDEC8 pack seats
  in all three seats and its binding is journal-sealed like a uniform
  seat's, since the port's flag-32 extension to `nq2_stream` (the one
  deliberate divergence from the vendored sources; PORT-INVENTORY.md's
  seat-gap section has the details and the upstream diff).
- The reflective functions (Stage C, 2026-12-08): the avatar record,
  mirror, meditate and contemplate from Stage A's PCHIE module, vendored
  byte-identical and exposed through the API over the live being session
  (see PORT-INVENTORY.md's being-layer table). Mirror fails closed until a
  self-image is decided; meditate seals exactly one act event per call;
  contemplate lands a PROPOSED pillar entry and its decide bypass refuses.
- The rest & dream functions (2026-12-08): rest, sleep, dream and wake
  from the native dream module (Gizmo Addendum v0.3 + JD's wake-ponder
  amendment; native work @ ecab57e), vendored byte-identical and exposed
  over the same session. The state machine fails closed at the boundary;
  a dream seals exactly one metadata record (event 29) over a snapshot
  built from the session's captured record log; waking from a dreamt
  sleep seals the event-31 wake-ponder citation, reported as owed.
- The body schema (2026-12-08): the modular body's AnimState from the
  native body module (Gizmo Modular Body System Brief v0.1 section 7;
  native work @ 502b72d), vendored byte-identical and exposed over the
  same session. Opening the session seals the BODY_BOOTSTRAP (event 33)
  exactly once; transitions seal BODY_STATE (event 32); the appearance
  is the decided avatar record read through the body. The page's
  interim page-layer bootstrap is retired: the room reads the body
  from the engine, wears the DECIDED record's own garments, and
  reports its activity execution back through the body's verbs (the
  agreement discipline and its named gaps are under the self-test
  battery, below).
- The transformer forward is NOT ported; `interpret` refuses honestly. The
  metacognate composer is a labelled placeholder.

Smoke result: **self-test ALL PASS, 0 failures** under node. The count,
stated plainly: the battery holds 123 `check()` calls in `src/tpw_api.c`;
the printing ones print individual PASS lines in the smoke output, and
6 of them are the libm spot checks, which count into the
module's failure counter like every other check (any failure among them
breaks the ALL PASS verdict) but whose lines do not appear in the
harness output. Libm worst deviation vs host `Math.*` ~1.8e-15 over
samples, journal export visible to the host (4,595 bytes). Module:
`build/engine.wasm`, 221,750 bytes, 121 exports, only 2 undefined symbols
(the two intended host imports). Count note: the original report's "32/32"
understated the original battery, which counts 35 assertions; the flag-32
battery adds 23, for 58 check() calls, the Stage C reflective battery
adds 25, for 83, the rest & dream battery adds 23, for 106, and the body
battery adds 17, for 123. The module's own failure counter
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
      --export=<112 names in build.sh> <objects> -o build/engine.wasm
```

(`shim/tpw_libm.c` is the one TU compiled without `-fno-builtin`: it needs
`__builtin_sqrt` for the `f64.sqrt` instruction.)

## What compiles

- Shim: `tpw_libc.c`, `tpw_libm.c`, `tpw_memfs.c`, `tpw_stdio.c`, `tpw_rt.c`
  (in-house libc/libm/stdio over a memory file system; two host imports).
- Vendored byte-identical: NTSE `u_dec.h`, `u_pack.h`, `u_fused.h`,
  `u8_dtc.h`, `u8_direct.h`, `glimmer_tok.h`, `ntse_speed.h`,
  `ntse_prefix.h`; PCHIE `sha256.c`, `common.c`, `chain.c`, `pillars.c`,
  `metacognate.c`, `being_seat.c`, `being_session.c`, `being_engine_setup.c`,
  `interleave_text.c`, plus all 73 `pchie_c` headers. (The three `being_*`
  sources and their headers were vendored byte-identical under their `pet_*`
  names and renamed in place on 2026-12-08; see PORT-INVENTORY.md's rename
  note. The byte-identical claim above covers the files as vendored.) Stage C adds PCHIE
  `reflect.c` + `reflect.h` (Stage A @ 9dba1de), also byte-identical; its
  dependencies were already vendored, and Stage A changed no other
  vendored file. The rest & dream port adds PCHIE `dream.c` + `dream.h`
  (@ ecab57e), also byte-identical, and one more header (74 in all); its
  dependencies (`chain`, `common`, `sha256`) were already vendored, and
  the native work changed no other vendored file. The body port adds
  PCHIE `body.c` + `body.h` (@ 502b72d), also byte-identical, and one
  more header (75 in all); its dependencies (`chain`, `common`,
  `reflect`, `sha256`) were already vendored, and the native work's one
  cross-module touch (the garment vocabulary widening in the native
  `reflect.c`) is not carried, because the body module never reads the
  vocabulary (PORT-INVENTORY.md's sources note).
- Vendored with ONE marked divergence: PCHIE `nq2_stream.c`, the flag-32
  extension (three sites marked `[TPW-DIVERGENCE]`, note at the top of the
  file; the change is enclosed as `nq2-stream-flag32.diff` and verified to
  apply to the pristine upstream file and reproduce the port's file
  byte-for-byte).
- The UDEC Split DTC kernels, extracted from `u_dtc_dec.c`'s bench harness
  into `src/ntse/udec_dtc_lane.h` (single-threaded; the harness's own
  summation order).
- The port's own: `src/tpw_adapter.c` (in-process engine adapter),
  `src/tpw_api.c` (121 exports, synthetic-pack writers, the self-test).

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
rounding); being session open + load_self (pillars in memfs); native seat of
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
chronological; the journal verifies at the end. Then the body battery
(17 checks, sixth session): the session's open sealed exactly one
BODY_BOOTSTRAP (event 33) whose 13-byte payload parses to the native
layout (home (50, 55), facing down, standing, idle, idle clip); the
snapshot reports the bootstrapped AnimState UNDECIDED with the six
components present and anchored; a (3, 0) step seals exactly one
BODY_STATE (event 32) whose 25-byte payload parses to the native
layout (full field mask, position (53, 55), facing right, standing,
walking, walk clip, tick 1) and the snapshot agrees with the seal; a
(0, 0) step refuses; a tick seals nothing and advances the tick to 2;
an apply sits the body and an out-of-range posture refuses; the
expression update composes the native Joy descriptor and seals
nothing; a propose alone leaves the body's appearance UNDECIDED,
and after the decide the body reads the record DECIDED (form, the
mirror's own digest, outfit shirt/trousers/shoes, no accessories);
the journal verifies at the end. Full output is
reproducible with the commands above.

## How the page and the engine body agree (and where they do not)

The page (web/app.js) reports the room's activity execution to the
engine body at the same seams where it logs its own `body_pose`
events, and reads the body back through the bridge after every
report: one alignment apply when the engine becomes ready (the
harness home (50, 55) placed onto the room's grid at the being's
current anchor, with the page ticks counted before the engine
loaded replayed into the engine body, so both ticks count the same
environment); one native step per completed journey, its delta
taken from the engine's own current position to the destination's
rounded anchor, so the positions cannot drift apart; one apply per
pose change with the pose's native posture/activity/clip triple;
one engine tick per page animation tick; the page's emotion vector
pushed through the expression update at the same seams. The worn
outfit is read from the body's appearance getters: DECIDED wears
the record's garments through a named presentation map into the
page's sprite vocabulary (the record's own words are printed in
the State panel); UNDECIDED wears the neutral set that represents
the engine's sealed bootstrap.

Named gaps, not papered over:

- Journeys, not footsteps: the page animates travel as a CSS
  transition and tracks no per-tick positions, so the engine
  journal records one step per journey with the full anchor delta,
  never a per-tick step stream. Intra-journey positions exist only
  in the page's rendering.
- Facing tie-break: the page picks travel facing with |dx|>|dy|
  (ties go vertical); the native step uses adx>=ady (ties go
  horizontal). On a perfect diagonal journey the step seal's facing
  can differ from the page's travel facing; the arrival apply
  overwrites it with the station's facing either way.
- Frame phase is the page's presentation cadence, not claimed to
  agree: the page's frame divisors (idle /6, sleep /8, dream 2
  frames) differ from the native clip table (idle 8 ticks/frame,
  sleep 16, dream 4 frames); only walk matches (/2 against the
  native 2 ticks/frame). The tick counts agree; the phases are
  derived independently at each layer, as the native design
  intends (the frame is derived representation, never sealed).
- Two page poses have no native counterpart and are never
  reported: 'walk' (the step verb is the walking report) and
  'bounce' (a click's presentation gesture). The page's 'bend'
  posture (the litter scoop) has no native posture: the scoop
  reports as standing with the cleaning activity/clip.
- Engine positions are the room's percentage anchors rounded to
  int32 (the native positions are integers; the page's anchors
  include .5 values). The body panel prints both grids' numbers
  side by side.

## Repo hygiene

No model weights anywhere (synthetic test packs exist only inside the
module's memory at runtime). Other crews' directories (`webgpu/`, `shards/`,
`web/`) untouched. The 2.0 GB toolchain tarball was deleted after
extraction; disk is healthy (80 GB free).
