# Continuity, Caps and Evaluation (Phase 6, Crew G, 2026-12-08)

Directive sections 13, 14, 17, 18 and 20 (Phase 6), plus the fixes
for VERIFICATION-2026-12-08.md findings F-3, F-4 and F-5. Everything
below is implemented and battery-proven in `web/tests/phase6-smoke.mjs`
(35 checks), with the Crew F pins for F-3, F-4 and F-5 in
`web/tests/verify-smoke.mjs` updated to assert the fixed behavior.

## Snapshots and restore (section 13)

Implemented in web/app.js (the "Versioned snapshots and restore"
section) with its visitor surface in the Continuity panel of
web/index.html.

Format: one JSON object, `tensorbeing-residence-snapshot-v1`,
version 1: `{ format, version, id, name, createdAt,
pageSchemaVersion, stores, checksum }`. `stores` maps each persisted
key (page state, page journal, the Knowledge Broker's nine stores,
the Library's four stores, the Art Studio store; the list is
SNAPSHOT_STORE_KEYS in app.js) to `{encoding:'json', value}`,
`{encoding:'raw', value}` for a store that is not JSON, or
`{encoding:'absent'}`. `checksum` is the SHA-256 hex over a canonical
stable stringify of everything except the checksum field, so it
survives a download and re-upload round trip.

Two carriers, both explicit visitor actions:

- Export: the panel downloads the newest slot snapshot (or a fresh
  one) as a file; importing a file restores it.
- In-browser slots under `tensorbeing-snapshots-v1`, listed in the
  panel with name, id, creation time and checksum prefix, each with
  its own Restore and Delete buttons. At most SNAPSHOT_SLOT_MAX (8)
  slots; a full list REFUSES a new snapshot rather than evicting an
  earlier one, because a snapshot is decided, visitor-made material.

Restore semantics:

- Restore happens only through those explicit actions. Nothing
  restores implicitly.
- The checksum is verified before a single store is touched. A
  mismatch is refused with a plain message and restores nothing.
- Before replacing anything, the pre-restore state is snapshotted
  into a free slot ("before-restore ...") when one is available; if
  none is, the restore still proceeds (the visitor ordered it) and
  the journal entry says no safety snapshot could be taken.
- Restored stores reload through the ordinary load path
  (loadPersisted), so a snapshot whose page state is schema v1
  migrates through migrateStateV1toV2 like any older save.
- The restoration is journaled AS a restoration in both ledgers: an
  xlog `session` event with action `snapshot-restored` (origin
  `visitor` classes VISITOR_SUGGESTED; `system` would class
  SYSTEM_REQUIRED through the existing type and origin tables, no
  new event code was allocated) naming the snapshot id and its
  creation time, and a page-journal `session` entry beginning
  "Restoration: ...". A fresh initialization writes a genesis
  entry; the two are never indistinguishable.

## F-4 fix: quarantine and salvage (load path)

- An unparseable or non-object page save is quarantined BYTE FOR
  BYTE under `tensorpets-web-state-quarantine-v1` (the next free
  numbered slot if occupied, so a quarantine is never overwritten
  either). The clean session starts only after the quarantine write
  succeeds. If storage refuses the quarantine, the damaged bytes
  are left in place and saves are suppressed for the session
  (protectCorruptSave): the session runs in memory rather than
  destroying the save.
- A partial save is salvaged field by field (salvageState): every
  field that validates is kept (beingName at minimum), invalid
  fields fall back individually, unknown fields are preserved as
  stored. Emotions salvage per key.
- Both paths set `loadRecovery`, render a plain visitor notice into
  #saveRecoveryNotice, and journal a `session` "Recovery at load"
  entry. A recovery is never presented as a fresh start.
- The phase6 battery proves the corrupt payload survives a full
  load and the genesis save byte for byte under its quarantine key.

## F-3 fix: migration archive

migrateStateV1toV2 no longer truncates a gallery longer than 14
slots. Overflow hangings move, with hang times and original slot
indices, into `artOverflowArchive` on the migrated state, and the
load notice names the archived count.

