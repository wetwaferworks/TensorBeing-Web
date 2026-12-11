/* Bolt PCHIE (C port) - the ART STUDIO: a deterministic pixel-art canvas,
 * artwork records, and an eight-slot gallery registry (Gizmo's Residential
 * directive, 2026-12-08, section 5; Phase 2, the Studio; built by Crew D,
 * 2026-12-08, on JD's pipeline rule: the C interface first, the web wears
 * the same shape).
 *
 * The canvas is a bounded, deterministic drawing surface. Every drawing
 * act is an ordered operation in a list; the pixels are a pure function
 * of that list, so the same op sequence always produces the same canvas
 * and the same content hash, natively and in wasm. Undo moves the last
 * op to the redo stack and replays the rest; redo replays it back. There
 * is no clock and no randomness in this module: the creation timestamp
 * on a record is supplied by the caller and recorded, never read here.
 *
 * INSPECTION IS SYMBOLIC, never visual. pchie_art_inspect fills a
 * structured representation: dimensions, the palette, per-row color
 * runs, and the named shapes the op list implies (a line op names a
 * line, a circle op names a circle). Nothing in this module claims to
 * see the picture; the web layer labels the form "symbolic" wherever it
 * shows it, exactly as section 5.3 requires.
 *
 * PROVENANCE IS ON EVERY RECORD. An artwork record carries an origin:
 * PROCEDURAL (a seeded environment painter made it), VISITOR (a visitor
 * painted it on the demonstration surface), or ENGINE_OP (it was built
 * through this module's operations by the engine side). This module
 * never relabels one origin as another, and a record's origin is fixed
 * at save time.
 *
 * SEAL DISCIPLINE matches body.c and dream.c: canvas creation, each
 * drawing op, undo, redo, save, display, remove and archive seal into
 * the bound journal when one is bound (seal first, mutate second; an
 * act that cannot be journaled does not silently succeed). Pure reads
 * (pixel reads, hash, inspect, record reads) seal nothing.
 *
 * JOURNAL EVENT CODES: codes 1..33 are allocated (reflect 23..26, dream
 * 27..31, body 32..33) and the generation campaign allocates next after
 * 33. To avoid collision this module took a block starting at 48,
 * recorded in PORT-INVENTORY.md as [PROVISIONAL, pending ratification].
 * RATIFIED Dec 10, 2026: bolt-pch-ie's event ledger
 * (include/pchie_c/event_ledger.h) now carries 48..55 for ART at these
 * exact numbers, and 34 for GENERATE. No code under 48 is taken.
 *
 * Deterministic: no clocks, no randomness. Pure C11, existing conventions.
 * MIT License, (c) 2026 Jaydee Wetwork / Wet Wafer Works. Architecture by
 * Jaydee Wetwork. */
#ifndef PCHIE_C_ART_H
#define PCHIE_C_ART_H
#include "pchie_c/chain.h"
#include "pchie_c/common.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum {
    PCHIE_ART_EV_CREATE = 48,  /* u8 w | u8 h | u8 palette count */
    PCHIE_ART_EV_OP = 49,      /* u8 op kind | u8 color | i32be x0 | i32be y0 |
                                  i32be x1 | i32be y1 | i32be r | u8 filled: one drawing op */
    PCHIE_ART_EV_UNDO = 50,    /* u32be op count after the undo */
    PCHIE_ART_EV_REDO = 51,    /* u32be op count after the redo */
    PCHIE_ART_EV_SAVE = 52,    /* u64be artwork id | hash[32] | u8 origin |
                                  lp title: the artwork record as saved */
    PCHIE_ART_EV_DISPLAY = 53, /* u64be artwork id | u8 slot (1..15) */
    PCHIE_ART_EV_REMOVE = 54,  /* u64be artwork id | u8 slot (1..15) */
    PCHIE_ART_EV_ARCHIVE = 55  /* u64be artwork id */
};

enum {
    PCHIE_ART_MAX_DIM = 64,        /* structure supports up to 64x64 */
    PCHIE_ART_DEFAULT_DIM = 32,    /* the initial canvas is 32x32 */
    PCHIE_ART_MAX_PALETTE = 16,
    PCHIE_ART_MAX_OPS = 1024,      /* bounded operation budget per canvas */
    PCHIE_ART_MAX_RECORDS = 16,    /* saved artwork records held */
    PCHIE_ART_SLOTS = 15,          /* gallery display slots, residence wide: JD's gallery
                                  distribution ruling (2026-12-08): every room carries 2..3
                                  slots, the studio carries 4, house total 15 (the directive's
                                  eight is the floor, not the target) */
    PCHIE_ART_TITLE_CAP = 64,
    PCHIE_ART_RESIDENT_CAP = 32,
    PCHIE_ART_DESC_CAP = 128
};

/* Drawing operation kinds, in the order ops are recorded. ERASE paints
 * palette index 0 (the canvas background). SELECT records the color
 * choice itself, so a replay reproduces the session faithfully; it
 * changes no pixel. */
