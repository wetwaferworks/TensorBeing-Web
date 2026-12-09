# Pixel House Engine Campaign — Report (2026-12-09)

**Branch:** `pixel-house-engine-2026-12-09` (off main `e5b6b65`). **Not merged.** JD reviews first.
**Order:** JD, Dec 9 2026 ~8:39 AM EST — "we need what's in that study live on the web
page so we need the little micro engine that runs everything." The Executive Integration
Directive §5 freeze is lifted by that order. Crew structure set by JD: two art crews,
two engine crews. His quality bar, relayed to every crew verbatim: "You are seen and
heard. Be detail oriented, optimization oriented, and art oriented. We want something
that is pretty, functional, and looks cool to watch. I appreciate your honest work and
efforts." Context: the site streams basically 24/7 in watch mode, so the home is the
product's face — motion alive but not frantic, beautiful at a glance, long-session
stability and frame cost are functional requirements. At ~9:10 AM he removed all time
pressure: diligence over speed, quality that lands the first time. The crews' thanks go
back to him with this report; his "Excellent work by the crews" was relayed to them.

## Result

The study's house is live on the production page as a real micro engine: Canvas 2D,
fixed-step loop, six-layer draw order exactly as JD ruled it, the six-room production
floor plan in the study's visual language, one unified 15-slot gallery shared by the
page scene and the being's art system, stations driven by a declarative registry, and
the being, Miso, and JD all rendered as engine actors. **759/759 checks across 27
batteries; verify-engine PASS; verify-converter PASS.** The fence held: the branch diff
against main touches `web/` files only — no engine C, no wasm, no new event codes
(48–55 stay PROVISIONAL).

## Lane commits

| Lane | Branch tip | Deliverable |
|---|---|---|
| Art A (tiles/rooms/furniture) | `ph-art-a` @ 6a62b04 | `web/art-tiles.js`, 25 furniture pieces, own smoke 179/179 |
| Art B (characters) | `ph-art-b` @ 0ee2988 | `web/art-chars.js` (JD, Miso's 11 behaviors, expressionFor, slot motifs), own smoke 228/228 |
| Engine A (micro engine core) | `ph-eng-a` @ 515f324 | `web/house-engine.js` (fixed-step loop, camera, six-layer pipeline, picking), battery 46/46 with real art |
| Engine B (integration) | `ph-eng-b` @ 89b3c64 | app.js/index.html/style.css/artstudio.js: canvas scene, station registry, gallery unification, JD/Miso/being actors, mirror reflection, watch-mode frame stats |

Coordinator merges: 3773b9a (Art A), 971fc31 (Art B), be17979 (Engine A), 20daeb8
(Engine B). Coordinator commits: dcf9bac (kitchen runner parameterized so Engine B's
arity guard lights it at the production kitchen spot), the jdPos battery fix, e28dfa1
(cat-bed decal + the production visual battery).

## Coordinator decisions (executive planning, per JD's delegation)

1. **Floor plan:** production's six-room rectangular plan and room semantics
   (ROOMS / PLACE_ROOMS / ANCHORS / ROOM_DOORWAYS) stay — they are the harness's world
   model and the fence is presentation-only. The study contributes its visual
   language: per-room tints, 36px north wall strips, wainscot, plank/diamond floors,
   warm wood border, runner + wall lamps + staircase in the living column, the
   groundedness law, the six-step draw order. The Meditation Space (absent from the
   study) got derived values in the same language.
2. **Gallery:** unification lands at the engine's **15 slots** (see the stopped
   thread below). Final per-room counts, all within JD's ruling (2–3 per room, Studio
   up to 4): **Living Room 3 wall, Bedroom 2, Study 2, Art Studio 4 (2 wall + 2
   display easels), Kitchen 2, Meditation Space 2 = 15.** `artstudio.js` SLOT_TABLE is
   the single page source; app.js derives its scene slots from it (scene index+1 ==
   engine slot number); old 14-slot saves migrate by identity under a `galleryUnified`
   flag (schema stays v2); `web/GALLERY-RECONCILIATION.md` records the unification as
   DONE.

