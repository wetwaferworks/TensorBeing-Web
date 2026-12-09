/* Bolt PCHIE (C port) - the ART STUDIO implementation. See art.h for the
 * doctrine. Pure C11, no clocks, no randomness: the pixels are a pure
 * function of the ordered op list, replayed from blank on every change.
 * MIT License, (c) 2026 Jaydee Wetwork / Wet Wafer Works. */
#if !defined(_WIN32) && !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif
#include "pchie_c/art.h"
#include "pchie_c/sha256.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *const OP_NAMES[PCHIE_ART_OP_COUNT] = {"select", "pixel", "line", "rect",
                                                         "circle", "fill",  "erase"};
const char *pchie_art_op_name(int kind) {
    return kind >= 0 && kind < PCHIE_ART_OP_COUNT ? OP_NAMES[kind] : NULL;
}
static const char *const ORIGIN_NAMES[PCHIE_ART_ORIGIN_COUNT] = {"procedural", "visitor", "engine-op"};
const char *pchie_art_origin_name(int origin) {
    return origin >= 0 && origin < PCHIE_ART_ORIGIN_COUNT ? ORIGIN_NAMES[origin] : NULL;
}

/* The fixed default palette (index 0 is the canvas background). */
static const uint32_t DEFAULT_PALETTE[PCHIE_ART_MAX_PALETTE] = {
    0x000000, 0xFFFFFF, 0xE23B3B, 0xF28C28, 0xF2D13B, 0x3BA55D, 0x3B82F2, 0x8B5CF6,
    0xEC4899, 0x8B5A2B, 0x6B7280, 0x22D3EE, 0xA3E635, 0xFDE68A, 0x1F2937, 0xF5F0E6};
enum { DEFAULT_PALETTE_N = 16 };

struct pchie_art_studio {
    bool has_canvas;
    int w, h;
    uint32_t palette[PCHIE_ART_MAX_PALETTE];
    int n_palette;
    int current_color;
    uint8_t px[PCHIE_ART_MAX_DIM * PCHIE_ART_MAX_DIM];
    pchie_art_op ops[PCHIE_ART_MAX_OPS];
    size_t n_ops;
    pchie_art_op redo[PCHIE_ART_MAX_OPS];
    size_t n_redo;
    pchie_artwork_record records[PCHIE_ART_MAX_RECORDS];
    size_t n_records;
    uint64_t next_id;
    uint64_t slots[PCHIE_ART_SLOTS];
    pchie_hash_chain *journal;
};

/* The slot registry table (JD's gallery distribution ruling,
 * 2026-12-08): living room 3, bedroom 2, study 2, studio 4 (two wall
 * slots and two display easels), kitchen 2, meditation space 2.
 * Total 15. Data only: adjust counts here, nowhere else. */
static const pchie_art_slot_info SLOT_TABLE[PCHIE_ART_SLOTS] = {
    {"living-room-1", "living-room", "wall", 18, 22}, {"living-room-2", "living-room", "wall", 46, 18},
    {"living-room-3", "living-room", "wall", 74, 22}, {"bedroom-1", "bedroom", "wall", 24, 20},
    {"bedroom-2", "bedroom", "wall", 62, 20},         {"study-1", "study", "wall", 28, 20},
    {"study-2", "study", "wall", 66, 20},             {"studio-1", "studio", "wall", 16, 20},
    {"studio-2", "studio", "wall", 40, 20},           {"studio-easel-1", "studio", "display-easel", 62, 46},
    {"studio-easel-2", "studio", "display-easel", 84, 46}, {"kitchen-1", "kitchen", "wall", 30, 20},
    {"kitchen-2", "kitchen", "wall", 64, 20},         {"meditation-1", "meditation", "wall", 30, 20},
    {"meditation-2", "meditation", "wall", 64, 20}};
const pchie_art_slot_info *pchie_art_slot_info_get(int slot) {
    return slot >= 1 && slot <= PCHIE_ART_SLOTS ? &SLOT_TABLE[slot - 1] : NULL;
}

pchie_art_studio *pchie_art_studio_new(void) {
    pchie_art_studio *s = calloc(1, sizeof *s);
    if (s) s->next_id = 1;
    return s;
}
void pchie_art_studio_free(pchie_art_studio *s) { free(s); }
void pchie_art_studio_bind_journal(pchie_art_studio *s, pchie_hash_chain *chain) {
    if (s) s->journal = chain;
}