enum {
    PCHIE_ART_OP_SELECT = 0,
    PCHIE_ART_OP_PIXEL = 1,
    PCHIE_ART_OP_LINE = 2,
    PCHIE_ART_OP_RECT = 3,
    PCHIE_ART_OP_CIRCLE = 4,
    PCHIE_ART_OP_FILL = 5,
    PCHIE_ART_OP_ERASE = 6,
    PCHIE_ART_OP_COUNT = 7
};
const char *pchie_art_op_name(int kind); /* NULL when out of range */

/* Artwork origins (directive 5.2/5.4 provenance). */
enum {
    PCHIE_ART_ORIGIN_PROCEDURAL = 0,
    PCHIE_ART_ORIGIN_VISITOR = 1,
    PCHIE_ART_ORIGIN_ENGINE_OP = 2,
    PCHIE_ART_ORIGIN_COUNT = 3
};
const char *pchie_art_origin_name(int origin); /* NULL when out of range */

typedef struct {
    uint8_t kind;    /* PCHIE_ART_OP_* */
    uint8_t color;   /* palette index the op paints with (0 for ERASE) */
    int32_t x0, y0;  /* start / center / flood seed */
    int32_t x1, y1;  /* end / opposite corner (LINE, RECT) */
    int32_t r;       /* radius (CIRCLE) */
    uint8_t filled;  /* RECT / CIRCLE: 1 filled, 0 outline */
} pchie_art_op;

/* A saved artwork record (directive 5.4). The op list is the revision
 * mechanism: revising a work means applying more ops to its canvas and
 * saving again, which bumps revision and appends to the history count. */
typedef struct {
    uint64_t id;
    char resident_id[PCHIE_ART_RESIDENT_CAP];
    char title[PCHIE_ART_TITLE_CAP];
    uint64_t created_ts; /* caller supplied; this module reads no clock */
    int width, height;
    uint32_t palette[PCHIE_ART_MAX_PALETTE]; /* 0xRRGGBB entries */
    int n_palette;
    pchie_art_op ops[PCHIE_ART_MAX_OPS];
    size_t n_ops;
    uint8_t content_hash[32]; /* SHA-256 over the canonical record bytes */
    char description[PCHIE_ART_DESC_CAP];
    int origin;        /* PCHIE_ART_ORIGIN_* */
    uint32_t revision; /* 1 at first save, +1 per re-save of the same id */
    int display_slot;  /* 1..PCHIE_ART_SLOTS while displayed, 0 when not displayed */
    bool archived;
} pchie_artwork_record;

/* Canonical serialization of a record (the bytes the content hash
 * covers, minus the hash itself) and the hash. Two records with the
 * same dimensions, palette and ordered ops hash identically. */
bool pchie_art_record_serialize(const pchie_artwork_record *rec, pchie_buf *out);
void pchie_art_record_hash(const pchie_artwork_record *rec, uint8_t out[32]);

typedef struct pchie_art_studio pchie_art_studio;

pchie_art_studio *pchie_art_studio_new(void);
void pchie_art_studio_free(pchie_art_studio *s);
void pchie_art_studio_bind_journal(pchie_art_studio *s, pchie_hash_chain *chain);

/* Create (or replace) the active canvas. w/h are bounded to
 * 1..PCHIE_ART_MAX_DIM; palette may be NULL for the default palette.
 * Seals ART_CREATE (48). The default palette is fixed in art.c. */
bool pchie_art_create(pchie_art_studio *s, int w, int h, const uint32_t *palette, int n_palette, pchie_err *err);
bool pchie_art_has_canvas(const pchie_art_studio *s);
int pchie_art_width(const pchie_art_studio *s);  /* -1 with no canvas */
int pchie_art_height(const pchie_art_studio *s); /* -1 with no canvas */
int pchie_art_palette_count(const pchie_art_studio *s);
uint32_t pchie_art_palette_color(const pchie_art_studio *s, int i); /* 0 when out of range */
int pchie_art_current_color(const pchie_art_studio *s);             /* -1 with no canvas */
size_t pchie_art_op_count(const pchie_art_studio *s);
bool pchie_art_op_at(const pchie_art_studio *s, size_t i, pchie_art_op *out);
/* Palette index at (x, y), or -1 when out of bounds / no canvas. Pure. */
int pchie_art_pixel_at(const pchie_art_studio *s, int x, int y);

/* Drawing ops. Each validates, seals ART_OP (49), then applies. SELECT
 * only changes the current color. Out-of-bounds coordinates refuse,
 * fail closed, unsealed, except LINE/RECT/CIRCLE endpoints which must
 * be in bounds too (no silent clipping: the op list stays honest). */
