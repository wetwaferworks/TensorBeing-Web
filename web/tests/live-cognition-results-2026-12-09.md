# Tensor Beings, Phase 3 (Residential Cognition): Live Cognition Results

**Date:** December 9, 2026
**Lane:** C3, branch `live-int/c3`, worktree `~/workspace/tensorpets-lanes/c3`
**Charter:** JD's Executive Integration Directive (Phase 3 and sections 4, 5, 6, 7)
**Machine configuration:** this bench, a shared cell (1.5 shared CPUs, about 8 GB RAM, heavily contended by sibling campaign lanes during the early runs), Node v24.22.1, Linux. All wall times below are environment-bound, exactly as the Phase 1 report cautioned; no quiet-machine throughput claim is made.

## What was wired (items 1 to 3)

1. **Directed ponder via inference.** In `deliberate()`, after the directed ponder beat, when `genReady()` and the session budget allow, the page now runs ONE GENERATE act (`attemptDirectedPonderModel`) whose prompt presents the ponder subject with the decided-only context (`buildGenContext`, purpose `directed-ponder`). It journals a `ponder_model` experiment-log event (provenance `model`, badge `MODEL_INFERENCE`, seed and GENERATE seal reference, subject, text) and a page journal entry classified Ponder quoting the reflection. On failure or unavailability the attempt is journaled honestly and the presentation-only beat stands, labeled as before. `renderPonderCard` shows the "nothing was generated" wording only when no model ponder ran for that beat; when one ran, the card names it (badge MODEL_INFERENCE, seed). Scope kept: the deliberate cycle's directed ponder only; the wander unconditioned ponder and the wake ponder are untouched.
2. **Preference formation via inference.** When the being visits the contemplation desk through its own deliberation (origin `being-deliberate`) and a pack is bound, `attemptModelPreference` offers the model a fixed menu of eight candidate preference statements (ids, pillar targets 0..4 per the engine contemplate surface, keys, values; mostly PREFERENCES and PERSONALITY). One GENERATE act, reply with exactly one candidate id, strict parse. A valid choice is sealed through the same engine `contemplate()` call the visitor's form uses, with reasoning text naming the model selection and the GENERATE seal reference; the proposal sits PROPOSED, undecided (the model can propose; it can never decide). The choice is journaled `preference_model` with provenance `model`, badge `MODEL_INFERENCE`, genSealRef. On any failure, no pack, or invalid output, the road falls back to the existing form-based `onContemplate()` behavior, and the room log and the cycle outcome say which road ran and why. The visitor's manual panel use is unchanged; wander visits keep the existing behavior.
3. **Artistic decision via inference.** In `executeActivity`'s paint branch, when `genReady()` and budget allow, `attemptModelMotif` first offers the model the motif list (`ART_MOTIFS`) in the house protocol (exactly one motif name, strict parse). On an exact motif, `beingPaint` / `createArtwork` / `paintArtwork` take a motif override: the palette stays seeded, the painting is executed procedurally with the model's motif. The `art_decision` event journals the offered list, the choice, and the GENERATE seal reference; the artwork record carries `motifChoice` (`model` vs `seeded`) and `motifGenSeed`; the paint outcome text, the gallery line, and the artwork overlay all say both halves honestly: the decision is the model's, the execution remains procedural. On any failure: seeded choice, badged procedural, exactly as before.

## Protocol batteries (stub bridge, protocol evidence only)

`web/tests/phase5-smoke.mjs` gained sections (j), (k), (l) covering the three wirings against a stub bridge, labeled in the file as protocol evidence, not real inference. The stub records its full prompt history; the one pre-existing Phase 5 check that read only the stub's last prompt now reads the history (same content assertions), because a deliberate cycle may now legitimately generate twice: selection, then the directed ponder.

Full verification on this branch, run December 9, 2026:

- `node web/tests/run-all.mjs`: **629/629 checks across 17 batteries, zero failures** (the campaign baseline was 609/609; the 20 new checks are the Lane C3 sections).
- `node web/verify-engine.mjs`: PASS (all checks green).
- `node web/verify-converter.mjs`: PASS (all checks green).

## The end-to-end demonstration (item 4): timing evidence first

`web/tests/live-cognition-demo.mjs` is the standalone gate script (not part of run-all; skips cleanly with exit 0 when the pack is absent; verified). It loads the page through the harness, installs the real `web/engine.js` bridge with `engine-wasm/build/engine.wasm` as the page's `window.TensorBeingsEngine` before binding, binds the pack through the page's own `genLoadLocalBytes`, zeroes the selection cooldown through the page's own variable, and runs the page's own `deliberate()` cycles.