## F-5 fix: caps, budgets, concurrency (section 14)

In web/knowledge.js LIMITS, with the reasoning in the comment there:

- maxKnowledgeRecords 150 (a record holds at most 20,000 stored
  characters, so the store is bounded near 3 MB of text).
- maxFridgeEntries 40 (a cache working set).
- maxPantryEntries 60 (a refusal line only).
- maxCacheEntries 150 for the broker cache map.
- maxConcurrentRequests 1.

Eviction policy: cache-class material only (records cited by no
pantry entry and no recipe; fridge entries, which are unaccepted by
definition) evicts oldest first, journaled in aggregate through the
xlog `knowledge_eviction` events and a page-journal entry per
eviction run. Decided material (accepted ingredients, recipe
ingredients, Open Library book discoveries, which reading
intentions may cite) is never evicted: when decided material alone
fills the record store, new cache entries are refused with a plain
error; at the pantry cap, stocking refuses and acceptIngredient
returns false. Reading intentions (library.js) are decided records
and have no eviction path at all.

Page-level budgets in web/app.js: SESSION_GENERATE_BUDGET is 30
GENERATE acts per page session (chat replies, model activity
selections and dream ponders each cost one). Exhaustion is a PAUSED
state and the page says so in those words (#genBudgetStatus, plus
journaled fallbacks badged scripted); nothing presents paused
generation as active cognition (section 17). Crew E's context
budget (GEN_CONTEXT_MAX_CHARS) is unchanged. Concurrency is stated
and enforced: one broker request in flight (knowledge.js refuses a
concurrent call plainly), and generation is dispatched serially
through the chat and selection paths.

## Offline operation (sections 13, 20 Phase 6)

A network-layer broker failure journals the outage ONCE (xlog
`knowledge_broker` action `offline` plus one page-journal entry);
later failures in the same outage still error back to their caller
at once but do not re-journal. The first success journals the
recovery and re-arms the notice. Broker calls fail fast (and the
pre-existing 8 s timeout bounds even a silently dropping network),
cached records stay browsable through library.js browseLibrary (a
pure storage read), and procgen exercises need no network. The
phase6 battery proves all of this with a fetch that always rejects.

## Comparative experiment scaffold (section 18.2)

`web/tests/experiment-runner.mjs` runs conditions A (baseline
configuration: same state, scheduler cycles only, no residence room
visits), B (full residence: the same cycles plus station visits
across rooms) and C (residence plus broker knowledge against a
fixed mocked fetch) from ONE starting snapshot (created by the
runner, its id and checksum in the results header), with the same
visitor-script core and the same controlled harness seed, and
writes one comparable metrics record per condition to
`web/tests/experiment-results-2026-12-08.md`. The Deliberate
scheduler derives its per-cycle seeds from the wall clock by
design; those seeds are journaled by the page in every deliberate
event, so they are part of the record rather than hidden. The
results file's header states the section 18.4 discipline: these
are scaffold outputs, not success claims; negative or null results
are publishable and stay in the file; no condition is declared
better by the harness. The runner was executed once for this phase;
its numbers are execution evidence only, reported in the phase
report without any comparative conclusion.

## Judgment calls

- Snapshot and recovery journaling rides the existing `session`
  page-journal type and the Crew E type-default classification
  (session classes SYSTEM_REQUIRED; an explicit `visitor` origin
  classes VISITOR_SUGGESTED). No new engine event code was
  allocated.
- The generation budget counts acts per page load, not per day or
  per being: a session is the unit the page can state honestly, and
  the persisted genCount odometer is a different counter with a
  different job (seed derivation).
- Restore with a full slot list proceeds without a safety snapshot
  rather than refusing the visitor's explicit order, and says so in
  its journal entry. The alternative (refusing) trades the
  visitor's stated intent against a recoverability nicety; the
  chosen behavior is documented here and in the code.
- Open Library book-discovery records are treated as decided for
  eviction purposes because reading intentions in library.js cite
  them; evicting one would silently break a decided intention's
  target.
