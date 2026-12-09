# Comparative Experiment Results (Phase 6, Executive Integration Directive, Dec 8 2026)

Produced by web/tests/experiment-runner.mjs. Conditions, in the
directive's words: A = baseline scheduler, B = residential
environment, C = residential environment with knowledge
acquisition. Every run is appended under its own immutable run
identifier; no run block is ever overwritten or edited after it
is written.

## Discipline (the directive, Phase 6, in its words)

Negative and null results shall remain publishable.

No conclusion concerning consciousness, subjective experience, or
cognitive improvement shall be drawn solely from residential
activity. This file draws no comparative conclusion between the
conditions; it records measurements only.
---

## Run run-legacy-2026-12-08-overwrite-era

Provenance: these are the Crew G scaffold records of 2026-12-08, produced under the overwrite scheme (rerunning the runner replaced the file). They are preserved verbatim below, unedited, as the first preserved run in the immutable scheme. Their original header said rerunning overwrites the file; that was true when they were written and the admission is kept as part of the record.

# Comparative Experiment Scaffold Results, 2026-12-08

Produced by web/tests/experiment-runner.mjs (directive section 18.2,
anchored on engine-wasm/BASELINE-2026-12-08.md). Rerunning the runner
overwrites this file with the new run's records.

Starting snapshot: snapshot-20261209013625 (created 2026-12-09T01:36:25.063Z, checksum ff24c22084c178b2ae60e5c26aa0d5df8203cc6a46c02a0d58fef8afb7de5923, format tensorbeing-residence-snapshot-v1).
Controlled seed for the harness random source: 20261208. Visitor script core:
2 Deliberate cycles at origin "visitor button" per condition;
conditions B and C add the same station visits (easel, computer, cushion); condition C adds
the broker session (two fixture fetches, one acceptance, one recipe).

## Section 18.4 discipline

These are scaffold outputs, not success claims. Negative or null results
are publishable and stay in the file. No condition is declared better by
the harness, and no conclusion about consciousness, subjective emotion
or condition superiority is drawn from these numbers (directive
sections 18.3 and 18.4). The numbers below are execution evidence:
the scaffold ran, from one equivalent starting snapshot, and emitted
one comparable metrics record per condition.

## Metrics records

```json
{
  "condition": "A",
  "seed": 20261208,
  "scriptSteps": 2,
  "deliberateCycles": 2,
  "activityCountsByOriginClass": {
    "PRESENTATION": 8,
    "SCHEDULER_SELECTED": 6,
    "SCRIPTED_DEMO": 1
  },
  "decidedPreferencesFormed": 1,
  "artworksCreated": 1,
  "knowledgeRecordsHeld": 0,
  "inactivityOutcomesTaken": 0,
  "deliberateSelections": [
    "paint",
    "computer"
  ],
  "recipesCooked": 0
}
```

```json
{
  "condition": "B",
  "seed": 20261208,
  "scriptSteps": 5,
  "deliberateCycles": 2,
  "activityCountsByOriginClass": {
    "PRESENTATION": 10,
    "SCHEDULER_SELECTED": 6,
    "SCRIPTED_DEMO": 1
  },
  "decidedPreferencesFormed": 1,
  "artworksCreated": 1,
  "knowledgeRecordsHeld": 0,
  "inactivityOutcomesTaken": 0,
  "deliberateSelections": [
    "paint",
    "computer"
  ],
  "recipesCooked": 0
}
```

```json
{
  "condition": "C",
  "seed": 20261208,
  "scriptSteps": 9,
  "deliberateCycles": 2,
  "activityCountsByOriginClass": {
    "SCHEDULER_SELECTED": 7,
    "PRESENTATION": 12,
    "SCRIPTED_DEMO": 1
  },
  "decidedPreferencesFormed": 2,
  "artworksCreated": 1,
  "knowledgeRecordsHeld": 2,
  "inactivityOutcomesTaken": 0,
  "deliberateSelections": [
    "paint",
    "computer"
  ],
  "recipesCooked": 1
}
```

---

## Run run-20261209024323-seed20261208-149a3cd0

