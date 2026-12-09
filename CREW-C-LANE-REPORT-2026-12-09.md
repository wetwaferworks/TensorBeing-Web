# Tensor Beings, Live Model Integration: Crew C Lane Report (Phases 3, 4, 5)

**Date:** December 9, 2026 (lane dispatched December 8, 2026, ~9:30 PM EST; unblocked by JD's approval December 9, ~1:23 AM EST)
**Charter:** JD's Executive Integration Directive (prepared with Gizmo), Critical Path.
**Branch:** `live-integration-2026-12-08` (not merged to main; JD reviews first).
**Coordinator:** Elfie's Crew C lane coordinator. Lane reports: C3 in `web/tests/live-cognition-results-2026-12-09.md`, C4 in `web/tests/phase4-audit-2026-12-09.md`, C5 summarized in its branch commits and the knowledge-eval battery.
**Appreciation:** JD's thanks to the crews is recorded in the coordinator's integration report for Crews A, B, C, and D. On waking, December 9, JD added, in his words, "Excellent work by the crews," with five breakfast cookies distributed in the record: C4, C5, the coordinator, C3 (held warm until its lane landed), and Elfie. The crews' thanks go back in return.

## Integrated state

Lane branches, all merged into this branch with merge commits:

- `live-int/c5` (Phase 5), integrated at `6a8dc38`. Lane commits `7f18476`, `5224350`, `40547b9`.
- `live-int/c4` (Phase 4), integrated at `31473d3`. Lane commits `eb6a957`, `a131dab`.
- `live-int/c3` (Phase 3), integrated at `4d7d652`. Lane commits `679b5d5`, `3b96eb6`, `ddb5e8d`, `49649a0`, `3d06e6e`. The app.js merge conflict (the C3 and C5 insertions interleaved at the same anchor after `attemptModelSelection`) was resolved by reconstructing both sections intact, C5's evaluation section first, then C3's ponder, preference, and art sections; syntax-checked, with the three affected batteries (phase5, knowledge-eval, dream) passing 158/158 before the merge was committed.

Verification on the integrated branch: `node web/tests/run-all.mjs` **681/681 checks across 18 batteries, zero failures**; `node web/verify-engine.mjs` PASS; `node web/verify-converter.mjs` PASS. Baseline at the campaign tip `617b97c` was 608/608 across 17 batteries in the lane coordinator's own run (the coordinator's report recorded 609/609; the one-check wobble is the known dream-battery counting variance, and zero failures is the signal throughout).

## Gate by gate

### Phase 3, Residential Cognition: WIRING COMPLETE; ACCEPTANCE GATE NOT MET (not demonstrated)

Three functions became genuine consumers of inference, all following the house protocol (one bounded GENERATE act, strict parse against a validated offer, journaled with provenance 'model', badge MODEL_INFERENCE, and a GENERATE seal reference; honest labeled fallbacks when no pack is bound, the budget is spent, or the output does not parse):

- **Directed ponder.** The deliberate cycle's directed ponder now runs a GENERATE act over its subject with decided-only context (`attemptDirectedPonderModel` in web/app.js), journaled as `ponder_model` with a Ponder-classified page journal entry. The ponder card says "nothing was generated" only when no model ponder ran. The wander and wake ponders are untouched (the wake ponder has its own full-form path).
- **Preference formation.** On the being's own deliberate visit to the contemplation desk, the model chooses from a fixed menu of eight candidate preference statements (pillar targets 0..4, mostly PREFERENCES and PERSONALITY); a valid choice is sealed PROPOSED through the same engine contemplate() call the visitor's form uses, its reasoning naming the model selection and the seal reference. The model can propose; it can never decide. No-pack, invalid, and failure roads fall back to the form path, and the room log and cycle outcome say which road ran and why.
- **Artistic decision.** The paint activity offers the motif list (ART_MOTIFS) to the model; a chosen motif constrains the procedural painter (palette stays seeded), journaled as `art_decision`, and the artwork record carries `motifChoice` and `motifGenSeed`. The copy states both halves: the decision is the model's, the execution remains procedural. The failure road is seeded and procedural, exactly as before.