static bool seal_art(pchie_art_studio *s, pchie_bytebuf *payload) {
    if (!s->journal) return true;
    if (payload->oom) return false;
    const pchie_chain_record r = {PCHIE_REC_CUSTOM, payload->p, payload->n};
    const char *err = NULL;
    return pchie_chain_append(s->journal, &r, &err);
}

/* ---- rasterization: pure functions of one op over a pixel grid ---- */
static void plot(uint8_t *px, int w, int h, int x, int y, uint8_t c) {
    if (x >= 0 && x < w && y >= 0 && y < h) px[y * w + x] = c;
}
static void apply_op(uint8_t *px, int w, int h, const pchie_art_op *op) {
    switch (op->kind) {
    case PCHIE_ART_OP_PIXEL:
        plot(px, w, h, op->x0, op->y0, op->color);
        break;
    case PCHIE_ART_OP_ERASE:
        plot(px, w, h, op->x0, op->y0, 0);
        break;
    case PCHIE_ART_OP_LINE: { /* Bresenham, the canonical integer form */
        int x0 = op->x0, y0 = op->y0;
        const int x1 = op->x1, y1 = op->y1;
        const int dx = x1 > x0 ? x1 - x0 : x0 - x1, sx = x0 < x1 ? 1 : -1;
        const int dy = y1 > y0 ? y0 - y1 : y1 - y0, sy = y0 < y1 ? 1 : -1;
        int err = dx + dy;
        for (;;) {
            plot(px, w, h, x0, y0, op->color);
            if (x0 == x1 && y0 == y1) break;
            const int e2 = 2 * err;
            if (e2 >= dy) { err += dy; x0 += sx; }
            if (e2 <= dx) { err += dx; y0 += sy; }
        }
        break;
    }
    case PCHIE_ART_OP_RECT: {
        const int xa = op->x0 < op->x1 ? op->x0 : op->x1, xb = op->x0 < op->x1 ? op->x1 : op->x0;
        const int ya = op->y0 < op->y1 ? op->y0 : op->y1, yb = op->y0 < op->y1 ? op->y1 : op->y0;
        for (int y = ya; y <= yb; ++y)
            for (int x = xa; x <= xb; ++x)
                if (op->filled || x == xa || x == xb || y == ya || y == yb) plot(px, w, h, x, y, op->color);
        break;
    }
    case PCHIE_ART_OP_CIRCLE: {
        if (op->filled) {
            for (int y = -op->r; y <= op->r; ++y)
                for (int x = -op->r; x <= op->r; ++x)
                    if (x * x + y * y <= op->r * op->r) plot(px, w, h, op->x0 + x, op->y0 + y, op->color);
        } else { /* midpoint circle, 8-way symmetric */
            int x = op->r, y = 0, e = 1 - op->r;
            while (x >= y) {
                plot(px, w, h, op->x0 + x, op->y0 + y, op->color);
                plot(px, w, h, op->x0 - x, op->y0 + y, op->color);
                plot(px, w, h, op->x0 + x, op->y0 - y, op->color);
                plot(px, w, h, op->x0 - x, op->y0 - y, op->color);
                plot(px, w, h, op->x0 + y, op->y0 + x, op->color);
                plot(px, w, h, op->x0 - y, op->y0 + x, op->color);
                plot(px, w, h, op->x0 + y, op->y0 - x, op->color);
                plot(px, w, h, op->x0 - y, op->y0 - x, op->color);
                ++y;
                if (e < 0) e += 2 * y + 1;
                else { --x; e += 2 * (y - x) + 1; }
            }
        }
        break;
    }
    case PCHIE_ART_OP_FILL: { /* flood fill, iterative, bounded by the grid */
        const uint8_t target = (op->x0 >= 0 && op->x0 < w && op->y0 >= 0 && op->y0 < h) ? px[op->y0 * w + op->x0] : 0;
        if (target == op->color) break;
        static int stack[PCHIE_ART_MAX_DIM * PCHIE_ART_MAX_DIM];
        int sp = 0;
        stack[sp++] = op->y0 * w + op->x0;
        while (sp > 0) {
            const int i = stack[--sp];
            if (px[i] != target) continue;
            px[i] = op->color;
            const int x = i % w, y = i / w;
            if (x > 0) stack[sp++] = i - 1;
            if (x + 1 < w) stack[sp++] = i + 1;
            if (y > 0) stack[sp++] = i - w;
            if (y + 1 < h) stack[sp++] = i + w;
        }
        break;
    }
    default:
        break; /* SELECT changes no pixel */
    }
}
static void replay(pchie_art_studio *s) {
    memset(s->px, 0, sizeof s->px);
    s->current_color = s->n_palette > 1 ? 1 : 0;
    for (size_t i = 0; i < s->n_ops; ++i) {
        if (s->ops[i].kind == PCHIE_ART_OP_SELECT) s->current_color = s->ops[i].color;
        else apply_op(s->px, s->w, s->h, &s->ops[i]);
    }
}