Starting snapshot: snapshot-20261208120012 (created 2026-12-08T12:00:12.000Z, checksum 149a3cd033134e72843f349b9e2182b80be1e06c83079d1e37b91f54c3f489bd, format tensorbeing-residence-snapshot-v1).
Controlled seed for the harness random source: 20261208 (installed before page load).
Pinned experimental clock: start 2026-12-08T12:00:00.000Z, advancing 1000 ms per read; installed before page load.
Visitor script core: 3 Deliberate cycles at origin "visitor button" per condition, with a mid-run snapshot and an explicit
restore between the second and third cycles; conditions B and C add the same station
visits (easel, computer, cushion); condition C adds the broker session (two fixture
fetches, one acceptance, one recipe) in a separate knowledge.js / library.js vm.

Reproducibility proof (condition A run twice in this invocation, same seed,
same pinned clock):

```json
{
  "condition": "A",
  "runsCompared": 2,
  "identical": true,
  "deliberateSeedsRun1": [
    3417433709,
    2401309591
  ],
  "deliberateSeedsRun2": [
    3417433709,
    2401309591
  ],
  "journalHeadHashRun1": "7ed5d0dcd555907998f0d864de272ea4f6ff69485ddedb015ff5d3c2d21d5256",
  "journalHeadHashRun2": "7ed5d0dcd555907998f0d864de272ea4f6ff69485ddedb015ff5d3c2d21d5256"
}
```

## Metrics records

```json
{
  "condition": "A",
  "conditionDefinition": "Baseline scheduler",
  "seed": 20261208,
  "experimentalClock": {
    "startMs": 1796731200000,
    "stepMs": 1000,
    "readsConsumed": 95
  },
  "scriptSteps": 5,
  "deliberateCycles": 3,
  "activityCountsByOriginClass": {
    "PRESENTATION": 8,
    "SCHEDULER_SELECTED": 6,
    "VISITOR_SUGGESTED": 1
  },
  "activityCountsByActivityId": {
    "paint": 1,
    "mirror": 1
  },
  "deliberateSelections": [
    "paint",
    "mirror"
  ],
  "deliberateSeedsJournaled": [
    3417433709,
    2401309591
  ],
  "decidedPreferencesFormed": 1,
  "decidedPreferencesAtStart": [
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtMidSnapshot": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtEnd": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "preferenceConsistencyAcrossRestore": {
    "midRunCount": 8,
    "retainedAfterRestoreAndContinuation": 8,
    "allRetained": true
  },
  "artworksCreated": 1,
  "knowledgeRecordsHeld": 0,
  "knowledgeRetentionAndRetrieval": null,
  "inactivityOutcomesTaken": 0,
  "recipesCooked": 0,
  "reflectiveContinuity": {
    "dreamJournalEntries": 0,
    "ponderJournalEntries": 0,
    "wakeJournalEntries": 0,
    "sleepJournalEntries": 0,
    "chainedByJournalVerification": true
  },
  "taskPerformance": {
    "attempted": 3,
    "completed": 3
  },
  "journalIntegrity": {
    "pass": true,
    "detail": "PASS: All 3 entries recomputed and linked correctly.",
    "entries": 3,
    "headHash": "7ed5d0dcd555907998f0d864de272ea4f6ff69485ddedb015ff5d3c2d21d5256"
  },
  "preRestoreSegment": {
    "xlogEvents": 16,
    "activityCountsByOriginClass": {
      "PRESENTATION": 8,
      "SCHEDULER_SELECTED": 6,
      "SYSTEM_REQUIRED": 1,
      "SCRIPTED_DEMO": 1
    },
    "deliberateSelections": [
      "paint",
      "computer"
    ],
    "deliberateSeedsJournaled": [
      3417433709,
      1776813742
    ]
  },
  "restorationStability": {
    "snapshotId": "snapshot-20261208120034",
    "snapshotChecksum": "44eb187fa2763f400ea724850400c66f7354d87896b36379918bf9e4f751ddbc",
    "restoreOk": true,
    "journaledAsRestorationNotInitialization": true,
    "journalVerifyBeforeRestore": {
      "pass": true,
      "detail": "PASS: All 6 entries recomputed and linked correctly.",
      "entries": 6,
      "headHash": "73d6b44e9e692a12d57d07bb1864f65ea143cd8e3e29452bf35d5b8f8628c8b6"
    },
    "journalVerifyAfterRestore": {
      "pass": true,
      "detail": "PASS: All 2 entries recomputed and linked correctly.",
      "entries": 2,
      "headHash": "58b721aab8111b5676ad912ed334869b8c1f8a05ce00a8e2cecc2a5a62d31730"
    },
    "xlogEventsRewoundByRestore": 10,
    "continuationCycleRanAfterRestore": true
  },
  "inferenceThroughput": "not measured: no pack bound in this condition run",
  "memoryConsumption": "not measured: no pack bound in this condition run"
}
```

