# Origin classification (directive section 4.1), Phase 1, Crew B

Every journaled activity in the Tensor Being's home keeps its existing
origin string and, from state schema version 2 on, also carries an
`originClass`: one of ENGINE_SELECTED, VISITOR_SUGGESTED,
ENVIRONMENT_TRIGGERED, SCHEDULER_SELECTED, SCRIPTED_DEMO,
SYSTEM_REQUIRED (Gizmo's directive, section 4.1), plus PRESENTATION
for pure presentation beats, defined in the F-2 resolution below.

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

## F-2 resolution (Phase 5, Crew E): event types with no origin string

VERIFICATION-2026-12-08.md finding F-2: whole event types fired with
no origin and no `originClass`. They are now classified, by type,
through `ORIGIN_CLASS_BY_TYPE` in `web/app.js`, which
`originClassFor(origin, eventType)` consults only when no origin
string is present (an unknown origin string still classes `null`,
fail closed). The principles: an event that narrates or reports an
engine-sealed act takes the class of that act's true origin, with the
engine reference preserved in the event's own fields; a purely
page-layer event takes its true page class; a pure presentation beat
with no honest origin takes PRESENTATION, defined below. Call sites
that know a truer origin pass it, and it wins over the type table.

| Event type | originClass | Rationale |
|---|---|---|
| `ponder` | SCHEDULER_SELECTED | A ponder beat at this layer is presentation of the Ponder state, presented by the page's scheduler-family machinery (a Deliberate cycle, the wander clock, the wake sequence). Callers pass their own origin or class where they have one: the deliberate and wander beats pass SCHEDULER_SELECTED explicitly, and the waking ponder carries its sleep's origin string. The model-run dream ponder is a separate event (`dream_ponder_model`), never this one. |
| `dream` | SCHEDULER_SELECTED (type default) | The page dream is a scaffold operation run by the sleep machinery. Its call site passes the sleep's own origin string (`origin: session.origin`), so a visitor-started sleep's dream classes VISITOR_SUGGESTED and a scheduler-started sleep's dream classes SCHEDULER_SELECTED; the type default covers only origin-less firings. |
| `wake` | SCHEDULER_SELECTED (type default) | The wake narrates the end of a sleep; like the dream, its call site passes the sleep's origin string, and the type default covers only origin-less firings. The sky Wake control's own act is the separate `wake_request` event, origin `visitor`. |
| `session` | SYSTEM_REQUIRED | The home-opened bootstrap beat: the system opening the session, not a choice by anyone in it. Its call site also passes origin `system`, which maps to the same class. |
| `reading` | VISITOR_SUGGESTED (type default) | The shelf is visitor-curated: shelving is a visitor act (its call site passes origin `visitor`), and reading together is normally the visitor's button. `performRead` takes its caller's origin explicitly, so a Deliberate cycle's read classes SCHEDULER_SELECTED through origin `being-deliberate`. |
| `maze` | SCRIPTED_DEMO | The maze runner is a self-contained page demo (its page-journal entries say "page demo"); whoever pressed its button, the run itself is demo machinery, and its events class as what the run is. |
| `body_pose` | PRESENTATION | A pose transition honestly has no origin: it is a pure presentation beat (frames are not even logged). It takes PRESENTATION, the presentation classification defined below, rather than a borrowed class. |
| `body_worn` | ENGINE_SELECTED | The event reports the engine's sealed self-image decision (event 26) taking effect on the body record; its fields preserve the engine reference (`source: 'engine-decide'`, the engine outfit). |
| `engine_rest`, `engine_sleep`, `engine_dream`, `engine_wake`, `engine_body` | ENGINE_SELECTED | Each event reports an act the wasm engine sealed (events 27, 28, 29, 30/31, 32/33) or the engine's refusal of that act; either way the act and its record are the engine's, and the event's fields carry the engine ids and errors verbatim. |
| `dream_pondered` | SCHEDULER_SELECTED (type default) | The append-only back-reference for the waking ponder, presented by the page's wake sequence; its call site passes the sleep's origin string, like the wake itself. |

**PRESENTATION, defined.** PRESENTATION is a page-layer class beyond
the directive's six, used only for events that are pure presentation
beats: they record that the page showed something, and no actor in
the system (engine, visitor, environment, scheduler, script, system)
chose the beat as an act. It exists so such a beat is classified
honestly instead of borrowing a class that would claim an origin it
does not have, and instead of the silent `null` F-2 flagged. It is
never used for an act with a real origin.

With this table, every known event type classes. Unknown future
origins may still class `null` (fail closed, per Crew F); known types
no longer do.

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
  layer are presentation of the Ponder state. Superseded in Phase 5
  (the F-2 resolution above): the beat now classes
  SCHEDULER_SELECTED through the type table, and a caller with a
  truer origin (the waking ponder, carrying its sleep's origin)
  passes it explicitly. The earlier carve-out, under which no class
  was asserted for ponder beats, no longer stands.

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
