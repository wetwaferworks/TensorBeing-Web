# Gallery slot reconciliation (coordinator's integration note, 2026-12-08)

Two slot registries landed in the residential campaign from two crews
working in parallel. They are NOT yet wired to each other: the page's
procedural easel art hangs in the scene slots (Crew B), and engine
canvas artworks display through the engine registry and the studio
panel (Crew D). Both comply with JD's gallery ruling (every room two
to three slots, the Studio up to four plus additional easels, house
total around 12 to 15) as each crew read it. They diverge in three
ways, recorded here so the unification is a wiring job, not a
surprise:

| Room | Scene slots (Crew B, `GALLERY_SLOTS` in app.js) | Engine registry (Crew D, `SLOT_TABLE` in art.c / artstudio.js) |
|---|---|---|
| Living room | 2 wall (`living-1`, `living-2`) | 3 wall (`living-room-1` to `living-room-3`) |
| Bedroom | 2 wall (`bedroom-1`, `bedroom-2`) | 2 wall (`bedroom-1`, `bedroom-2`) |
| Study | 2 wall (`study-1`, `study-2`) | 2 wall (`study-1`, `study-2`) |
| Art Studio | 4 wall (`art-1` to `art-4`), plus 2 display easels as furniture placement records (`display: true`), outside the slot table | 4 total: 2 wall (`studio-1`, `studio-2`) plus 2 display easels as slots (`studio-easel-1`, `studio-easel-2`) |
| Kitchen | 2 wall (`kitchen-1`, `kitchen-2`) | 2 wall (`kitchen-1`, `kitchen-2`) |
| Meditation | 2 wall (`meditation-1`, `meditation-2`) | 2 wall (`meditation-1`, `meditation-2`) |
| Total | 14 wall slots + 2 easel props | 15 registry slots |

Other divergences: id scheme (scene uses short room names, `living`
and `art`; the registry uses `living-room` and `studio`), and
coordinates (scene slots carry SVG 640x480 rects; registry slots
carry points on a room percentage grid).

## Unification plan (when the art study reports)

The revised art study's final per-room counts are the reference both
crews were told to expect. When it lands:

1. Pick the canonical per-room counts from the study, within JD's
   ruling (living room settles the 2 vs 3 question; the Studio
   settles whether its four are wall-only or wall plus easels).
2. Make the scene's `GALLERY_SLOTS` and the engine `SLOT_TABLE` the
   same set: same ids (adopt one scheme), same rooms, same kinds;
   easels are slots of kind `display-easel` in both, matching the
   placement-record shape both crews already use.
3. Wire the scene frames to the engine registry so a `display`
   operation on a registry slot hangs the engine artwork in the
   matching scene frame, and the page's procedural art keeps its own
   clearly labeled lane.
4. Update the home, rooms, and studio batteries' slot assertions in
   the same commit; no battery keeps a stale count.

Until then, neither registry is wrong; they are two halves of one
gallery that have not been introduced. This note is the introduction
paperwork.

## UNIFICATION: DONE (Pixel House Engine integration, 2026-12-09, Crew B)

Executed at the engine's count. art.c's `SLOT_TABLE` (15 slots,
`PCHIE_ART_SLOTS=15`, slot numbers sealed as u8) is the hard
canonical constraint and engine C did not change.

- **Single page source:** `SLOT_TABLE` in artstudio.js (the page
  mirror of art.c). artstudio.js now loads before app.js in
  index.html (it is dependency-free; nothing else references it at
  load), and app.js's `GALLERY_SLOTS` is a derivation from it:
  15 entries in the same order, so scene index + 1 == engine slot
  number. Room keys map `living-room` -> `living` and
  `studio` -> `art`; kind is preserved (`wall` | `display-easel`).
  Each entry carries a pixel rect in the 640x480 house plan: wall
  slots on their room's north wall strip, the two easels at the
  Art Studio's display-easel floor positions.
- **Final counts:** Living Room 3, Bedroom 2, Study 2, Art Studio 4
  (2 wall + 2 display easels), Kitchen 2, Meditation Space 2 = 15.
- **Furniture:** slot placement records regenerate from the unified
  table; the two `prop-easel-display` records folded in as the
  `studio-easel-1` / `studio-easel-2` slot records.
- **Migration:** saves indexed by the old 14-slot order remap by
  slot identity on load (`unifyGalleryState` in app.js, gated by
  the `galleryUnified` flag): old living-1 -> living-room-1,
  living-2 -> living-room-2, bedroom-1/2 -> bedroom-1/2,
  study-1/2 -> study-1/2, art-1 -> studio-1, art-2 -> studio-2,
  art-3 -> studio-easel-1, art-4 -> studio-easel-2,
  meditation-1/2 -> meditation-1/2, kitchen-1/2 -> kitchen-1/2;
  living-room-3 is new and starts empty. Hang times travel with
  their hangings. Proven by web/tests/gallery-unification-smoke.mjs.
- **Scene wiring:** scene frames render the being's hung artwork
  through the house engine's `setSlotArt`; empty slots show the
  Art B slot motif dressing or blank paper per the slot's current
  dressing state. The page's procedural-art lane stays clearly
  labeled as before.

**Open item, recorded plainly:** the art study's 3-per-room
distribution (18 wall slots) exceeds the engine's 15-slot registry
(15 registry slots). The study distribution is NOT adopted; it
awaits an engine-side decision. No engine C was changed to chase
it.