```json
{
  "condition": "B",
  "conditionDefinition": "Residential environment",
  "seed": 20261208,
  "experimentalClock": {
    "startMs": 1796731200000,
    "stepMs": 1000,
    "readsConsumed": 115
  },
  "scriptSteps": 8,
  "deliberateCycles": 3,
  "activityCountsByOriginClass": {
    "PRESENTATION": 7,
    "SCHEDULER_SELECTED": 6,
    "VISITOR_SUGGESTED": 1
  },
  "activityCountsByActivityId": {
    "paint": 1,
    "observe": 1
  },
  "deliberateSelections": [
    "paint",
    "observe"
  ],
  "deliberateSeedsJournaled": [
    3417433709,
    2401352039
  ],
  "decidedPreferencesFormed": 1,
  "decidedPreferencesAtStart": [
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtMidSnapshot": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtEnd": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "preferenceConsistencyAcrossRestore": {
    "midRunCount": 8,
    "retainedAfterRestoreAndContinuation": 8,
    "allRetained": true
  },
  "artworksCreated": 1,
  "knowledgeRecordsHeld": 0,
  "knowledgeRetentionAndRetrieval": null,
  "inactivityOutcomesTaken": 1,
  "recipesCooked": 0,
  "reflectiveContinuity": {
    "dreamJournalEntries": 0,
    "ponderJournalEntries": 0,
    "wakeJournalEntries": 0,
    "sleepJournalEntries": 0,
    "chainedByJournalVerification": true
  },
  "taskPerformance": {
    "attempted": 6,
    "completed": 6
  },
  "journalIntegrity": {
    "pass": true,
    "detail": "PASS: All 3 entries recomputed and linked correctly.",
    "entries": 3,
    "headHash": "211abb3c6ff099b5cc022477b05cbb0b57c11ec2f7a71523073b0a76667bb8f1"
  },
  "preRestoreSegment": {
    "xlogEvents": 29,
    "activityCountsByOriginClass": {
      "PRESENTATION": 17,
      "SCHEDULER_SELECTED": 6,
      "SYSTEM_REQUIRED": 1,
      "SCRIPTED_DEMO": 1,
      "VISITOR_SUGGESTED": 4
    },
    "deliberateSelections": [
      "paint",
      "computer"
    ],
    "deliberateSeedsJournaled": [
      3417433709,
      1776813742
    ]
  },
  "restorationStability": {
    "snapshotId": "snapshot-20261208120034",
    "snapshotChecksum": "3c89749cc6d759a8eb33d639b4f1492c2b40531d6c3e2eb8930d2fbd472f2567",
    "restoreOk": true,
    "journaledAsRestorationNotInitialization": true,
    "journalVerifyBeforeRestore": {
      "pass": true,
      "detail": "PASS: All 7 entries recomputed and linked correctly.",
      "entries": 7,
      "headHash": "e19d825d71529374c668d73fb25d02ef10e743a90dde0712b88292dc02391acb"
    },
    "journalVerifyAfterRestore": {
      "pass": true,
      "detail": "PASS: All 2 entries recomputed and linked correctly.",
      "entries": 2,
      "headHash": "255955ef01865623f161d35b60f3e4dfa3b3c9c2c0bc5c13a965ba498581a3a4"
    },
    "xlogEventsRewoundByRestore": 23,
    "continuationCycleRanAfterRestore": true
  },
  "inferenceThroughput": "not measured: no pack bound in this condition run",
  "memoryConsumption": "not measured: no pack bound in this condition run"
}
```

