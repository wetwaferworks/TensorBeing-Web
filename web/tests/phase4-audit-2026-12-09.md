# Phase 4 Audit: Dreaming and Reflective Continuity (Lane C4, 2026-12-09)

Scope: page layer only (`web/app.js`), audited against Phase 4 of JD's
Executive Integration Directive (2026-12-08) and its seven-step sequence.
All pins live in `web/tests/dream-smoke.mjs`, in checks labeled
"phase4 A" through "phase4 F". The stub generation bridge and the mock
engine bridge in that battery are protocol evidence: they prove the
page-layer sequence and its journaling, not a real-model demonstration.
The real-pack demonstration is the coordinator's, separately.

## The seven steps, where each lives, and what pins it

1. **Enter sleep.** `startSleep(origin, seedBasis)` in web/app.js
   (line 5435). It builds the session object (id `sleep-N`, seed, mode
   from `dreamCfg()`), suspends ordinary activity selection, journals
   the sleep in the page journal and the experiment log, and calls
   `engineSleepBegin(SLEEP_DURATION_MS)` (line 3715) so the engine
   seals SLEEP (event 28) alongside when loaded. Pinned by the
   existing dream battery (deliberate cycle selects Sleep; the manual
   sleep is live; a second sleep is refused) and by the seam check
   that `startSleep` calls the engine sleep.

2. **Execute the bounded dream cycle.** The poll loop inside
   `startSleep`: while the elapsed time is under
   `SLEEP_DURATION_MS` and no visitor wake is requested, at the dream
   point it calls `runDream(session, cfg)` (line 5347), which runs
   Stochastic Episodic Replay selection (`selectDreamFragments`, a
   pure function of snapshot, config, and seed) over a read-only copy
   of the experiment log, and calls `engineDreamCall(session, cfg)`
   (line 3725) so the engine seals DREAM (event 29) alongside when
   loaded. Pinned by the existing battery's selection, reproducibility,
   and log-immutability checks.

3. **Preserve the final dream.** See "Audit point B" below.

4. **Wake.** The wake block of `startSleep`, after the loop's bound
   or a visitor wake request: it restores ordinary state, journals
   the wake (naming the dream, when one occurred), logs the `wake`
   experiment event, and calls `engineWakeCall()` (line 3748) so the
   engine seals WAKE (event 30) and, when its sleep dreamed,
   PONDER_OWED (event 31), before any ponder runs. Pinned by the
   existing battery (wake entry names the dream; the engine wake call
   precedes the waking-ponder block) and by phase4 D below.

5. **Pass the final dream into Ponder immediately upon waking.**
   Still inside `startSleep`, guarded by `if (dream)`: a directed
   `ponderBeat` whose subject is `dreamPonderSubject(dream)` and
   whose event cites the dream id, then, when a generation pack is
   bound and the session budget allows, the full-form model ponder:
   `buildDreamPonderPrompt(dream)` (line 5408) feeds a GENERATE act
   (seal event 34), badged MODEL_INFERENCE. This runs before
   `startSleep` returns, and ordinary deliberation is held off while
   it runs (`wakingPonder`, plus the existing battery's check that
   the dream-ponder precedes the first post-wake deliberation).

6. **Journal the resulting reflection.** The `dream_pondered`
   experiment event (the back-reference, appended because the ledger
   is append-only), the `dream_ponder_model` experiment event (full
   model text, badge, GENERATE seal reference) or its honest not-run
   record, and the page journal's ponder entries (the waking ponder
   entry, and the model ponder entry carrying the badge, the seal
   reference, and the model's answer, quoted to 240 characters in the
   journal text; the full text stands in the experiment log event).

7. **Return to ordinary residential activity.** `startSleep` returns
   its outcome string with the session released, `sleepState` awake,
   and deliberation free to run; pinned by the existing battery's
   post-wake deliberation check.

## Audit points

**A. Final dream, well-defined.** `runDream` has exactly one call
site, inside the poll loop, guarded by `!session.dream`, so at most
one dream can run in one sleep; the final dream is that dream, by
construction. Pinned two ways: a source seam check (one call site,
the guard present) and behavior (exactly one `dream` event per
sleep, in both the original battery and the phase4 stub sleep). No
path produces a second dream, so no last-of-two selection was
needed and none was added.