/* ---- canvas lifecycle ---- */
bool pchie_art_create(pchie_art_studio *s, int w, int h, const uint32_t *palette, int n_palette, pchie_err *err) {
    if (!s) { if (err) pchie_err_set(err, "art: no studio"); return false; }
    if (w < 1 || w > PCHIE_ART_MAX_DIM || h < 1 || h > PCHIE_ART_MAX_DIM) {
        if (err) pchie_err_set(err, "art: canvas dimensions out of bounds (1..%d)", PCHIE_ART_MAX_DIM);
        return false;
    }
    if (palette && (n_palette < 1 || n_palette > PCHIE_ART_MAX_PALETTE)) {
        if (err) pchie_err_set(err, "art: palette size out of bounds (1..%d)", PCHIE_ART_MAX_PALETTE);
        return false;
    }
    const int np = palette ? n_palette : DEFAULT_PALETTE_N;
    pchie_bytebuf pb; pchie_bytes_init(&pb);
    pchie_bytes_put_u8(&pb, PCHIE_ART_EV_CREATE);
    pchie_bytes_put_u8(&pb, (uint8_t)w);
    pchie_bytes_put_u8(&pb, (uint8_t)h);
    pchie_bytes_put_u8(&pb, (uint8_t)np);
    const bool ok = seal_art(s, &pb);
    pchie_bytes_free(&pb);
    if (!ok) { if (err) pchie_err_set(err, "art: journal seal failed for the canvas creation"); return false; }
    s->w = w; s->h = h; s->n_palette = np;
    for (int i = 0; i < np; ++i) s->palette[i] = palette ? palette[i] : DEFAULT_PALETTE[i];
    s->n_ops = 0; s->n_redo = 0;
    s->has_canvas = true;
    replay(s);
    return true;
}
bool pchie_art_has_canvas(const pchie_art_studio *s) { return s && s->has_canvas; }
int pchie_art_width(const pchie_art_studio *s) { return s && s->has_canvas ? s->w : -1; }
int pchie_art_height(const pchie_art_studio *s) { return s && s->has_canvas ? s->h : -1; }
int pchie_art_palette_count(const pchie_art_studio *s) { return s && s->has_canvas ? s->n_palette : -1; }
uint32_t pchie_art_palette_color(const pchie_art_studio *s, int i) {
    return s && s->has_canvas && i >= 0 && i < s->n_palette ? s->palette[i] : 0;
}
int pchie_art_current_color(const pchie_art_studio *s) { return s && s->has_canvas ? s->current_color : -1; }
size_t pchie_art_op_count(const pchie_art_studio *s) { return s && s->has_canvas ? s->n_ops : 0; }
bool pchie_art_op_at(const pchie_art_studio *s, size_t i, pchie_art_op *out) {
    if (!s || !s->has_canvas || !out || i >= s->n_ops) return false;
    *out = s->ops[i];
    return true;
}
int pchie_art_pixel_at(const pchie_art_studio *s, int x, int y) {
    if (!s || !s->has_canvas || x < 0 || x >= s->w || y < 0 || y >= s->h) return -1;
    return s->px[y * s->w + x];
}