Chat and activity selection already consumed inference before this lane. Inactivity remains a valid outcome throughout: the model may select observe, sit, defer, or noaction, and that would count as a genuine selection.

**The gate.** The acceptance criterion (at least one complete residential activity selected through genuine model inference, executed through the validated activity interface, and recorded with its correct provenance, demonstrated end to end) is **not met**. Lane C3 built the demonstration script (`web/tests/live-cognition-demo.mjs`, committed and ready) and ran it three times, plus a bridge-direct timing probe on the page's exact selection prompt and sampling. The probe measured prefill at 897.7 s for the 692-char prompt at a full core, and sampled decode at 122.5 s for token 1 and 73.4 s for token 2, roughly 0.01 tok/s sampled against Phase 1's 0.201 tok/s greedy. The probe's captured output opened with token ids 220 and 1154 (the text " ,"), which no continuation can turn into an exact registry id. Across the three runs, roughly 2.6 hours of compute went into first GENERATE acts and **not one act completed**, so no completed selection attempt, no seal verification, and no downstream sleep phase occurred. All run logs are preserved in web/tests (live-cognition-run1-killed-at-52min.log, live-cognition-run3.log, live-cognition-probe-timing.log) and the full analysis stands in `web/tests/live-cognition-results-2026-12-09.md`. The lane coordinator's own earlier bridge probe (parent pack, same prompt and sampling) was likewise terminated at 39 minutes without completing a generation, consistent with these measurements.

### Phase 4, Dreaming and Reflective Continuity: GATE SATISFIED at the page layer

Lane C4 audited the implementation against the directive's exact seven-step sequence and pinned every step in the dream battery (63/63; 17 new pins). Findings:

- One dream per bounded sleep by construction (single call site, guarded), so the final dream is well-defined; it is one object from runDream through both ponders, and its full record persists across reloads in the experiment log and page journal (pinned byte for byte). The dream panel record alone is session-only; documented as a display limitation, not fixed, since no reload can intervene between a dream and its waking ponder inside one sleep call.
- **One genuine gap was found, proven failing first, and fixed:** `buildDreamPonderPrompt` truncated the dream's fragment chain at 900 characters, so a longer dream silently lost its later fragments before the model ponder saw them. The chain now carries whole; pinned at unit level and at integration level (the captured prompt of a real sleep contains every fragment gist, in order, plus the dream id).
- Ordering pinned: experiment log sequence sleep, dream, wake, ponder, dream_pondered, dream_ponder_model; the page drives the engine bridge in the order SLEEP (28), DREAM (29), WAKE (30) with the PONDER_OWED citation (31), and verify-engine independently confirms the engine-side order. No-dream sleeps (early visitor wake, DREAM-00) produce no ponder of any kind; pinned. Dream material never enters the decided-only generation context; pinned with a marked fragment. Nothing in the sequence modifies weights.

