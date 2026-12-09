# Terminology audit, 2026-12-08 (Crew A, Residential Presentation)

Directive section 2 asks for the migration from TensorPet to Tensor
Being to be completed throughout the application. The Dec 8 rename
and Crew B's schema v2 migration already covered the main surface.
This audit swept what remained: the whole repo (web UI copy, web
docs, engine-wasm docs and strings, README, serialized record field
names and event descriptions), searching for "pet" as a noun for the
being, "owner", "feeding" for the being, "training", "commands"
where the product means invitations, and the old product name in
any casing.

The shipped product name is "Tensor Beings" (plural) for the
product and "Tensor Being" for one resident. The one-word form
"TensorBeing" is Gizmo's document styling, not the product name;
it survives only in the places row C7 lists.

Dispositions: (a) fixed now, in this crew's commits; (b) fixed with
a versioned, additive migration (nothing stored is dropped or
rewritten); (c) left in place, with the reason recorded here.

## (a) Fixed now: user-facing copy and docs

| # | Survivor | Fix |
|---|---|---|
| A1 | README title and product references ("Tensorpets-Web is the browser edition", "the Tensor Pets prototype", "the Tensor Pets look") | Title and copy now read Tensor Beings, Web Edition. The GitHub repo name is kept and labeled as the pre-rename name (see C4). |
| A2 | Page footer: "Tensorpets-Web, Wet Wafer Works, MIT" | "Tensor Beings, Web Edition, Wet Wafer Works, MIT". |
| A3 | The being's snack: button "Feed a tensor snack", chat line "Fed (name) a tensor snack", journal line "Feeding: Satisfaction and Calmness rose..." | Button "Offer a tensor snack", chat line "Offered (name) a tensor snack", journal line "Nourishment: ...". The handler is renamed feedBeing to nourishBeing. Directive mapping: Feeding becomes Nourishment. (Feeding Miso is a different matter; see C2.) |
| A4 | Experiment log payload note: "the demo / scheduler layer of Tensorpets-Web" | "...of Tensor Beings, Web Edition". The payload's fields are row B1. |
| A5 | Converter demo strings: "Tensorpets-Web converter demo", "Tensorpets-Web demo metacognate" (seat.json provenance text a visitor downloads) | Both now name Tensor Beings, Web Edition. The native tool names inside the same strings stay (C5). |
| A6 | File header product names in web/app.js, web/engine.js, web/converter.js, web/style.css, web/tests/harness.mjs, web/tests/run-all.mjs, web/verify-engine.mjs, web/verify-converter.mjs, shards/loader.js, shards/split_nq2.c, shards/sha256.h, engine-wasm/src/tpw_api.c, engine-wasm/shim/include/stdio.h, engine-wasm/src/ntse/udec_dtc_lane.h, web/artstudio.js | Each now heads itself Tensor Beings, Web Edition (artstudio.js: "Tensor Beings artstudio.js"). Stored-data slugs inside those same files stay (C1). |
| A7 | Doc titles: shards/SHARD-SPEC.md, webgpu/DESIGN.md, and the workstream line in web/CONVERTER-DESIGN.md ("Workstream 4 of Tensorpets-Web") | Retitled to Tensor Beings, Web Edition. Historical references inside CONVERTER-DESIGN stay (C5). |
| A8 | Closet comment in app.js: "the same state the customize controls use" | "...the self-expression controls use" (directive mapping: pet customization becomes self-expression). |
| A9 | The page's closet copy ("The closet's limit, plainly: the engine bridge today proposes and decides the default record only...") | Rewritten for the completed wardrobe: the wardrobe section of the page now describes the real garment vocabulary, both proposal origins, and the Decide seal. This was copy made false by the wardrobe work, not only by terminology. |

## (b) Fixed with a versioned, additive migration

| # | Survivor | Migration |
|---|---|---|
| B1 | Experiment log export payload carried the resident's name in a field named `pet` (buildXlogPayload in web/app.js), with no format marker | The payload now also carries `format: 'tensor-beings-experiment-log-v2'` and the canonical field `being:`. The `pet:` field is still written, as a deprecated compatibility alias, so older log readers keep working. Nothing already exported changes retroactively, and no stored state is touched, so the page state schema stays at Crew B's version 2. |
| B2 | (Already landed before this audit, recorded for completeness) Stored chat messages with sender 'pet' | loadPersisted rewrites the sender to 'being' on load, additively, in the rename crew's migration. Stored experiment events and art records gained originClass in Crew B's v1 to v2 migration (see ORIGIN-CLASSIFICATION.md). |

## (c) Left in place, and why