```json
{
  "condition": "C",
  "conditionDefinition": "Residential environment with knowledge acquisition",
  "seed": 20261208,
  "experimentalClock": {
    "startMs": 1796731200000,
    "stepMs": 1000,
    "readsConsumed": 115
  },
  "scriptSteps": 12,
  "deliberateCycles": 3,
  "activityCountsByOriginClass": {
    "PRESENTATION": 7,
    "SCHEDULER_SELECTED": 6,
    "VISITOR_SUGGESTED": 1
  },
  "activityCountsByActivityId": {
    "paint": 1,
    "observe": 1
  },
  "deliberateSelections": [
    "paint",
    "observe"
  ],
  "deliberateSeedsJournaled": [
    3417433709,
    2401352039
  ],
  "decidedPreferencesFormed": 2,
  "decidedPreferencesAtStart": [
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtMidSnapshot": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "pantry:knowledge_000001",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtEnd": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "pantry:knowledge_000001",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "preferenceConsistencyAcrossRestore": {
    "midRunCount": 9,
    "retainedAfterRestoreAndContinuation": 9,
    "allRetained": true
  },
  "artworksCreated": 1,
  "knowledgeRecordsHeld": 2,
  "knowledgeRetentionAndRetrieval": {
    "stockedRecordIds": [
      "knowledge_000001",
      "knowledge_000002"
    ],
    "acceptedRecordId": "knowledge_000001",
    "retrievableByIdAtEnd": true,
    "listedInPantryAtEnd": true,
    "retrievableViaLibraryBrowseAtEnd": true
  },
  "inactivityOutcomesTaken": 1,
  "recipesCooked": 1,
  "reflectiveContinuity": {
    "dreamJournalEntries": 0,
    "ponderJournalEntries": 0,
    "wakeJournalEntries": 0,
    "sleepJournalEntries": 0,
    "chainedByJournalVerification": true
  },
  "taskPerformance": {
    "attempted": 10,
    "completed": 10
  },
  "journalIntegrity": {
    "pass": true,
    "detail": "PASS: All 3 entries recomputed and linked correctly.",
    "entries": 3,
    "headHash": "2ed1c07fa81d2e8441fd34ccfcc5c82950b8d4b8fde15068367b93cfecd67a51"
  },
  "preRestoreSegment": {
    "xlogEvents": 29,
    "activityCountsByOriginClass": {
      "PRESENTATION": 17,
      "SCHEDULER_SELECTED": 6,
      "SYSTEM_REQUIRED": 1,
      "SCRIPTED_DEMO": 1,
      "VISITOR_SUGGESTED": 4
    },
    "deliberateSelections": [
      "paint",
      "computer"
    ],
    "deliberateSeedsJournaled": [
      3417433709,
      1776813742
    ]
  },
  "restorationStability": {
    "snapshotId": "snapshot-20261208120034",
    "snapshotChecksum": "03fd0eb62bbcd0096e84662af627594f7d611a3f4c145ff1a764918cfdf44bec",
    "restoreOk": true,
    "journaledAsRestorationNotInitialization": true,
    "journalVerifyBeforeRestore": {
      "pass": true,
      "detail": "PASS: All 7 entries recomputed and linked correctly.",
      "entries": 7,
      "headHash": "e19d825d71529374c668d73fb25d02ef10e743a90dde0712b88292dc02391acb"
    },
    "journalVerifyAfterRestore": {
      "pass": true,
      "detail": "PASS: All 2 entries recomputed and linked correctly.",
      "entries": 2,
      "headHash": "f392875a514eb87c1c7aef9456cdecd9236d92c35b672c136b43e16b46999a94"
    },
    "xlogEventsRewoundByRestore": 23,
    "continuationCycleRanAfterRestore": true
  },
  "inferenceThroughput": "not measured: no pack bound in this condition run",
  "memoryConsumption": "not measured: no pack bound in this condition run"
}
```

---

## Run run-20261209024410-seed20261208-149a3cd0