bool pchie_art_select(pchie_art_studio *s, int color, pchie_err *err);
bool pchie_art_pixel(pchie_art_studio *s, int x, int y, pchie_err *err);
bool pchie_art_line(pchie_art_studio *s, int x0, int y0, int x1, int y1, pchie_err *err);
bool pchie_art_rect(pchie_art_studio *s, int x0, int y0, int x1, int y1, bool filled, pchie_err *err);
bool pchie_art_circle(pchie_art_studio *s, int cx, int cy, int r, bool filled, pchie_err *err);
bool pchie_art_fill(pchie_art_studio *s, int x, int y, pchie_err *err);
bool pchie_art_erase(pchie_art_studio *s, int x, int y, pchie_err *err);
/* Undo / redo over the op list (the revision mechanism at canvas
 * level). Each seals its own event (50 / 51). Refused, unsealed, when
 * the respective stack is empty. */
bool pchie_art_undo(pchie_art_studio *s, pchie_err *err);
bool pchie_art_redo(pchie_art_studio *s, pchie_err *err);

/* The active canvas content hash: SHA-256 over the canonical bytes of
 * dimensions, palette and the ordered ops, plus the final pixels.
 * Identical op sequences hash identically. Pure. */
bool pchie_art_canvas_hash(const pchie_art_studio *s, uint8_t out[32]);

/* Symbolic inspection (directive 5.3). Fills *out with the structured
 * text form: header, palette, one RUNS line per row (x:len:color runs),
 * then one SHAPE line per non-SELECT op naming what the op implies.
 * The form is labeled SYMBOLIC in its own header line. Pure. */
bool pchie_art_inspect(const pchie_art_studio *s, pchie_buf *out, pchie_err *err);

/* Save the active canvas as an artwork record. resident_id and title
 * are required (title may be set later by re-saving); origin is a
 * PCHIE_ART_ORIGIN_*; created_ts is caller supplied. Seals ART_SAVE
 * (52) carrying the record hash. Returns the new record's id via
 * *id_out (ids issue from 1). Fails when the record store is full. */
bool pchie_art_save(pchie_art_studio *s, const char *resident_id, const char *title, const char *description,
                    int origin, uint64_t created_ts, uint64_t *id_out, pchie_err *err);
/* Name (or rename) a saved record: a metadata revision, sealed as a
 * fresh ART_SAVE (52) for that id with revision + 1. */
bool pchie_art_name(pchie_art_studio *s, uint64_t id, const char *title, pchie_err *err);
size_t pchie_art_record_count(const pchie_art_studio *s);
const pchie_artwork_record *pchie_art_record_at(const pchie_art_studio *s, size_t i);
const pchie_artwork_record *pchie_art_record_by_id(const pchie_art_studio *s, uint64_t id);

/* The slot registry is DATA, not code: one table in art.c names every
 * slot, its room and its kind, so per-room counts can be adjusted at
 * integration (Crew B places the matching slot data in the room
 * layouts; the art study revision is the reference there) without
 * changing any logic. Studio slots of kind "display-easel" are display
 * easels: furniture the gallery can target, distinct from the working
 * easel where painting happens. */
/* A slot is a PLACEMENT RECORD owned by resident state (JD's roadmap
 * note, 2026-12-08): stable id, kind, room and position, the same shape
 * Crew B models room furniture in, so furniture placement persists as
 * resident state (directive section 13). Position is the slot's anchor
 * on the room's percentage grid; the values here are the registry's
 * starting placement, adjustable as data at integration. No shopping
 * or refurnishing behavior is built on this shape in this phase. */
typedef struct {
    const char *name; /* the stable id, e.g. "living-room-1", "studio-easel-1" */
    const char *room; /* e.g. "living-room", "studio" */
    const char *kind; /* "wall" or "display-easel" */
    int pos_x;        /* room percentage grid anchor */
    int pos_y;
} pchie_art_slot_info;
const pchie_art_slot_info *pchie_art_slot_info_get(int slot); /* 1..PCHIE_ART_SLOTS, else NULL */

/* Gallery: slots 1..PCHIE_ART_SLOTS. Display seals ART_DISPLAY (53);
 * displaying into an occupied slot refuses (remove first). Remove
 * seals ART_REMOVE (54). Archive seals ART_ARCHIVE (55) and also
 * removes the work from any slot it hangs in. */
bool pchie_art_display(pchie_art_studio *s, uint64_t id, int slot, pchie_err *err);
bool pchie_art_remove_display(pchie_art_studio *s, int slot, pchie_err *err);
bool pchie_art_archive(pchie_art_studio *s, uint64_t id, pchie_err *err);
uint64_t pchie_art_slot_artwork(const pchie_art_studio *s, int slot); /* 0 = empty / bad slot */

/* Replay: apply a record's ordered ops to a fresh canvas in this
 * studio (replacing the active canvas) and report whether the
 * resulting canvas hash equals the record's stored hash. This is the
 * deterministic-replay check the gallery rendering relies on. Seals
 * ART_CREATE for the replayed canvas; the record itself is untouched. */
bool pchie_art_replay(pchie_art_studio *s, uint64_t id, bool *hash_matches, pchie_err *err);

#endif