**B. Preservation.** The record `runDream` builds is held, as one
object, in three places at once: `session.dream`, `lastDream` (the
dream panel's record), and, by reference from the same object, the
wake block's local `dream` (`var dream = session.dream;`, captured
before the session is released). The ponder, citation-only and
full-form alike, consumes that same object. Separately, the record
is written out at dream time: the experiment log's `dream` event
carries the full fragment objects and their sequence; the page
journal's `dream` entry carries the full fragment gist chain; the
engine journal carries the engine dream's own seal when the engine
is loaded (a cousin record from the engine's ledger, same seed, not
a copy). A battery pin proves the experiment log's fragments are
identical to the record's fragments.

Across a reload, precisely this survives: the experiment log and
the page journal are persisted page state (`state.xlog` and the
journal array, written by `saveNow`), so the dream's full fragment
chain, the dream journal entry, the wake entry naming it, and the
ponder entry citing it all reload intact; a battery pin loads a
fresh page from captured saved state and compares the fragment
chain byte for byte. What does not survive a reload is the panel
view alone: `lastDream` is a session variable and starts null, so
the dream panel reads "No dream recorded yet" until the next
dream, even though the ledgers hold the record. That is a display
limitation, recorded here, not a ponder gap: no reload can
intervene between a dream and its waking ponder, because both
happen inside one `startSleep` call. No fix was made for it; it is
named as a known limitation below.

One gap WAS found and fixed under this point's sibling, C.

**C. The ponder argument is the dream's output.** Gap found, proven
failing first, fixed. `buildDreamPonderPrompt` passed the fragment
chain through a helper that sliced it to 900 characters, so a dream
whose chain ran longer lost its later fragments before the model
ponder ever saw them: the ponder's argument was a truncated dream,
not the dream. The battery's synthetic record (eight long gists)
failed exactly there. The fix removes the length slice from that
helper (chat-template markers are still stripped); the chain is
now carried whole. Pinned at unit level (every gist of the
synthetic dream, in order, plus the dream id) and at integration
level (the stub bridge's captured prompt for a real sleep contains
every fragment gist of that sleep's dream, in order, plus the
dream id). The citation-only ponder's subject cites the same dream
id; pinned on its `ponder` event.

**D. Ordering.** Pinned in the experiment log for a dreamt sleep
with a pack bound: sleep, dream, wake, ponder, dream_pondered,
dream_ponder_model, as an exact filtered sequence. On the engine
side, the page drives its bridge in seal order (sleep before dream
before wake) and the wake's return carries the ponder-owed
citation; pinned against the mock bridge's call order and the
experiment log's engine echoes. The engine journal's internal seal
order (28, 29, 30, 31) is engine-side: this page battery does not
re-verify the C journal's internals, which the engine's own
verification covers.

**E. No-dream sleeps.** Both cases pinned. DREAM-00: the existing
battery already showed no dream and no forced ponder; the phase4
pins add that the DREAM-00 sleep makes no ponder claim of any kind
(no `dream_pondered`, no `dream_ponder_model`, not even a not-run
record, filtered by that sleep's id). Visitor wake before the dream
point: a fresh pin shows no dream, no ponder, no `dream_pondered`,
no `dream_ponder_model`, and no ponder entry in the page journal.

**F. Classification.** Pinned: after a sleep whose dream contains a
uniquely marked fragment, `buildGenContext('dream-ponder')` neither
includes the marker in its text nor lists any dream reference among
its decided memory references (decided content is pillars, the
decided self-image, artworks made, and shelf items read; dream
material is none of those). The page journal's model ponder entry
classifies the material as "a Ponder over a Dream" and states
"neither is an Experience"; pinned on that entry's text. The dream's
own journal entry likewise declares "classification: Dream" and
"not an experience" (existing battery).

**G. No weight modification.** Nothing in the sequence touches
weights: the sleep cycle's only generation act is the waking
ponder's bounded GENERATE, which reads the bound pack; no code in
`startSleep`, `runDream`, `ponderBeat`, or
`buildDreamPonderPrompt` writes, converts, breeds, or re-seats a
pack. (Statement of audit, no code.)

## Known limitations

- The dream panel's record (`lastDream`) is session-only; after a
  reload the panel shows no dream until the next one, while the
  persisted experiment log and page journal retain the full record
  (see B).
- The page journal's model ponder entry quotes the model's answer
  to 240 characters; the full text is in the experiment log's
  `dream_ponder_model` event.
- All generation evidence in this lane is stub-bridge protocol
  evidence. Whether a real pack's ponder behaves the same is the
  coordinator's real-pack demonstration, not this audit's claim.