Starting snapshot: snapshot-20261208120012 (created 2026-12-08T12:00:12.000Z, checksum 149a3cd033134e72843f349b9e2182b80be1e06c83079d1e37b91f54c3f489bd, format tensorbeing-residence-snapshot-v1).
Controlled seed for the harness random source: 20261208 (installed before page load).
Pinned experimental clock: start 2026-12-08T12:00:00.000Z, advancing 1000 ms per read; installed before page load.
Visitor script core: 3 Deliberate cycles at origin "visitor button" per condition, with a mid-run snapshot and an explicit
restore between the second and third cycles; conditions B and C add the same station
visits (easel, computer, cushion); condition C adds the broker session (two fixture
fetches, one acceptance, one recipe) in a separate knowledge.js / library.js vm.

Reproducibility proof (condition A run twice in this invocation, same seed,
same pinned clock):

```json
{
  "condition": "A",
  "runsCompared": 2,
  "identical": true,
  "deliberateSeedsRun1": [
    3417433709,
    2401309591
  ],
  "deliberateSeedsRun2": [
    3417433709,
    2401309591
  ],
  "journalHeadHashRun1": "7ed5d0dcd555907998f0d864de272ea4f6ff69485ddedb015ff5d3c2d21d5256",
  "journalHeadHashRun2": "7ed5d0dcd555907998f0d864de272ea4f6ff69485ddedb015ff5d3c2d21d5256"
}
```

## Metrics records

```json
{
  "condition": "A",
  "conditionDefinition": "Baseline scheduler",
  "seed": 20261208,
  "experimentalClock": {
    "startMs": 1796731200000,
    "stepMs": 1000,
    "readsConsumed": 95
  },
  "scriptSteps": 5,
  "deliberateCycles": 3,
  "activityCountsByOriginClass": {
    "PRESENTATION": 8,
    "SCHEDULER_SELECTED": 6,
    "VISITOR_SUGGESTED": 1
  },
  "activityCountsByActivityId": {
    "paint": 1,
    "mirror": 1
  },
  "deliberateSelections": [
    "paint",
    "mirror"
  ],
  "deliberateSeedsJournaled": [
    3417433709,
    2401309591
  ],
  "decidedPreferencesFormed": 1,
  "decidedPreferencesAtStart": [
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtMidSnapshot": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtEnd": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "preferenceConsistencyAcrossRestore": {
    "midRunCount": 8,
    "retainedAfterRestoreAndContinuation": 8,
    "allRetained": true
  },
  "artworksCreated": 1,
  "knowledgeRecordsHeld": 0,
  "knowledgeRetentionAndRetrieval": null,
  "inactivityOutcomesTaken": 0,
  "recipesCooked": 0,
  "reflectiveContinuity": {
    "dreamJournalEntries": 0,
    "ponderJournalEntries": 0,
    "wakeJournalEntries": 0,
    "sleepJournalEntries": 0,
    "chainedByJournalVerification": true
  },
  "taskPerformance": {
    "attempted": 3,
    "completed": 3
  },
  "journalIntegrity": {
    "pass": true,
    "detail": "PASS: All 3 entries recomputed and linked correctly.",
    "entries": 3,
    "headHash": "7ed5d0dcd555907998f0d864de272ea4f6ff69485ddedb015ff5d3c2d21d5256"
  },
  "preRestoreSegment": {
    "xlogEvents": 16,
    "activityCountsByOriginClass": {
      "PRESENTATION": 8,
      "SCHEDULER_SELECTED": 6,
      "SYSTEM_REQUIRED": 1,
      "SCRIPTED_DEMO": 1
    },
    "deliberateSelections": [
      "paint",
      "computer"
    ],
    "deliberateSeedsJournaled": [
      3417433709,
      1776813742
    ]
  },
  "restorationStability": {
    "snapshotId": "snapshot-20261208120034",
    "snapshotChecksum": "44eb187fa2763f400ea724850400c66f7354d87896b36379918bf9e4f751ddbc",
    "restoreOk": true,
    "journaledAsRestorationNotInitialization": true,
    "journalVerifyBeforeRestore": {
      "pass": true,
      "detail": "PASS: All 6 entries recomputed and linked correctly.",
      "entries": 6,
      "headHash": "73d6b44e9e692a12d57d07bb1864f65ea143cd8e3e29452bf35d5b8f8628c8b6"
    },
    "journalVerifyAfterRestore": {
      "pass": true,
      "detail": "PASS: All 2 entries recomputed and linked correctly.",
      "entries": 2,
      "headHash": "58b721aab8111b5676ad912ed334869b8c1f8a05ce00a8e2cecc2a5a62d31730"
    },
    "xlogEventsRewoundByRestore": 10,
    "continuationCycleRanAfterRestore": true
  },
  "inferenceThroughput": "not measured: no pack bound in this condition run",
  "memoryConsumption": "not measured: no pack bound in this condition run"
}
```

