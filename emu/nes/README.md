# nes/ — the clean-room NES core

A Nintendo Entertainment System emulator core in pure C, written from
public hardware documentation (NESdev wiki and the primary references it
links: 6502 programming documentation, the 2C02 and 2A03 references,
mapper documentation). No existing emulator's source was consulted, and
no EmulatorJS or libretro code or artifact is used. It implements
EMU-STANDARD v1 (`../EMU-STANDARD.md`, `../emu.h`) and builds to a
single WebAssembly module with stock clang — no Emscripten.

Build: `./build.sh` -> `build/nes.wasm` (20,453 bytes at phase 1; exports
the 17 `tpemu_*` functions plus memory; imports **nothing** — the core
never calls the host, it only answers it).

Verify: `../test/run_tests.sh` builds the native harness, runs the
batteries, and (when Node is present) instantiates the wasm module and
checks it produces the identical framebuffer hash as the native build.

## What is implemented

- **CPU (Ricoh 2A03):** all 151 official opcodes, with the documented
  behaviors that matter: zero-page wrap on indexed modes, the
  JMP-indirect page-boundary bug, branch page-cross cycle penalty,
  PHP/PLP B-bit discipline, and the 2A03's disabled decimal mode
  (ADC/SBC are always binary). NMI and IRQ (APU frame IRQ) at
  instruction boundaries. Cycle counts follow the documented table
  including page-cross and RMW costs, but see the caveat below.
- **Unofficial opcodes implemented** (because the nestest battery's
  second result byte exercises them): SLO, RLA, SRE, RRA, SAX, LAX,
  DCP, ISC, ANC ($0B/$2B), ALR, ARR, SBX, the SBC alias $EB, all
  multi-byte and implied NOPs, and the $89 NOP. **Not implemented:**
  the unstable group (SHA, SHX, SHY, TAS, LAS, XAA, AHX) — they decode
  as NOPs of plausible length and are not claimed; KIL opcodes halt
  the CPU as on hardware.
- **PPU (2C02, NTSC):** full register set with the loopy v/t/x/w
  scrolling system, per-scanline rendering of background (with fine X)
  and sprites (8x8 and 8x16, flips, priority, sprite-0 hit, count-based
  overflow), palette mirrors, buffered $2007 reads, vblank NMI.
  262-scanline frame at 3 dots per CPU cycle.
- **APU (2A03):** two pulse channels (duty, envelope, length, sweep),
  triangle (linear counter, length), noise (15-bit LFSR, both tap
  modes, envelope, length), a minimal DMC (sample fetch and delta
  output at the documented rates; no IRQ, no CPU stall cycles), the
  4/5-step frame counter with frame IRQ, and a mixer using the
  documented linear approximation of the hardware DAC curve, delivered
  as 44.1 kHz stereo via the standard's audio contract.
- **Cartridge:** iNES and NES 2.0 headers, CHR ROM or CHR RAM, battery
  PRG RAM surfaced through the standard's SRAM calls. **Mapper 0
  (NROM)** and **Mapper 1 (MMC1)** — serial programming, all PRG/CHR
  banking modes, mirroring control. PRG up to 512 KB.

## Simplifications, stated plainly

- The PPU renders whole scanlines when a line begins rather than
  fetching per-dot; mid-scanline register tricks (split-screen effects
  driven by timed $2005/$2006 writes) will not land where hardware
  puts them. Sprite evaluation is likewise per-line, and the overflow
  flag uses the simple sprite count, not the hardware's buggy diagonal
  evaluation. Sprite-0 hit is pixel-accurate within this model.
- The MMC1 ignores the hardware's "writes on consecutive cycles are
  dropped" quirk, and one-screen mirroring modes are approximated as
  horizontal (the core keeps two physical nametables).
- APU sweep/envelope/linear counters are clocked from the frame
  counter's quarter/half-frame events (the documented schedule) rather
  than independent cycle counters; pulse phase is tracked at a
  256-sub-cycle resolution.
- CPU cycle counts are the documented counts, but reads/writes do not
  model dummy cycles individually; a golden-log trace comparison
  (nestest.log) would likely diverge in its PPU/CYC columns even where
  every result byte agrees. Function first, trace-exactness is a
  later phase's work.

## Verification status (phase 1, as measured)

- Native battery: **28 checks, 0 failures** — CPU semantics (arithmetic
  and flag edge cases, wrap bugs, stack discipline, a table-checksum
  program, unofficial-opcode smoke), the frame battery (exact pixels,
  framebuffer hash `3b57408520671983` identical across resets, ~735
  audio samples per frame, save-state round-trip reproducing the next
  frame bit-for-bit), and an MMC1 serial bank-switch program.
- The wasm module, instantiated in Node with the two standard host
  imports stubbed, loads the same ROM and produces the **identical
  framebuffer hash** as the native build.
- **nestest has NOT been run yet.** The harness (battery 2 in
  `../test/test_nes.c`) runs it in automation mode — start at $C000,
  run to $C66E, read result bytes $02/$03 — the moment the freely
  distributed `nestest.nes` is placed at `../test/roms/nestest.nes`.
  It is not bundled with this repository and was not obtainable
  through this bench's text-only web channel as a binary file, so no
  nestest result is claimed either way. The CPU battery above is what
  phase 1 stands on; nestest is the first item of phase 2.