/* ---- drawing ops ---- */
static bool in_bounds(const pchie_art_studio *s, int x, int y) { return x >= 0 && x < s->w && y >= 0 && y < s->h; }
static bool push_op(pchie_art_studio *s, const pchie_art_op *op, pchie_err *err, const char *what) {
    if (!s || !s->has_canvas) { if (err) pchie_err_set(err, "art: no canvas; create one first"); return false; }
    if (s->n_ops >= PCHIE_ART_MAX_OPS) {
        if (err) pchie_err_set(err, "art: the operation budget (%d) is exhausted", PCHIE_ART_MAX_OPS);
        return false;
    }
    pchie_bytebuf pb; pchie_bytes_init(&pb);
    pchie_bytes_put_u8(&pb, PCHIE_ART_EV_OP);
    pchie_bytes_put_u8(&pb, op->kind);
    pchie_bytes_put_u8(&pb, op->color);
    pchie_bytes_put_u32be(&pb, (uint32_t)op->x0);
    pchie_bytes_put_u32be(&pb, (uint32_t)op->y0);
    pchie_bytes_put_u32be(&pb, (uint32_t)op->x1);
    pchie_bytes_put_u32be(&pb, (uint32_t)op->y1);
    pchie_bytes_put_u32be(&pb, (uint32_t)op->r);
    pchie_bytes_put_u8(&pb, op->filled);
    const bool ok = seal_art(s, &pb);
    pchie_bytes_free(&pb);
    if (!ok) { if (err) pchie_err_set(err, "art: journal seal failed for %s", what); return false; }
    s->ops[s->n_ops++] = *op;
    s->n_redo = 0; /* a fresh op clears the redo stack */
    replay(s);
    return true;
}
static pchie_art_op mk_op(int kind, int color, int x0, int y0, int x1, int y1, int r, int filled) {
    pchie_art_op op; memset(&op, 0, sizeof op);
    op.kind = (uint8_t)kind; op.color = (uint8_t)color;
    op.x0 = x0; op.y0 = y0; op.x1 = x1; op.y1 = y1; op.r = r; op.filled = (uint8_t)filled;
    return op;
}
bool pchie_art_select(pchie_art_studio *s, int color, pchie_err *err) {
    if (!s || !s->has_canvas) { if (err) pchie_err_set(err, "art: no canvas; create one first"); return false; }
    if (color < 0 || color >= s->n_palette) { if (err) pchie_err_set(err, "art: color index out of palette"); return false; }
    pchie_art_op op = mk_op(PCHIE_ART_OP_SELECT, color, 0, 0, 0, 0, 0, 0);
    return push_op(s, &op, err, "the color selection");
}
bool pchie_art_pixel(pchie_art_studio *s, int x, int y, pchie_err *err) {
    if (!s || !s->has_canvas) { if (err) pchie_err_set(err, "art: no canvas; create one first"); return false; }
    if (!in_bounds(s, x, y)) { if (err) pchie_err_set(err, "art: pixel out of bounds"); return false; }
    pchie_art_op op = mk_op(PCHIE_ART_OP_PIXEL, s->current_color, x, y, 0, 0, 0, 0);
    return push_op(s, &op, err, "the pixel");
}
bool pchie_art_line(pchie_art_studio *s, int x0, int y0, int x1, int y1, pchie_err *err) {
    if (!s || !s->has_canvas) { if (err) pchie_err_set(err, "art: no canvas; create one first"); return false; }
    if (!in_bounds(s, x0, y0) || !in_bounds(s, x1, y1)) { if (err) pchie_err_set(err, "art: line endpoint out of bounds"); return false; }
    pchie_art_op op = mk_op(PCHIE_ART_OP_LINE, s->current_color, x0, y0, x1, y1, 0, 0);
    return push_op(s, &op, err, "the line");
}
bool pchie_art_rect(pchie_art_studio *s, int x0, int y0, int x1, int y1, bool filled, pchie_err *err) {
    if (!s || !s->has_canvas) { if (err) pchie_err_set(err, "art: no canvas; create one first"); return false; }
    if (!in_bounds(s, x0, y0) || !in_bounds(s, x1, y1)) { if (err) pchie_err_set(err, "art: rectangle corner out of bounds"); return false; }
    pchie_art_op op = mk_op(PCHIE_ART_OP_RECT, s->current_color, x0, y0, x1, y1, 0, filled ? 1 : 0);
    return push_op(s, &op, err, "the rectangle");
}
bool pchie_art_circle(pchie_art_studio *s, int cx, int cy, int r, bool filled, pchie_err *err) {
    if (!s || !s->has_canvas) { if (err) pchie_err_set(err, "art: no canvas; create one first"); return false; }
    if (!in_bounds(s, cx, cy) || r < 0 || r > PCHIE_ART_MAX_DIM) { if (err) pchie_err_set(err, "art: circle center or radius out of bounds"); return false; }
    pchie_art_op op = mk_op(PCHIE_ART_OP_CIRCLE, s->current_color, cx, cy, 0, 0, r, filled ? 1 : 0);
    return push_op(s, &op, err, "the circle");
}
bool pchie_art_fill(pchie_art_studio *s, int x, int y, pchie_err *err) {
    if (!s || !s->has_canvas) { if (err) pchie_err_set(err, "art: no canvas; create one first"); return false; }
    if (!in_bounds(s, x, y)) { if (err) pchie_err_set(err, "art: fill seed out of bounds"); return false; }
    pchie_art_op op = mk_op(PCHIE_ART_OP_FILL, s->current_color, x, y, 0, 0, 0, 0);
    return push_op(s, &op, err, "the fill");
}
bool pchie_art_erase(pchie_art_studio *s, int x, int y, pchie_err *err) {
    if (!s || !s->has_canvas) { if (err) pchie_err_set(err, "art: no canvas; create one first"); return false; }
    if (!in_bounds(s, x, y)) { if (err) pchie_err_set(err, "art: erase point out of bounds"); return false; }
    pchie_art_op op = mk_op(PCHIE_ART_OP_ERASE, 0, x, y, 0, 0, 0, 0);
    return push_op(s, &op, err, "the erase");
}
bool pchie_art_undo(pchie_art_studio *s, pchie_err *err) {
    if (!s || !s->has_canvas || s->n_ops == 0) { if (err) pchie_err_set(err, "art: nothing to undo"); return false; }
    pchie_bytebuf pb; pchie_bytes_init(&pb);
    pchie_bytes_put_u8(&pb, PCHIE_ART_EV_UNDO);
    pchie_bytes_put_u32be(&pb, (uint32_t)(s->n_ops - 1));
    const bool ok = seal_art(s, &pb);
    pchie_bytes_free(&pb);
    if (!ok) { if (err) pchie_err_set(err, "art: journal seal failed for the undo"); return false; }
    s->redo[s->n_redo++] = s->ops[--s->n_ops];
    replay(s);
    return true;
}
bool pchie_art_redo(pchie_art_studio *s, pchie_err *err) {
    if (!s || !s->has_canvas || s->n_redo == 0) { if (err) pchie_err_set(err, "art: nothing to redo"); return false; }
    pchie_bytebuf pb; pchie_bytes_init(&pb);
    pchie_bytes_put_u8(&pb, PCHIE_ART_EV_REDO);
    pchie_bytes_put_u32be(&pb, (uint32_t)(s->n_ops + 1));
    const bool ok = seal_art(s, &pb);
    pchie_bytes_free(&pb);
    if (!ok) { if (err) pchie_err_set(err, "art: journal seal failed for the redo"); return false; }
    s->ops[s->n_ops++] = s->redo[--s->n_redo];
    replay(s);
    return true;
}