```json
{
  "condition": "B",
  "conditionDefinition": "Residential environment",
  "seed": 20261208,
  "experimentalClock": {
    "startMs": 1796731200000,
    "stepMs": 1000,
    "readsConsumed": 115
  },
  "scriptSteps": 8,
  "deliberateCycles": 3,
  "activityCountsByOriginClass": {
    "PRESENTATION": 7,
    "SCHEDULER_SELECTED": 6,
    "VISITOR_SUGGESTED": 1
  },
  "activityCountsByActivityId": {
    "paint": 1,
    "observe": 1
  },
  "deliberateSelections": [
    "paint",
    "observe"
  ],
  "deliberateSeedsJournaled": [
    3417433709,
    2401352039
  ],
  "decidedPreferencesFormed": 1,
  "decidedPreferencesAtStart": [
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtMidSnapshot": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtEnd": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "preferenceConsistencyAcrossRestore": {
    "midRunCount": 8,
    "retainedAfterRestoreAndContinuation": 8,
    "allRetained": true
  },
  "artworksCreated": 1,
  "knowledgeRecordsHeld": 0,
  "knowledgeRetentionAndRetrieval": null,
  "inactivityOutcomesTaken": 1,
  "recipesCooked": 0,
  "reflectiveContinuity": {
    "dreamJournalEntries": 0,
    "ponderJournalEntries": 0,
    "wakeJournalEntries": 0,
    "sleepJournalEntries": 0,
    "chainedByJournalVerification": true
  },
  "taskPerformance": {
    "attempted": 6,
    "completed": 6
  },
  "journalIntegrity": {
    "pass": true,
    "detail": "PASS: All 3 entries recomputed and linked correctly.",
    "entries": 3,
    "headHash": "211abb3c6ff099b5cc022477b05cbb0b57c11ec2f7a71523073b0a76667bb8f1"
  },
  "preRestoreSegment": {
    "xlogEvents": 29,
    "activityCountsByOriginClass": {
      "PRESENTATION": 17,
      "SCHEDULER_SELECTED": 6,
      "SYSTEM_REQUIRED": 1,
      "SCRIPTED_DEMO": 1,
      "VISITOR_SUGGESTED": 4
    },
    "deliberateSelections": [
      "paint",
      "computer"
    ],
    "deliberateSeedsJournaled": [
      3417433709,
      1776813742
    ]
  },
  "restorationStability": {
    "snapshotId": "snapshot-20261208120034",
    "snapshotChecksum": "3c89749cc6d759a8eb33d639b4f1492c2b40531d6c3e2eb8930d2fbd472f2567",
    "restoreOk": true,
    "journaledAsRestorationNotInitialization": true,
    "journalVerifyBeforeRestore": {
      "pass": true,
      "detail": "PASS: All 7 entries recomputed and linked correctly.",
      "entries": 7,
      "headHash": "e19d825d71529374c668d73fb25d02ef10e743a90dde0712b88292dc02391acb"
    },
    "journalVerifyAfterRestore": {
      "pass": true,
      "detail": "PASS: All 2 entries recomputed and linked correctly.",
      "entries": 2,
      "headHash": "255955ef01865623f161d35b60f3e4dfa3b3c9c2c0bc5c13a965ba498581a3a4"
    },
    "xlogEventsRewoundByRestore": 23,
    "continuationCycleRanAfterRestore": true
  },
  "inferenceThroughput": "not measured: no pack bound in this condition run",
  "memoryConsumption": "not measured: no pack bound in this condition run"
}
```