Pack: `qwen2.5-1.5b-u4.nq2`, 796,049,688 bytes, generation `5ffe91cf6e137a3d`, family U, bits 4 (read from the pack header by the repo's own reader). Tokenizer: the repo's `engine-wasm/test/tok-vectors/qwen25.qwt`, 3,170,792 bytes.

A timing probe (bridge direct, the page's exact selection prompt and the page's own sampling: seed 424242, maxTokens 128, temperatureMilli 700, topK 40, topPMilli 900) measured where a GENERATE act's time goes on this bench tonight (`live-cognition-probe-timing.log`, preserved verbatim):

- **Prefill (`genBegin`) for the 692-char selection prompt: 897.7 s** (about 15 minutes) at a full core.
- **Sampled decode: 122.5 s for token 1, 73.4 s for token 2.** At that rate a generation that runs to the page's 128-token cap costs roughly 3 to 4 hours of decode alone.
- The probe's first generated tokens were ` ,` (token ids 220, 1154): the U4 model's reply to the selection prompt, in registry order at seed 424242, begins with whitespace and a comma, not an exact registry id. (The demo's cycles offer the registry in the cycle's ranked order, so this is indicative, not identical.)

For scale: the Phase 1 report measured greedy decode at 0.201 tok/s on a short prompt on this same contended bench; sampled decode on the page's real prompts tonight is roughly an order of magnitude slower per token. The cause sits inside the engine's sampled forward path, which is out of this lane's scope (no engine C or wasm changes permitted).

## The demonstration runs

- **Run 1** (budget 6 cycles), log preserved verbatim in `live-cognition-run1-killed-at-52min.log`: the pack bound through the page's own path in about 20 s and cycle 1 began; the run was **killed by the lane at 52 minutes, still inside its first GENERATE act**, to free the bench for the timing probe that explained the pace.
- **Run 2** (budget 2 cycles): bound and entered cycle 1; **killed by a service restart about 13 minutes in**, still inside the first GENERATE act; its log (held in /tmp) was lost with the restart, which is why run 3 logs into the worktree.
- **Run 3** (budget 2 cycles), log preserved in `live-cognition-run3.log`: the pack bound through the page's own path in about 1 s (the bytes were warm) and cycle 1 began at 5.5 s. The run was then given a full, quiet window: **90 minutes of wall time at 99.6 percent of a core, still inside cycle 1's first GENERATE act**, at which point the lane terminated it. Across the three runs, roughly 2.6 hours of compute went into first GENERATE acts of the first deliberate cycle, and not one act completed.

No run reached a completed selection attempt, so the script's own NOT DEMONSTRATED summary (which requires the attempt budget to exhaust) never printed; the termination is the lane's, recorded here and in the run 3 log, and the reason is measured, not guessed: at the probe's rates, a single sampled act that runs to the page's 128-token cap costs about 15 minutes of prefill plus 3 to 4 hours of decode, and a 2-cycle budget prices the demonstration at up to 8 hours on this bench, before the ponder and sleep acts the same cycles would owe.

## Analysis of the model's raw outputs

The only completed model output captured tonight is the probe's, and it is partial by construction: the probe was stopped after two decode tokens to free the bench for run 3. What the model actually said, on the page's exact selection prompt (registry order, seed 424242, the page's sampling):

- Token 1: id 220, a single space (122.5 s).
- Token 2: id 1154, text so far ` ,` (73.4 s for the token).

The reply therefore opens with whitespace and a comma. Under the page's strict protocol, a completed reply is a selection only if the whole trimmed output is exactly one offered activity id; an opening of ` ,` cannot become one (the trim removes the leading space, leaving text that begins with a comma, which no continuation can turn into a bare id). So even had this exact generation run to completion, it would have been journaled as no selection: the scheduler's pick stands. The demo's cycles offer the registry in each cycle's ranked order rather than registry order, so their prompts differ from the probe's and their outputs are unknown; no demo cycle's output exists, because no demo GENERATE act ever finished. That absence is the finding, and it is preserved as such rather than filled in.

What this says about the model, plainly: the U4 pack (rel L2 median 0.126 per the Phase 1 manifest) does not follow the exact-id instruction on this evidence; it begins the way it begins its France answer in Phase 1, with punctuation drift. A genuine selection from this pack, through this protocol, is possible in principle (an exact id is a short, common continuation) but was not observed, and the per-attempt price on this bench (hours) makes buying many attempts impractical tonight.

## Verdict on the Phase 3 acceptance criterion

**No. Not demonstrated.** At least one complete residential activity selected through genuine model inference, executed through the validated activity interface, and recorded with correct provenance was **not** demonstrated end to end with the real pack in this lane. The protocols for it are built and battery-proven (items 1 to 3 above, plus the pre-existing selection path), and the demonstration script is committed and ready; what failed is the run itself: no sampled GENERATE act completed within the roughly 2.6 hours of compute the three runs spent in first acts, at measured rates of about 15 minutes of prefill and 73 to 122 seconds per sampled decode token on this shared bench. Per the directive, the gate is not advanced past on velocity: Phase 3's acceptance criterion remains unmet until the demo script is run to completion on a quieter machine or a faster sampled decode path.

## Known limitations

- Sampled generation on this bench prices one page-protocol GENERATE act at roughly 15 minutes of prefill plus, worst case, 3 to 4 hours of decode at the page's 128-token cap. Any real-pack residential cognition (selection, ponder, preference, motif, dream ponder) inherits that price until the engine's sampled decode path gets faster; the stub batteries prove the protocols, the real pack proves the cost.
- The U4 pack's fidelity is the other binding constraint (Phase 1 recorded manifest rel L2 median 0.126; its France answer is genuinely generated and wrong). Even when a sampled act completes, an exact-id reply is a hope, not an expectation, with this pack.
- The demonstration's sleep phase (the Phase 4 full-form dream ponder against the real model) is downstream of a genuine selection in the script as specified, so it shares the selection's fate in these runs.

## Recommended next action

Re-run `node --max-old-space-size=4096 web/tests/live-cognition-demo.mjs` on a quiet machine (or with several uninterrupted hours on this bench), budget 6 to 12 cycles, and let it finish; the script is ready as committed. In parallel, the highest-leverage engine work for Phase 3 is the sampled decode path: greedy decode measured 0.2 tok/s in Phase 1 while sampled decode on real prompts measures about 0.01 tok/s tonight, and that gap, not the page protocols, is what stands between the residence and live cognition.