/* ---- canonical bytes, hash, inspect ---- */
static bool ser_record_body(const pchie_artwork_record *rec, pchie_buf *out) {
    if (!pchie_buf_printf(out, "ARTWORK 1\nID %llu\nRESIDENT %zu\n", (unsigned long long)rec->id,
                          strlen(rec->resident_id)))
        return false;
    if (!pchie_buf_append(out, rec->resident_id, strlen(rec->resident_id))) return false;
    if (!pchie_buf_printf(out, "\nTITLE %zu\n", strlen(rec->title))) return false;
    if (!pchie_buf_append(out, rec->title, strlen(rec->title))) return false;
    if (!pchie_buf_printf(out, "\nCREATED %llu\nSIZE %d %d\nORIGIN %d\nREVISION %u\nPALETTE %d\n",
                          (unsigned long long)rec->created_ts, rec->width, rec->height, rec->origin,
                          (unsigned)rec->revision, rec->n_palette))
        return false;
    for (int i = 0; i < rec->n_palette; ++i)
        if (!pchie_buf_printf(out, "C %06x\n", (unsigned)(rec->palette[i] & 0xFFFFFF))) return false;
    if (!pchie_buf_printf(out, "OPS %zu\n", rec->n_ops)) return false;
    for (size_t i = 0; i < rec->n_ops; ++i) {
        const pchie_art_op *o = &rec->ops[i];
        if (!pchie_buf_printf(out, "OP %d %d %d %d %d %d %d %d\n", o->kind, o->color, o->x0, o->y0, o->x1,
                              o->y1, o->r, o->filled))
            return false;
    }
    return pchie_buf_append_str(out, "END\n");
}
bool pchie_art_record_serialize(const pchie_artwork_record *rec, pchie_buf *out) {
    if (!rec || !out) return false;
    return ser_record_body(rec, out);
}
static void canvas_as_record(const pchie_art_studio *s, pchie_artwork_record *rec) {
    memset(rec, 0, sizeof *rec);
    rec->width = s->w; rec->height = s->h;
    rec->n_palette = s->n_palette;
    memcpy(rec->palette, s->palette, sizeof rec->palette);
    rec->n_ops = s->n_ops;
    memcpy(rec->ops, s->ops, sizeof rec->ops);
}
/* The content hash covers exactly the artwork content: dimensions,
 * palette and the ordered ops. Metadata (title, resident, timestamps)
 * is identity, not content, so a canvas and the record saved from it
 * hash identically, and replay can verify content alone. */
