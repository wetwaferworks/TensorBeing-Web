# Origin classification (directive section 4.1), Phase 1, Crew B

Every journaled activity in the Tensor Being's home keeps its existing
origin string and, from state schema version 2 on, also carries an
`originClass`: one of ENGINE_SELECTED, VISITOR_SUGGESTED,
ENVIRONMENT_TRIGGERED, SCHEDULER_SELECTED, SCRIPTED_DEMO,
SYSTEM_REQUIRED (Gizmo's directive, section 4.1).

## The mapping

| Existing origin string | originClass | Rationale |
|---|---|---|
| `being-deliberate` | SCHEDULER_SELECTED | Every being-deliberate act at the page layer was chosen by the Deliberate scheduler prototype, which is badged DEMO in the UI. It is not the engine, so it must never be labelled ENGINE_SELECTED. |
| `scheduler` | SCHEDULER_SELECTED | The auto-deliberate cycles are the same scheduler prototype, on its clock. |
| `wander-ambient` | SCHEDULER_SELECTED | The ambient wander clock is a page-layer scheduler; the amble itself is presentation. (New string in Phase 1, for station visits that arrive by wandering.) |
| `being-visitor` | VISITOR_SUGGESTED | A visitor click sent the being to a station. The visitor suggested; the page performed. |
| `being-visitor-occasion` | VISITOR_SUGGESTED | A visitor granted the occasion (an easel invitation, the rename occasion). The choice inside the occasion stayed the being's, but the occasion itself was visitor-suggested. |
| `visitor` | VISITOR_SUGGESTED | Direct visitor acts: sky clicks, cat care buttons, the Wake control. |
| `visitor-suggested` | VISITOR_SUGGESTED | The Knowledge Broker's origin string for visitor-initiated retrievals (Crew C's panel and batteries). Added by Crew F verification, 2026-12-08: the string was in live use but missing from the map, so broker events reaching the page log classed as `null`. |
| `visitor button` | VISITOR_SUGGESTED | Who pressed "Deliberate now". The cycle it triggers still classes its own selection as SCHEDULER_SELECTED on the deliberate event itself, because the scheduler made the pick. |
| `jd-at-door` | ENVIRONMENT_TRIGGERED | The knock is an event arriving from the environment: someone is at the door. See the judgment call below for the answer. |
| `jd-in-room` | VISITOR_SUGGESTED | JD embodied is a visitor in the home. His words and presence are his own, offered to the being, never control over it. |
| `engine` | ENGINE_SELECTED | Reserved for acts the wasm engine itself seals when they carry an origin. Engine-sealed reflective acts (mirror, meditate, contemplate) keep their own engine journal; nothing at the page layer relabels them. |
| `system` | SYSTEM_REQUIRED | Reserved for acts the system itself requires (session bootstrap and the like). No current page-layer activity uses it; the class exists so a future required act is not forced into a wrong class. |
| (no origin, `cat_*` events) | SCRIPTED_DEMO | Miso's own acts. She is a scripted companion, badged as such; her behavior events carry no being origin and class as what they are. |

Unknown origin strings class as `null` rather than being guessed. The
mapping table lives in `web/app.js` as `ORIGIN_CLASS_MAP`, with
`originClassFor(origin, eventType)` as the single derivation point.

## Judgment calls

- **The knock vs the answer.** The knock itself (`knock` events,
  origin `jd-at-door`) is ENVIRONMENT_TRIGGERED: it arrives from the
  environment and the being did not choose it. The being's answer is
  a different act: when a Deliberate cycle answers or declines it,
  `knock_answered` and `knock_considered` carry origin `jd-at-door`
  (the event they answer) with an explicit `originClass` of
  SCHEDULER_SELECTED, because the scheduler prototype made that
  choice. The spawn that follows (`jd_spawn`, origin `jd-in-room`)
  classes VISITOR_SUGGESTED through the table.
- **Deliberate selections are never ENGINE_SELECTED.** The Deliberate
  implementation in the page is a scheduler prototype (a defined
  scoring rule, badged DEMO), not PCHIE's engine deliberate(). When a
  real engine-selected act lands, it will carry the engine's own
  origin and class; the table already reserves that path.
- **The directed ponder follows its cycle.** Ponder beats at this
  layer are presentation of the Ponder state; their events carry the
  context that called them and no origin of their own, so no class is
  asserted for them beyond what the cycle record states.

## Migration (state schema version 2)

Saves before this phase carry no `schemaVersion` and load as version
1. `migrateStateV1toV2` in `web/app.js` then, and only then:

- derives `originClass` onto each stored experiment-log event and
  each stored artwork record, through the table above, leaving every
  original field (including the origin string) untouched;
- pads the gallery hanging arrays from 2 slots to the 14-slot
  per-room table, preserving existing hangings in their slots;
- leaves `furniture` unseeded so `ensureFurniture()` seeds the
  default placement records on first init;
- stamps `schemaVersion: 2`.

The hash-chained page journal is never migrated: rewriting its
entries would break their hashes. Its texts keep the original origin
strings, exactly as sealed.
