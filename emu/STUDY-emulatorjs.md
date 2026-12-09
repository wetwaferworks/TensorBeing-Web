# STUDY: EmulatorJS — what it is, and what we are not taking from it

Clean-room study, 2026-12-08. Sources: the EmulatorJS project site and
documentation (emulatorjs.org), the project's GitHub presence and release
notices as surfaced by downstream integrators (RomM documentation, third-party
license notices that reproduce EmulatorJS's own terms), and the DeepWiki
architecture mirror of the EmulatorJS source tree. No EmulatorJS source code
was read line-by-line for implementation purposes, and none of its code, its
cores' code, or libretro core code is used in our core. This document records
architecture and licensing facts only — the level of detail any integrator
needs to decide "adopt or build our own."

## 1. What EmulatorJS actually is

EmulatorJS is **not an emulator**. It is a JavaScript **front-end / loader**
around other people's emulators:

- **Cores.** The emulation itself is done by **libretro cores** — the same
  standalone emulator engines RetroArch uses (for NES: the Nestopia and
  FCEUmm libretro cores; for SNES: Snes9x). EmulatorJS does not write these;
  it packages them.
- **How the cores are built.** Each core's C/C++ source is compiled to
  WebAssembly **with Emscripten**, and shipped as a per-system bundle in a
  `data/` directory: a `.wasm` plus a `.data` file (the Emscripten-packaged
  virtual filesystem payload: RetroArch configuration, core options, shaders,
  and the core binary's runtime assets). A core that fails to start is, in
  practice, usually a missing or misplaced `.data` bundle.
- **The loader.** A page sets a handful of globals (`EJS_player`,
  `EJS_core`, `EJS_gameUrl`, `EJS_pathtodata`, …) and loads `loader.js` from
  the data path. The loader builds the player UI (menus, save-state slots,
  screenshots, cheats, fullscreen, on-screen touch controls), starts the core
  in a **Web Worker**, hands it the ROM bytes, routes video to a canvas,
  audio through Web Audio (AudioWorklet), and input from keyboard, touch
  overlay, or the Gamepad API. Once loaded, a session runs entirely
  client-side with no network calls.
- **Storage.** Persistence rides on **Emscripten's FS API**: MEMFS (volatile,
  in-memory) for ROM data and configuration, and **IDBFS** (IndexedDB-backed)
  mounted at the saves path for battery saves and save states that must
  survive the session. The directory layout mimics a RetroArch home directory.
- **Threading caveat.** Multi-threaded core builds use `SharedArrayBuffer`,
  which browsers only expose to cross-origin-isolated pages (COOP/COEP
  headers); single-threaded builds sidestep that at some speed cost. Netplay
  exists and, when enabled, switches some assets to the project's nightly CDN.
- **Distribution.** Self-hosted (it is explicitly "a library/plugin, not a
  standalone website") or loaded from the project's public CDN
  (`cdn.emulatorjs.org`). Releases are versioned (stable / latest / nightly
  channels); the current stable line at study time is 4.2.x.

So a visitor-facing integration looks like: host (or CDN-link) the `data/`
tree, drop a `<div>`, set four or five `EJS_*` globals, point `EJS_gameUrl`
at a ROM the visitor supplies or the site hosts, and the loader does the
rest. The site's own code is a few lines; everything else is upstream's.

## 2. Licensing posture

- **EmulatorJS itself: GPL-3.0.** Copyleft, with the source-availability
  obligations that follow anything distributed combined with it.
- **The cores are a license mosaic, and the distributor inherits all of it.**
  FCEUmm is GPL-family; Nestopia's libretro core is GPL-family; mGBA is
  MPL-2.0; some cores are GPL-2.0-or-later. **Snes9x — the SNES core — is
  under Snes9x's own license, which carries a non-commercial restriction**
  on use/copy/distribution (integrators' notices reproduce this explicitly
  and scope their own use as noncommercial because of it). Any site shipping
  EmulatorJS is therefore shipping a bundle whose terms differ per system,
  at least one of which forbids commercial use outright.
- **ROMs/BIOS:** EmulatorJS ships none; visitors supply their own. That part
  of its posture matches ours.

## 3. The two structural findings for JD

**(a) The cores are Emscripten artifacts, which collides with this project's
standing rule at the artifact level.** Our rule is not "prefer stock clang";
it is *never import or use Emscripten* — no emcc output, no EM_ASM/EM_JS, no
Emscripten runtime, no Emscripten FS. EmulatorJS's cores are Emscripten
builds end to end: the `.wasm` files are emcc products, the `.data` bundles
are Emscripten's file packaging, and the persistence layer is literally
Emscripten's FS API (MEMFS/IDBFS). Adopting EmulatorJS would not bend the
rule; it would import the cursed library as the foundation of the games
corner, in prebuilt form where we cannot even audit what runtime surface we
took on. The front-end JS is the only part not built by Emscripten, and it
exists solely to drive the Emscripten parts.

**(b) Its license posture is the opposite of this project's.** Wet Wafer
Works work is MIT/public by JD's standing ruling ("knowledge should be
free"). EmulatorJS would make the games corner a GPL-3.0 distribution
carrying a per-core license mosaic, including a non-commercial SNES core —
inside a site whose own code we intend to keep unencumbered, and whose
future (donations, a possible Steam presence for sibling work) should never
have to ask whether a bundled emulator core forbids the use. Clean-room
cores written by us, from public hardware documentation, carry our license
and no one else's.

A third, softer finding: **bloat is structural there.** A generalist
front-end for ~40 systems drags a RetroArch-shaped configuration tree,
shader packs, a virtual POSIX filesystem, and per-system `.data` bundles
(a full self-host install is on the order of hundreds of MB across all
systems) to do what our corner needs for exactly two systems. JD's instinct
("most of the time that stuff is full of bloat") is, for our scope, simply
accurate.

## 4. What we ARE taking

Ideas at the level of *what a visitor experiences*, which are not code and
not protectable expression we need to avoid:

- A core is loaded on demand when a game is picked; the page does not pay
  for systems nobody opened.
- The visitor supplies ROM bytes from their own device; nothing uploads.
- Saves and states persist in browser storage across visits.
- Keyboard + gamepad + touch are all first-class input.

Everything else — interface shape, contracts, code — is ours, defined in
`EMU-STANDARD.md` and implemented from public hardware documentation
(NESdev wiki and its linked primary docs for the NES; fullsnes / Nocash
documentation for the SNES).

## 5. What we are NOT taking (explicit)

- No EmulatorJS JavaScript (loader, emulator runtime, GameManager, UI).
- No libretro API or libretro core code (Nestopia, FCEUmm, Snes9x, or any
  other core), in source or binary form.
- No Emscripten-built artifact of any kind.
- No `.data` bundle format, no Emscripten FS, no RetroArch config layout.
- No CDN dependency: our cores are served from our own Pages tree, same as
  the rest of Tensor Pets.
- No ROMs. Verification uses freely-distributed test ROMs only, and even
  those are not bundled into the shipped site.