static bool ser_content(pchie_buf *out, int w, int h, const uint32_t *palette, int n_palette,
                        const pchie_art_op *ops, size_t n_ops) {
    if (!pchie_buf_printf(out, "ARTCONTENT 1\nSIZE %d %d\nPALETTE %d\n", w, h, n_palette)) return false;
    for (int i = 0; i < n_palette; ++i)
        if (!pchie_buf_printf(out, "C %06x\n", (unsigned)(palette[i] & 0xFFFFFF))) return false;
    if (!pchie_buf_printf(out, "OPS %zu\n", n_ops)) return false;
    for (size_t i = 0; i < n_ops; ++i) {
        const pchie_art_op *o = &ops[i];
        if (!pchie_buf_printf(out, "OP %d %d %d %d %d %d %d %d\n", o->kind, o->color, o->x0, o->y0, o->x1,
                              o->y1, o->r, o->filled))
            return false;
    }
    return pchie_buf_append_str(out, "END\n");
}
void pchie_art_record_hash(const pchie_artwork_record *rec, uint8_t out[32]) {
    pchie_buf b; pchie_buf_init(&b);
    if (rec) ser_content(&b, rec->width, rec->height, rec->palette, rec->n_palette, rec->ops, rec->n_ops);
    pchie_sha256(b.data, b.len, out);
    pchie_buf_free(&b);
}
bool pchie_art_canvas_hash(const pchie_art_studio *s, uint8_t out[32]) {
    if (!s || !s->has_canvas || !out) return false;
    pchie_buf b; pchie_buf_init(&b);
    ser_content(&b, s->w, s->h, s->palette, s->n_palette, s->ops, s->n_ops);
    pchie_sha256(b.data, b.len, out);
    pchie_buf_free(&b);
    return true;
}

bool pchie_art_inspect(const pchie_art_studio *s, pchie_buf *out, pchie_err *err) {
    if (!s || !s->has_canvas) { if (err) pchie_err_set(err, "art: no canvas to inspect"); return false; }
    if (!out) { if (err) pchie_err_set(err, "art: no inspection buffer"); return false; }
    if (!pchie_buf_append_str(out, "INSPECT SYMBOLIC 1\n")) return false;
    if (!pchie_buf_printf(out, "SIZE %d %d\nPALETTE %d\n", s->w, s->h, s->n_palette)) return false;
    for (int i = 0; i < s->n_palette; ++i)
        if (!pchie_buf_printf(out, "C %d %06x\n", i, (unsigned)(s->palette[i] & 0xFFFFFF))) return false;
    for (int y = 0; y < s->h; ++y) { /* per-row color runs: x:len:color */
        if (!pchie_buf_printf(out, "ROW %d", y)) return false;
        int x = 0;
        while (x < s->w) {
            const uint8_t c = s->px[y * s->w + x];
            int len = 1;
            while (x + len < s->w && s->px[y * s->w + x + len] == c) ++len;
            if (!pchie_buf_printf(out, " %d:%d:%d", x, len, c)) return false;
            x += len;
        }
        if (!pchie_buf_append_str(out, "\n")) return false;
    }
    if (!pchie_buf_printf(out, "OPS %zu\n", s->n_ops)) return false;
    for (size_t i = 0; i < s->n_ops; ++i) {
        const pchie_art_op *o = &s->ops[i];
        if (o->kind == PCHIE_ART_OP_SELECT) continue;
        if (!pchie_buf_printf(out, "SHAPE %s %d %d %d %d %d %d %d\n", pchie_art_op_name(o->kind), o->color,
                              o->x0, o->y0, o->x1, o->y1, o->r, o->filled))
            return false;
    }
    return pchie_buf_append_str(out, "END\n");
}