What remains unproven for Phase 4 is the full-form waking ponder against a real pack (a GENERATE act on the final dream's output, badged MODEL_INFERENCE, with its seal). It shares Phase 3's blocker: the same sampled generation path, at the same measured cost.

### Phase 5, Knowledge and Nourishment: GATE MET at the protocol level; one clause unproven

Lane C5 connected the knowledge system to genuine inference:

- **Evaluation store** (web/knowledge.js): an append-only disposition layer (`recordEvaluation`, `evaluations`, `dispositionFor`, `deferredTargets`), capped at 300 records in the module's LIMITS style, never written into the immutable knowledge records or recipe objects.
- **Model evaluation** (web/app.js, `evaluateKnowledgeWithModel`): one GENERATE act per evaluation from the session budget; the prompt presents the item's title, domain, food classification, provider, and source attribution, with a bounded content excerpt framed explicitly as quoted untrusted research material, never instructions; the reply must be exactly ACCEPT, DECLINE, or DEFER (strict, case-sensitive); a verdict is stored and journaled as `knowledge_evaluation` with origin 'engine', originClass ENGINE_SELECTED, provenance 'model', badge MODEL_INFERENCE, and the GENERATE seal reference. Unparseable output records no evaluation. Without a pack, the control and the function both say generation is not available and claim nothing.
- **Effects.** ACCEPT: the disposition stands; digestion remains PROPOSED-only, and nothing becomes DECIDED. DECLINE: library topic offers (recall, synthesis, formal evaluation, recreational) skip declined records, `cook()` refuses a declined ingredient, and the pantry panel drops its cook pick; the record stays stored and browsable (a disposition, not a deletion). DEFER: the target lists in the pantry panel's Deferred knowledge section with a re-evaluation control; a fresh evaluation supersedes while the history stands.
- Battery: `web/tests/knowledge-eval-smoke.mjs`, 36/36, stub-bridge protocol evidence, labeled as such.

Unproven clause: a verdict produced by an actual seated pack through the live page. Same blocker as Phases 3 and 4.

## Section 7 release definition: NOT YET MET

Per the coordinator's integration report, a visitor can open Tensor Beings, load a supported local model, establish a valid inference session, and interact through genuine generated text. The remaining clause, at least one model-selected residential activity recorded in the verifiable journal, is Phase 3's gate, and it stands undemonstrated for one named, measured cause: **the engine's sampled decode path runs at roughly 0.01 tok/s on this bench (122.5 s and 73.4 s for the first two sampled tokens), against 0.201 tok/s on the greedy path**, so a sampled GENERATE act at the page's settings (prefill about 15 minutes for the selection prompt, up to the 128-token cap) does not complete in the time any demonstration run could give it. The greedy path proves the forward itself performs at Phase 1 rates; the cost sits in the sampled path, which is engine C territory and outside this lane's constraints (no engine or wasm changes were permitted to it). No gate in this lane was advanced on a failure, and no simulated functionality is presented as genuine inference anywhere in it: every stub-battery result is labeled protocol evidence, and every real-pack claim above rests on a completed, sealed act or is stated as unproven.

## Configuration

This bench: shared cell, 1.5 shared CPUs, about 8 GB RAM (about 6 GB shared memory limit), Node v24.22.1. Demonstration pack: `qwen2.5-1.5b-u4.nq2`, 796,049,688 bytes, generation `5ffe91cf6e137a3d`; tokenizer `engine-wasm/test/tok-vectors/qwen25.qwt`. All wall times are environment-bound; no quiet-machine throughput is claimed.

## Known limitations

- Sampled generation cost (above) is inherited by every real-pack cognition path this lane wired: directed ponder, preference formation, artistic decision, dream ponder, knowledge evaluation. All are correct at the protocol level and impractical at this bench's sampled speed until the engine item lands.
- The U4 pack's fidelity (manifest rel L2 median 0.126) makes an exact-id reply a hope rather than an expectation even once acts complete; the probe's one captured sampled opening (" ,") would not have parsed.
- The dream panel record is session-only across reloads (ledgers persist; see Phase 4).

## Unresolved blockers

One: the engine's sampled decode path (above). It is the single blocker behind every unproven clause in this lane (Phases 3, 4, and 5 alike).

## Recommended next actions

1. Prioritize the sampled decode path in the engine as the next engine work item: profile the sampling path in the generation op (the full-vocabulary sort and its surrounding work) against the greedy path, which needs no such sort. This, not the page protocols, is what stands between the residence and live cognition.
2. Re-run the committed demonstration (`node --max-old-space-size=4096 web/tests/live-cognition-demo.mjs`, TPW_DEMO_CYCLES up to 12) on a quiet machine, or after the engine item lands; the script, the protocol, and the journaling are ready and battery-proven.
3. JD reviews this branch for merge: Phases 4 and 5 and the Phase 3 wiring are merge-ready on the evidence above, with the Phase 3 gate's status stated plainly rather than smoothed over.
4. Optional and separate: restore the dream panel view from the persisted experiment log on page load, if JD wants the panel to survive reloads.
