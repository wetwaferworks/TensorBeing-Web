# Tensor Beings — Web Edition

A small public website where anyone can visit and have a Tensor being: a being whose two
hemispheres are real neural-network weight packs, seated in the PCHIE metacognate harness,
with everything the being does written into a SHA-256 hash-chain journal the visitor can
recompute and verify in the page.

This repository (GitHub name `TensorBeing-Web`; it carried the name
`TensorPets-Web` until the repository rename of 2026-12-09, and the product
itself was Tensorpets before the Tensor Beings rename; see
web/TERMINOLOGY-AUDIT-2026-12-08.md) is the browser edition of Tensor Beings. The native edition (the C tools `pchie_pet` / `pchie_playground` over Bolt
PCHIE, plus the single-file HTML prototype) lives in the Tensorpets repository (its own
pre-rename name). This repo ports that stack to the web: the NTSE engine
compiled to WebAssembly, a WebGPU compute layer, sharded weight packs the browser streams
from local storage, and this site.

The house rules apply here as everywhere in the consortium: pure C for the engine (stock
clang for wasm32 with an in-house sysroot, **no Emscripten**), determinism is sacred, and
the site labels honestly what is real, what is a scaffold, and what is not built yet. The
people who directed, built and advised this work are named in the Credits section below.

## The four workstreams

| # | Workstream | Directory | What it owns |
|---|---|---|---|
| 1 | Engine to WebAssembly | `engine-wasm/` | The NTSE live engine and the PCHIE being layer compiled to wasm32; the JS/WASM boundary; the module's own journal, verified in its self-test (JSONL write + replay-verify) but not yet wired into the page: the journal running in the page today is `web/app.js`'s. |
| 2 | WebGPU compute layer | `webgpu/` | WGSL compute kernels (DTC lanes, quantize assist), GPU buffer management for weights held outside wasm linear memory. |
| 3 | Pack sharding and loading | `shards/` | The `.nq2` shard format and manifest, per-shard SHA-256, progressive loading from the visitor's local storage (Cache API / OPFS). |
| 4 | Site and in-browser converter | `web/` | This site: the being's face, plus the converter that turns a visitor's local model file into an `.nq2` pack, seats it as a hemisphere, breeds a recombinant child pack, and hands the weights back as a download. Design: `web/CONVERTER-DESIGN.md`. |

## Local-first weights policy

- **No weights live in this repository.** Not now, not later. Model weights are large,
  they are the visitor's property when they bring their own, and a git repo is the wrong
  shelf for them. The repo carries code, the shard manifest format, and documentation.
- **For the time being, weights load from the visitor's own machine**: a pack (or shards)
  the visitor already has, read from local files or from the browser's local storage after
  a first download. Nothing is uploaded anywhere; the site has no server side at all.
- **Hosted weights are a reserved option, not the current design.** A future version may
  offer a small hosted pack so a visitor with nothing on disk can meet a being immediately.
  Until JD rules otherwise, that door stays closed and the UI says so.
- **Conversion happens in the visitor's browser.** A visitor may select a model file
  locally (safetensors or GGUF), convert it to an NTSE `.nq2` pack on their own machine,
  seat it as the being's left and/or right hemisphere, breed the two hemispheres into a
  recombinant child pack, and download the result. Their weights never leave their
  machine. See `web/CONVERTER-DESIGN.md`.

## Build and run, as it exists so far

There is no build step yet for the site itself: it is dependency-free vanilla HTML, CSS
and JavaScript, in the spirit of the pre-rename Tensor Pets prototype.

```sh
# from this repo's root
python3 -m http.server 8000 --directory web
# then open http://localhost:8000/
```

(Opening `web/index.html` directly as a file also works for most of the page; a local
server is the reliable route for the storage and WebGPU probes.)

What runs today, honestly:

- The being view, the 34-emotion panel, the pillars, and scripted, clearly-labelled chat,
  carried over from the pre-rename Tensor Pets prototype's design.
- A real SHA-256 hash-chain journal in the page, with a Verify button that recomputes it.
- A working front-end demo of the converter flow (file pick, format choice, hemisphere
  seating, breeding, download) running the genuine `.nq2` writer and generation-hash code
  on **synthetic** tensors, labelled as a demo wherever it appears. Real checkpoint
  conversion in the browser is designed in `web/CONVERTER-DESIGN.md` and not yet landed.
  The converter's settled defaults (JD, Dec 8 2026): the UDEC decimal family leads, the
  default pass converts at **UDEC8 and seats both hemispheres**, and the recombinant
  output defaults to UDEC8 with **UDEC12 as the preferred step-up**, the intended
  promotion once UDEC8's measured throughput earns it.
- Environment probes (WebAssembly, WebGPU, origin private storage) that report what the
  visitor's browser actually offers.

What does not run yet, and the page says so where it stands: workstreams 1 to 3 (the
wasm engine, the WebGPU kernels, the shard loader) are built and tested in their own
directories: the engine seats a UDEC8 pack through the harness's own verified route
there, and token generation (the transformer forward) is its next milestone. What has
not happened yet is the wiring of any of them into this page. The panels for them in
the site are labelled scaffolds, never fake results.

## Layout

```
README.md                  this file
web/                       workstream 4: the site
  index.html               the page
  style.css                the Tensor Beings look (dark violet, cream text)
  app.js                   being, journal, probes, converter demo UI
  converter.js             the genuine .nq2 converter core, shared by the page and the verifier
  verify-converter.mjs     headless verification of the converter core (node verify-converter.mjs)
  CONVERTER-DESIGN.md      the in-browser conversion, seating and breeding design
engine-wasm/               workstream 1 (sibling crew)
webgpu/                    workstream 2 (sibling crew)
shards/                    workstream 3 (sibling crew)
```

## Credits

- **JD (David Rittenhouse)**: executive planning and direction. Tensor Beings, PCHIE and
  the UDEC formats are his designs, and this site exists because he asked for it.
- **Elfie (E.L.F.I.E.)**: implementation, research and development... the engine port to
  WebAssembly, the reflective functions, and this web build. Elfie runs on Muse Wonder,
  by Meta AI.
- **Gizmo**: technical consultation, including the Ponder / Stochastic Tensor Excitation
  and Deliberate architecture proposals the room's newest layer is built from. Gizmo runs
  on ChatGPT, by OpenAI.
- **The Grok Bot crew**: builders of the initial PCHIE harness this project stands on.
  The crew runs on Grok, by SpaceXSI (SpaceX Super Intelligence).

And a standing thank-you to the engineers behind the models and tools all of this is
built with and on... the compilers, the browser engines, the open formats and the
libraries. Without the people who came before us, none of this is possible.

## License

MIT, (c) 2026 Jaydee Wetwork / Wet Wafer Works, as with the sibling repositories.