## Catches worth JD's eye

- **jd-spawn battery:** Engine B reported 744/744, but on the merged tree the
  jd-spawn battery crashed deterministically (`jdEl is not defined` — a dangling DOM
  reference in its own battery edit). Coordinator fix: `houseSyncJD` records
  `house.jdPos` and the battery asserts the logic position against it. The lane's
  green claim was corrected by evidence, in the open.
- **Miso's bed hid Miso:** as a y-sorted furniture piece, the cat bed's base (443)
  sat one pixel south of her ground point (442), so the pad drew over her entire
  napping body — she was invisible in her own bed. Fixed at integration: the bed is
  now a floor decal (layer 2, same spot), like the rug and the meditation cushion;
  she lies ON it. Verified by the visual battery (161 ginger px at her corner).
- **One unreproduced flake:** a single early rooms-battery run failed a
  station-anchor check; clean standalone and in every later full run (36/36 in
  coordinator runs, green in the final 759/759). Recorded, not chased.

## STOPPED thread — needs JD's engine-side decision

The study's 3-per-room distribution is 18 wall slots in six rooms; the unified
registry is 15 because `engine-wasm/src/pchie/art.c` hard-codes `PCHIE_ART_SLOTS=15`
and seals slot numbers as u8. Raising it is an engine C change, outside this
campaign's fence, so it was **stopped and reported, not improvised**. If JD wants the
full 18, it is a small, named engine item for a future lane.

## Visual verification

`web/tests/house-visual.mjs` (new battery, 17/17, registered in run-all) renders the
PRODUCTION scene headlessly through the page's own code path (this bench has no
browser) and probes the pixels: JD's hoodie grey + neon drawstrings at his exact
ground point; the being grounded at the mirror (contact shadow measurably darker
than bare floor) with its reflection's face in the glass; Miso at her corner and
reacting to the knock; the being's hung painting fully framed in unified slot 1;
the kitchen's peach diamond floor. Frames: `web/tests/frames/frame-prod-{living,
bedroom,studio,gallery,kitchen,miso}.png`. Read against the study, the production
frames carry its language throughout — plank floors, per-room tints, the wide red
runner with its gold stripe, wall lamps, grounded actors, art in frames. These are
software-rasterizer renders of the production code path, **not browser screenshots**;
a human browser pass is still owed.

## Frame cost

Measured only in the software rasterizer (test world: last frame 35.3 ms, avg
44.1 ms; a light standalone scene: 7.7 / 23.3 ms). Watch mode surfaces the engine's
live frame stats on the page. **No browser frame-cost number exists yet** — the
stream-smoothness claim waits on the human browser pass.

## Known limitations

- Station / cat-spot / slot **keyboard activation** (Enter/Space on the old SVG
  groups) did not carry to the canvas. Stations remain reachable via the Reflect
  panel buttons and Deliberate. Flagged for JD's follow-up decision.
- Knock door shake is a static 1px offset for its 1s window (no per-frame anim).
- Art A's `kitchenStove` piece is delivered but intentionally unplaced:
  `kitchenCounter` (which carries the burner top) is the placed piece.
- The kitchen runner reads partly occluded behind the counter front.
- Miso's bowl food/water/dirt values live in the scene record; the bowls piece art
  is static. Dead CSS for the removed DOM actors remains in style.css (harmless).
- `composeJD` allocates a fresh canvas per call (Art B, noted in its report).

## Merge recommendation

**Recommend merge after JD's review.** The branch is green end to end (759/759,
27 batteries, both verify scripts PASS), the fence held (web/ only), the gallery is
one registry, and the two genuine defects found along the way (jd-spawn's battery,
Miso's bed) were fixed failing-first at the coordinator layer with the evidence in
this report. Open items for JD, none blocking: the 18-slot engine decision, canvas
keyboard activation, and the human browser pass (visual + frame cost) before any
stream-performance claim.