| # | Survivor | Why it stays |
|---|---|---|
| C1 | Stored-data compatibility slugs: localStorage keys `tensorpets-web-state-v1` and `tensorpets-web-journal-v1`; engine journal path `tensorpets-web-journal.jsonl`; self directory `tensorpets-web-self`; OPFS pack path `tensorpets/packs/<gen>`; seat format tag `tensor-pet-seat-v1`; converter demo seed `tensorpets-web-demo-seed`; payload field `experiment: 'tensorpets-web room log'` | Renaming any of these orphans a visitor's saved state, packs, or seat files, or breaks a reader of an exported log. They are identifiers, not copy. The v2 payload (B1) carries the new name alongside them. |
| C2 | Feeding Miso: "Feed her" button, "the cat's feeding bowl", the cat-feeding deliberation question, the engine activity `feeding_cat`, the pose map's feed entry, the cat battery's feeding checks | This is genuinely feeding a cat. Miso's care keeps the plain word, exactly as the campaign scope states. |
| C3 | The verb "pet" for petting Miso: cat_care kind 'petting', activity `petting_cat`, "petting: a visitor's hand is +5 happiness" in the cat battery | Petting a cat is the act itself, not a name for the being. |
| C4 | The GitHub repository name Tensorpets-Web in shards/HOSTING.md release URLs, and the CNAME domain tensorpets.com (also the app.js comment naming the domain) | Live external identifiers. The URLs resolve real hosted packs; the domain is the site's address. Renaming them is a hosting decision for JD, not a copy fix. |
| C5 | Provenance and historical records: engine-wasm/PORT-INVENTORY.md (which carries its own rename note at the top), engine-wasm/BASELINE-2026-12-08.md, engine-wasm/BUILD-REPORT.md, REVIEW-2026-12-08.md, and the native references inside web/CONVERTER-DESIGN.md and README (`pchie_pet`, `pchie_playground`, the Tensorpets repository) | These record what things were called when they happened, or name tools in another repository by their real names. Rewriting them would falsify the record. The baseline in particular is the pre-expansion anchor the campaign compares against. |
| C6 | Vendored upstream text (bolt-pch-ie, byte-identical by the port rule): metacognate.h and .c ("the model metacognate feeding system", "a training session", "Breeding and training themselves are not this harness's..."), nq2_stream ("does the feeding", of data streaming into a model), and the "command line" and "takes ownership" phrasing across hemi_spawn.h, being_engine_setup.h, glimmer_process.h, harness.h, being_session.h, spine.h, research.h, pch_stack.h, tpw_adapter.h | "Feeding" and "training" here describe model data pipelines in the upstream harness's own words; "command line" is operating system terminology, not an invitation to the being; "ownership" is C memory ownership, not a product "Owner". Editing vendored files breaks the byte-identical diff the port is verified against. Any rename belongs upstream first. |
| C7 | The one-word form in identifiers and slugs: window.TensorBeingArtStudio, the art studio and knowledge localStorage keys (`tensorbeing-artstudio-v1`, `tensorbeing-knowledge-*` and siblings), pack download file names (`tensorbeing-<format>-<gen>.nq2`), and Gizmo's directive filename cited in the baseline | Code identifiers and stored-data keys, not displayed copy. The keys are Crew C and Crew D stored-data compatibility (C1's rule). The filename is a citation. Displayed copy everywhere uses "Tensor Beings" or "Tensor Being". |
| C8 | GPU terminology in webgpu/DESIGN.md ("command encoder", "command flow") | WebGPU API vocabulary: a GPU command encoder is a technical object, not a command given to the being. |
| C9 | DOM and test-harness vocabulary: `ownerDocument` in web/tests/harness.mjs | The standard DOM property name. |
| C10 | "profile" in the body sprite comments ("profile, facing left") | A drawing term (a side view), not a pet profile. The product's identity record wording already stands in the UI and docs. |

## Sweep notes

- "Owner" as a product term for the visitor: no survivors. Every
  remaining hit is C memory ownership (C6) or ownerDocument (C9).
  The visitor wording was already in place from the rename.
- "Training" as a product term: no survivors outside C6.
- "Commands" as a product term for invitations: no survivors. The
  page's station and easel copy already speaks of invitations and
  suggestions; remaining hits are C6 and C8.
- "Pet" as a noun for the being in UI copy, docs, or event
  descriptions: no survivors outside the C rows above. The word
  remains only where it names the cat's care, a stored-data slug,
  a historical record, or vendored upstream text.
- Wardrobe note, for the record: the page's staged wardrobe styles
  (tee, hoodie, sweater, jeans, shorts, the shoe styles) are the
  page sprite vocabulary, not engine garments. The wardrobe
  completion in this crew's other commits keeps them as staging
  only, and gives every outfit a mapping into the engine's own
  garment words, which are what a proposal can actually wear.
