# EMU-STANDARD — the consortium's small core interface

Version 1, 2026-12-08. One page of contract that every Wet Wafer Works web
emulator core implements, so the Tensor Pets computer desk (and any future
host) mounts NES and SNES the same way. Pure C in, WebAssembly out, built
with stock clang for wasm32. **No Emscripten** — no emcc, no EM_ASM/EM_JS,
no vendor runtime. The reference header is `emu.h`, beside this document;
the words here govern, the header follows them.

## 1. Shape of a core

A core is a single `.wasm` module plus nothing else: no `.data` bundle, no
sidecar filesystem, no configuration tree. It is a library, not a program:
it exports the functions of §3, imports only the two host functions of §4,
and owns no I/O of its own. All state lives inside the module's linear
memory, in an opaque instance created per mounted game.

A core never phones home, never fetches, never touches the network, the
clock (except through the host import), or any storage. The host page is
the only thing that talks to the outside world.

## 2. Lifecycle

```
create  ->  load_rom(bytes)  ->  reset  ->  [ run_frame ]*  ->  destroy
```

`load_rom` validates the container (iNES / NES 2.0 for NES; headered or
headerless LoROM/HiROM sniffing for SNES) and returns a status code; a core
that cannot run the image says so with a code, never a crash. `reset` is
the console's reset button: deterministic from the ROM and the battery RAM
contents alone.

## 3. Exported interface (the whole contract)

All exports are prefixed `tpemu_`. Pointers are offsets into the module's
linear memory; the host writes ROM/input/state bytes in through the
core-provided scratch buffer (`tpemu_scratch_ptr/capacity`) and reads
results out the same way. No export allocates on the host's behalf.

| Export | Contract |
|---|---|
| `tpemu_abi_version()` | Returns 1. The host refuses any other number. |
| `tpemu_create()` | New instance; returns an instance handle (index), or -1. |
| `tpemu_destroy(h)` | Frees the instance. |
| `tpemu_load_rom(h, len)` | ROM bytes are in scratch; returns 0 on success, else a `TPEMU_ERR_*` code. |
| `tpemu_reset(h)` | Power-on/reset state. |
| `tpemu_run_frame(h)` | Advance exactly one video frame. Returns the number of audio samples produced this frame. |
| `tpemu_framebuffer(h, &w, &hgt, &pitch)` | Pointer to the current frame, **RGBA8**, top-left origin. Contents are stable until the next `run_frame`. NES: 256x240. SNES: 256x224 (hi-res modes aside, phase 2+). |
| `tpemu_audio_ptr(h)` | Pointer to this frame's audio: interleaved **signed 16-bit stereo at 44,100 Hz**, count from `run_frame`. |
| `tpemu_set_input(h, port, buttons)` | One bitmask per port (bit per button, layout per system in the core's section of this standard). Sampled by the core at its own poll points. |
| `tpemu_state_size(h)` / `tpemu_state_save(h)` / `tpemu_state_load(h, len)` | Save state: opaque, versioned by a 4-byte magic + 2-byte version at its head, written to / read from scratch. A core must reject a state whose magic, version, or ROM identity does not match — states are per-ROM, never cross-loaded silently. |
| `tpemu_sram_size(h)` / `tpemu_sram_read(h)` / `tpemu_sram_write(h, len)` | Battery-backed save RAM, via scratch. Size 0 for cartridges without battery RAM. The host persists these bytes; the core never sees storage. |

Button layout (both systems, SNES superset): bit0 A, bit1 B, bit2 Select,
bit3 Start, bit4 Up, bit5 Down, bit6 Left, bit7 Right, bit8 X, bit9 Y,
bit10 L, bit11 R. NES uses bits 0–7 only.

## 4. Host imports (the only two)

```
env.tpemu_host_log(ptr, len)        — diagnostic text, host may ignore
env.tpemu_host_now_ms() -> double   — wall clock for the host's pacing only
```

This mirrors the TensorPets engine module's discipline (two imports,
`env` namespace) so the site's loader code stays one shape. A core must
run correctly with a no-op log import.

## 5. Determinism

Same ROM + same battery RAM + same input sequence = same framebuffers,
same audio, same save states, bit for bit, on any conforming host. No
uninitialized reads, no wall-clock dependence inside a frame, no hash-map
iteration order anywhere. This is the house's standing doctrine (the
golden hash proves the child equals the parent); emulators here obey it
too, and the NES core's test battery includes a framebuffer-hash
repeatability check.

## 6. How the computer desk mounts a core

1. The visitor picks a game at the computer desk and supplies ROM bytes
   from their own device (file picker or drag-drop). Bytes never leave
   the device.
2. The desk's loader (`web/` side, phase 2) fetches the core `.wasm`
   from the same Pages tree as the rest of the site, instantiates it
   with the two host imports, and calls create/load_rom/reset.
3. A `requestAnimationFrame` loop calls `run_frame` at the core's frame
   rate (NES: 60.0988 Hz NTSC), blits the framebuffer to a canvas with
   `ImageData`, and feeds audio samples to an `AudioWorklet` (or a
   simple queued `AudioBufferSourceNode` in the first cut).
4. Save states and battery RAM persist in the browser's IndexedDB,
   keyed by the ROM's SHA-256 — the same hash-the-identity habit as the
   pet journal. The desk owns persistence; the core only ever sees
   bytes.
5. Badges stay truthful: the games corner labels the core as ours,
   names the systems actually supported, and never implies a ROM came
   from us.

## 7. Per-system notes

- **NES** (`nes/`): iNES + NES 2.0 headers, NTSC timing, mappers per the
  core's own README. Frame = 256x240 RGBA8. Audio = the APU mixed to
  44.1 kHz stereo (mono source duplicated).
- **SNES**: scoped, not built, in phase 1 — see `SNES-SCOPING.md`. It
  targets this same interface unchanged; that is the point of having a
  standard before the second core exists.