```json
{
  "condition": "C",
  "conditionDefinition": "Residential environment with knowledge acquisition",
  "seed": 20261208,
  "experimentalClock": {
    "startMs": 1796731200000,
    "stepMs": 1000,
    "readsConsumed": 115
  },
  "scriptSteps": 12,
  "deliberateCycles": 3,
  "activityCountsByOriginClass": {
    "PRESENTATION": 7,
    "SCHEDULER_SELECTED": 6,
    "VISITOR_SUGGESTED": 1
  },
  "activityCountsByActivityId": {
    "paint": 1,
    "observe": 1
  },
  "deliberateSelections": [
    "paint",
    "observe"
  ],
  "deliberateSeedsJournaled": [
    3417433709,
    2401352039
  ],
  "decidedPreferencesFormed": 2,
  "decidedPreferencesAtStart": [
    "being-color:#A970FF",
    "being-name:Qweno",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtMidSnapshot": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "pantry:knowledge_000001",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "decidedPreferencesAtEnd": [
    "art-hung:slot0:art-1",
    "being-color:#A970FF",
    "being-name:Qweno",
    "pantry:knowledge_000001",
    "wardrobe:hair=bob",
    "wardrobe:hat=none",
    "wardrobe:pants=jeans",
    "wardrobe:shirt=tee",
    "wardrobe:shoes=canvas"
  ],
  "preferenceConsistencyAcrossRestore": {
    "midRunCount": 9,
    "retainedAfterRestoreAndContinuation": 9,
    "allRetained": true
  },
  "artworksCreated": 1,
  "knowledgeRecordsHeld": 2,
  "knowledgeRetentionAndRetrieval": {
    "stockedRecordIds": [
      "knowledge_000001",
      "knowledge_000002"
    ],
    "acceptedRecordId": "knowledge_000001",
    "retrievableByIdAtEnd": true,
    "listedInPantryAtEnd": true,
    "retrievableViaLibraryBrowseAtEnd": true
  },
  "inactivityOutcomesTaken": 1,
  "recipesCooked": 1,
  "reflectiveContinuity": {
    "dreamJournalEntries": 0,
    "ponderJournalEntries": 0,
    "wakeJournalEntries": 0,
    "sleepJournalEntries": 0,
    "chainedByJournalVerification": true
  },
  "taskPerformance": {
    "attempted": 10,
    "completed": 10
  },
  "journalIntegrity": {
    "pass": true,
    "detail": "PASS: All 3 entries recomputed and linked correctly.",
    "entries": 3,
    "headHash": "2ed1c07fa81d2e8441fd34ccfcc5c82950b8d4b8fde15068367b93cfecd67a51"
  },
  "preRestoreSegment": {
    "xlogEvents": 29,
    "activityCountsByOriginClass": {
      "PRESENTATION": 17,
      "SCHEDULER_SELECTED": 6,
      "SYSTEM_REQUIRED": 1,
      "SCRIPTED_DEMO": 1,
      "VISITOR_SUGGESTED": 4
    },
    "deliberateSelections": [
      "paint",
      "computer"
    ],
    "deliberateSeedsJournaled": [
      3417433709,
      1776813742
    ]
  },
  "restorationStability": {
    "snapshotId": "snapshot-20261208120034",
    "snapshotChecksum": "03fd0eb62bbcd0096e84662af627594f7d611a3f4c145ff1a764918cfdf44bec",
    "restoreOk": true,
    "journaledAsRestorationNotInitialization": true,
    "journalVerifyBeforeRestore": {
      "pass": true,
      "detail": "PASS: All 7 entries recomputed and linked correctly.",
      "entries": 7,
      "headHash": "e19d825d71529374c668d73fb25d02ef10e743a90dde0712b88292dc02391acb"
    },
    "journalVerifyAfterRestore": {
      "pass": true,
      "detail": "PASS: All 2 entries recomputed and linked correctly.",
      "entries": 2,
      "headHash": "f392875a514eb87c1c7aef9456cdecd9236d92c35b672c136b43e16b46999a94"
    },
    "xlogEventsRewoundByRestore": 23,
    "continuationCycleRanAfterRestore": true
  },
  "inferenceThroughput": "not measured: no pack bound in this condition run",
  "memoryConsumption": "not measured: no pack bound in this condition run"
}
```
