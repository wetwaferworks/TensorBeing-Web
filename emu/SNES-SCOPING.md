# SNES SCOPING — phase 2 design notes (no code in phase 1)

Scope for the Super NES core that will implement EMU-STANDARD v1 unchanged.
Written from public documentation: the fullsnes document (Martin Korth /
Nocash) and the SNES development references linked from it. No existing
emulator's source is a reference for this work.

## The machine, in one paragraph

A Ricoh 5A22 (a **65c816** core with integrated memory controllers and DMA)
at ~3.58 MHz max with wait-stated memory regions; a two-chip PPU
(256x224/239, up to 8 background modes, 128 sprites, mosaic, windows,
color math, HDMA-driven effects); an audio subsystem that is a **separate
computer**: a Sony SPC700 CPU with its own 64 KB RAM, a hardware IPL boot
ROM, and an S-DSP (8 voices, ADSR, Gaussian interpolation, echo with a
FIR filter) communicating with the main CPU through four byte-wide ports;
plus cartridge-side DMA/HDMA (8 channels) and a multiplication/division
unit in the 5A22.

## Work items, in dependency order

1. **65c816 CPU.** ~256 opcodes over 24-bit addressing: 16-bit accumulator
   and index modes (m/x flags), emulation vs native mode, direct page,
   bank addressing, block move (MVN/MVP), plus the 5A22's wait states and
   interrupt model (NMI/IRQ, WAI/STP). This is roughly **2.5–3x the NES
   CPU's work**: the 2A03's 56-instruction/151-opcode table is the floor;
   the 65c816 has more modes per instruction and two register widths that
   change semantics at runtime. Test proof: the 65c816 equivalents of the
   NES battery (public test ROMs exist in the same NESdev-adjacent
   ecosystem; the harness pattern from phase 1 carries over).
2. **Memory map + cartridge.** LoROM and HiROM first (the two layouts the
   overwhelming majority of the library uses), SRAM sizes from the header,
   header checksum validation, headerless vs copier-header (512-byte)
   sniffing. **No enhancement chips** in the first cut: no DSP-1/2/3/4,
   no Super FX, no SA-1, no Cx4. Games needing them return
   `TPEMU_ERR_UNSUPPORTED` honestly rather than booting wrong.
3. **PPU.** Modes 0–7 (mode 7's affine transform included — it is not
   optional for a credible SNES), 8x8/16x16 tiles, three tile sizes of
   backgrounds up to 4 layers, 128 OBJs with per-scanline limits, windows,
   color math (add/subtract/halve), mosaic, HDMA. This is the largest
   single item: conservatively **3–4x the NES PPU**, which was one
   fixed-mode renderer with two layers. Per-scanline rendering (the NES
   core's model) still applies and HDMA forces it.
4. **SPC700 + S-DSP.** A second, complete CPU (small: 256 opcodes, one
   addressing style family) plus the DSP: 8 voices with pitch, ADSR/
   GAIN envelopes, BRR sample decoding, Gaussian interpolation, noise,
   pitch modulation, and the echo buffer with its 8-tap FIR. The BRR
   decoder and envelope machine are each small; the *integration* (IPL
   handshake, port protocol, timer trio, sample-accurate-enough sync
   with the main CPU at the right clock ratio) is where the care goes.
   Call it **1.5x the NES APU** in code, more in debugging.
5. **DMA/HDMA + 5A22 peripherals.** 8-channel DMA (all transfer modes),
   HDMA per-scanline, controller auto-read, multiply/divide unit, IRQ
   timers (H/V counters). Straightforward, mostly bookkeeping.

## Size estimate, honestly

The phase-1 NES core is ~3,000 lines of C for CPU + PPU + APU + two
mappers. Scaling by the items above, the SNES core lands at **roughly
9,000–12,000 lines** for the LoROM/HiROM, no-enhancement-chip machine —
about **3–4x the NES core overall**, with the PPU and the 65c816 as the
two big rocks and the SPC700/DSP as a third, smaller one. In calendar
terms for this house (one pen, verified in small passes): the NES core
was one phase; budget the SNES as **three to four phases** of the same
size — CPU + memory map first (with its test battery), PPU second,
SPC700/DSP third, integration and the frame-hash battery last.

## What phase 1 already guarantees it

- The interface is frozen (EMU-STANDARD v1) and was designed with SNES
  numbers in it (256x224 framebuffer, the X/Y/L/R button bits), so the
  desk's loader needs no changes to mount it.
- The build discipline (stock clang wasm32, two host imports, no
  Emscripten) is proven by the NES core's build.
- The verification pattern (headless native harness, synthetic + freely
  distributed test ROMs, framebuffer hash determinism) transfers as-is.