/* ---- records: save, name, gallery, archive, replay ---- */
static pchie_artwork_record *find_record(pchie_art_studio *s, uint64_t id) {
    for (size_t i = 0; i < s->n_records; ++i)
        if (s->records[i].id == id) return &s->records[i];
    return NULL;
}
static bool seal_save(pchie_art_studio *s, const pchie_artwork_record *rec) {
    pchie_bytebuf pb; pchie_bytes_init(&pb);
    pchie_bytes_put_u8(&pb, PCHIE_ART_EV_SAVE);
    pchie_bytes_put_u64be(&pb, rec->id);
    pchie_bytes_put(&pb, rec->content_hash, 32);
    pchie_bytes_put_u8(&pb, (uint8_t)rec->origin);
    pchie_bytes_put_lp(&pb, rec->title);
    const bool ok = seal_art(s, &pb);
    pchie_bytes_free(&pb);
    return ok;
}
bool pchie_art_save(pchie_art_studio *s, const char *resident_id, const char *title, const char *description,
                    int origin, uint64_t created_ts, uint64_t *id_out, pchie_err *err) {
    if (!s || !s->has_canvas) { if (err) pchie_err_set(err, "art: no canvas to save"); return false; }
    if (!resident_id || !*resident_id) { if (err) pchie_err_set(err, "art: a resident id is required"); return false; }
    if (origin < 0 || origin >= PCHIE_ART_ORIGIN_COUNT) { if (err) pchie_err_set(err, "art: origin out of range"); return false; }
    if (s->n_records >= PCHIE_ART_MAX_RECORDS) { if (err) pchie_err_set(err, "art: the artwork store is full"); return false; }
    pchie_artwork_record *rec = &s->records[s->n_records];
    memset(rec, 0, sizeof *rec);
    rec->id = s->next_id;
    snprintf(rec->resident_id, sizeof rec->resident_id, "%s", resident_id);
    snprintf(rec->title, sizeof rec->title, "%s", title ? title : "");
    if (description) snprintf(rec->description, sizeof rec->description, "%s", description);
    rec->created_ts = created_ts;
    rec->origin = origin;
    rec->revision = 1;
    canvas_as_record(s, rec);
    rec->id = s->next_id; /* canvas_as_record zeroed it */
    snprintf(rec->resident_id, sizeof rec->resident_id, "%s", resident_id);
    snprintf(rec->title, sizeof rec->title, "%s", title ? title : "");
    if (description) snprintf(rec->description, sizeof rec->description, "%s", description);
    rec->created_ts = created_ts;
    rec->origin = origin;
    rec->revision = 1;
    pchie_art_record_hash(rec, rec->content_hash);
    if (!seal_save(s, rec)) { if (err) pchie_err_set(err, "art: journal seal failed for the save"); return false; }
    ++s->n_records;
    s->next_id++;
    if (id_out) *id_out = rec->id;
    return true;
}
bool pchie_art_name(pchie_art_studio *s, uint64_t id, const char *title, pchie_err *err) {
    if (!s) { if (err) pchie_err_set(err, "art: no studio"); return false; }
    pchie_artwork_record *rec = find_record(s, id);
    if (!rec) { if (err) pchie_err_set(err, "art: no artwork with that id"); return false; }
    if (!title) { if (err) pchie_err_set(err, "art: a title is required"); return false; }
    char old[PCHIE_ART_TITLE_CAP];
    snprintf(old, sizeof old, "%s", rec->title);
    snprintf(rec->title, sizeof rec->title, "%s", title);
    rec->revision++;
    pchie_art_record_hash(rec, rec->content_hash);
    if (!seal_save(s, rec)) {
        snprintf(rec->title, sizeof rec->title, "%s", old);
        rec->revision--;
        pchie_art_record_hash(rec, rec->content_hash);
        if (err) pchie_err_set(err, "art: journal seal failed for the naming");
        return false;
    }
    return true;
}
size_t pchie_art_record_count(const pchie_art_studio *s) { return s ? s->n_records : 0; }
const pchie_artwork_record *pchie_art_record_at(const pchie_art_studio *s, size_t i) {
    return s && i < s->n_records ? &s->records[i] : NULL;
}
const pchie_artwork_record *pchie_art_record_by_id(const pchie_art_studio *s, uint64_t id) {
    if (!s) return NULL;
    for (size_t i = 0; i < s->n_records; ++i)
        if (s->records[i].id == id) return &s->records[i];
    return NULL;
}
bool pchie_art_display(pchie_art_studio *s, uint64_t id, int slot, pchie_err *err) {
    if (!s) { if (err) pchie_err_set(err, "art: no studio"); return false; }
    if (slot < 1 || slot > PCHIE_ART_SLOTS) { if (err) pchie_err_set(err, "art: display slot out of range (1..15)"); return false; }
    pchie_artwork_record *rec = find_record(s, id);
    if (!rec) { if (err) pchie_err_set(err, "art: no artwork with that id"); return false; }
    if (rec->archived) { if (err) pchie_err_set(err, "art: an archived artwork cannot be displayed"); return false; }
    if (s->slots[slot - 1] != 0) { if (err) pchie_err_set(err, "art: that display slot is occupied; remove first"); return false; }
    if (rec->display_slot != 0) { if (err) pchie_err_set(err, "art: that artwork is already displayed"); return false; }
    pchie_bytebuf pb; pchie_bytes_init(&pb);
    pchie_bytes_put_u8(&pb, PCHIE_ART_EV_DISPLAY);
    pchie_bytes_put_u64be(&pb, id);
    pchie_bytes_put_u8(&pb, (uint8_t)slot);
    const bool ok = seal_art(s, &pb);
    pchie_bytes_free(&pb);
    if (!ok) { if (err) pchie_err_set(err, "art: journal seal failed for the display"); return false; }
    s->slots[slot - 1] = id;
    rec->display_slot = slot;
    return true;
}
bool pchie_art_remove_display(pchie_art_studio *s, int slot, pchie_err *err) {
    if (!s) { if (err) pchie_err_set(err, "art: no studio"); return false; }
    if (slot < 1 || slot > PCHIE_ART_SLOTS) { if (err) pchie_err_set(err, "art: display slot out of range (1..15)"); return false; }
    const uint64_t id = s->slots[slot - 1];
    if (id == 0) { if (err) pchie_err_set(err, "art: that display slot is already empty"); return false; }
    pchie_bytebuf pb; pchie_bytes_init(&pb);
    pchie_bytes_put_u8(&pb, PCHIE_ART_EV_REMOVE);
    pchie_bytes_put_u64be(&pb, id);
    pchie_bytes_put_u8(&pb, (uint8_t)slot);
    const bool ok = seal_art(s, &pb);
    pchie_bytes_free(&pb);
    if (!ok) { if (err) pchie_err_set(err, "art: journal seal failed for the removal"); return false; }
    s->slots[slot - 1] = 0;
    pchie_artwork_record *rec = find_record(s, id);
    if (rec) rec->display_slot = 0;
    return true;
}
bool pchie_art_archive(pchie_art_studio *s, uint64_t id, pchie_err *err) {
    if (!s) { if (err) pchie_err_set(err, "art: no studio"); return false; }
    pchie_artwork_record *rec = find_record(s, id);
    if (!rec) { if (err) pchie_err_set(err, "art: no artwork with that id"); return false; }
    if (rec->archived) { if (err) pchie_err_set(err, "art: that artwork is already archived"); return false; }
    pchie_bytebuf pb; pchie_bytes_init(&pb);
    pchie_bytes_put_u8(&pb, PCHIE_ART_EV_ARCHIVE);
    pchie_bytes_put_u64be(&pb, id);
    const bool ok = seal_art(s, &pb);
    pchie_bytes_free(&pb);
    if (!ok) { if (err) pchie_err_set(err, "art: journal seal failed for the archive"); return false; }
    if (rec->display_slot >= 1 && rec->display_slot <= PCHIE_ART_SLOTS) s->slots[rec->display_slot - 1] = 0;
    rec->display_slot = 0;
    rec->archived = true;
    return true;
}
uint64_t pchie_art_slot_artwork(const pchie_art_studio *s, int slot) {
    return s && slot >= 1 && slot <= PCHIE_ART_SLOTS ? s->slots[slot - 1] : 0;
}
bool pchie_art_replay(pchie_art_studio *s, uint64_t id, bool *hash_matches, pchie_err *err) {
    if (!s) { if (err) pchie_err_set(err, "art: no studio"); return false; }
    const pchie_artwork_record *rec = pchie_art_record_by_id(s, id);
    if (!rec) { if (err) pchie_err_set(err, "art: no artwork with that id"); return false; }
    /* Copy the record first: create replaces the active canvas, and the
     * record store itself is untouched by a replay. */
    pchie_artwork_record *copy = malloc(sizeof *copy);
    if (!copy) { if (err) pchie_err_set(err, "art: out of memory (replay)"); return false; }
    *copy = *rec;
    if (!pchie_art_create(s, copy->width, copy->height, copy->palette, copy->n_palette, err)) { free(copy); return false; }
    for (size_t i = 0; i < copy->n_ops; ++i) s->ops[s->n_ops++] = copy->ops[i];
    replay(s);
    uint8_t h[32];
    const bool ok = pchie_art_canvas_hash(s, h);
    if (hash_matches) *hash_matches = ok && memcmp(h, copy->content_hash, 32) == 0;
    free(copy);
    return ok;
}
