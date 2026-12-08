/* tpw_adapter.c - see tpw_adapter.h. */
#include "tpw_adapter.h"
#include "pchie_c/common.h"
#include <stdlib.h>
#include <string.h>
#include <stdio.h>

#include "plusone/u_dec.h"   /* UDEC family reader (flag 32) */
#include "plusone/u_pack.h"  /* uniform family reader (flag 8) */

typedef struct {
    int side;
    tpw_binding b;
    unsigned resets;   /* swap / load_pack context resets (P5 duty bookkeeping) */
} tpw_interp;

static const char *tpw_name(const void *self) {
    const tpw_interp *t = (const tpw_interp *)self;
    return t && t->side == 1 ? "ntse-wasm (right)" : "ntse-wasm (left)";
}

static bool tpw_swap(void *self, pchie_err *err) {
    tpw_interp *t = (tpw_interp *)self;
    (void)err;
    if (!t) return false;
    t->resets++;   /* the forward pass will drop its KV here; nothing else exists yet */
    return true;
}

static bool tpw_interpret(void *self, const pchie_rec_feed *feed, pchie_rec_reading *out, pchie_err *err) {
    tpw_interp *t = (tpw_interp *)self;
    (void)feed; (void)out;
    if (!t || !t->b.bound) {
        pchie_err_set(err, "ntse-wasm: no pack is bound to this hemisphere");
        return false;
    }
    pchie_err_set(err, "ntse-wasm: the transformer forward pass is not ported to wasm yet; "
                       "decode and DTC are in, generation is the next milestone");
    return false;
}

static bool tpw_load_pack(void *self, const char *pack_path, pchie_err *err) {
    tpw_interp *t = (tpw_interp *)self;
    if (!t || !pack_path) { pchie_err_set(err, "ntse-wasm: bad load_pack call"); return false; }
    char why[512];
    /* Verify first, with the family's own reader; commit only on success. */
    ud_pack U;
    if (ud_open(&U, pack_path, why, sizeof why) == 0) {
        tpw_binding nb;
        memset(&nb, 0, sizeof nb);
        nb.bound = 1; nb.family = 32; nb.bits = U.bits; nb.gen = U.gen;
        snprintf(nb.pack, sizeof nb.pack, "%s", pack_path);
        ud_close(&U);
        t->b = nb;
        t->resets++;   /* P5: the rebind resets the context */
        return true;
    }
    up_pack P;
    if (up_open(&P, pack_path, why, sizeof why) == 0) {
        tpw_binding nb;
        memset(&nb, 0, sizeof nb);
        nb.bound = 1; nb.family = 8; nb.bits = P.bits; nb.gen = P.gen;
        snprintf(nb.pack, sizeof nb.pack, "%s", pack_path);
        /* up_pack has no close helper in the header; its tensor table is one calloc */
        free(P.t);
        t->b = nb;
        t->resets++;
        return true;
    }
    pchie_err_set(err, "ntse-wasm: %s", why);
    return false;
}

static void tpw_destroy(void *self) { free(self); }

static const pchie_rec_interp_ops tpw_interp_ops = {
    .swap = tpw_swap,
    .interpret = tpw_interpret,
    .interpret_sample = NULL,   /* does not take pillar samples yet */
    .name = tpw_name,
    .destroy = tpw_destroy,
    .load_pack = tpw_load_pack,
};

pchie_rec_interpreter tpw_interpreter_new(int side) {
    tpw_interp *t = (tpw_interp *)calloc(1, sizeof *t);
    t->side = side;
    pchie_rec_interpreter it;
    it.ops = &tpw_interp_ops;
    it.self = t;
    return it;
}

bool tpw_interpreter_binding(const pchie_rec_interpreter *it, tpw_binding *out) {
    if (!it || !it->self || !out) return false;
    *out = ((const tpw_interp *)it->self)->b;
    return true;
}

/* ---- placeholder metacognate ---- */
typedef struct { int dummy; } tpw_meta;

static bool tpw_compose(void *self, const char *query, const pchie_rec_reading *left,
                        const pchie_rec_reading *right, pchie_buf *answer, pchie_err *err) {
    (void)self; (void)query; (void)err;
    /* Deterministic join of the two readings. A placeholder: the real main
     * model composes behind this same ops table when it is ported. */
    bool ok = true;
    if (left && left->text.len) ok = pchie_buf_append(answer, left->text.data, left->text.len) && ok;
    if (left && left->text.len && right && right->text.len) ok = pchie_buf_append_str(answer, "\n") && ok;
    if (right && right->text.len) ok = pchie_buf_append(answer, right->text.data, right->text.len) && ok;
    return ok;
}
static const char *tpw_meta_name(const void *self) { (void)self; return "tpw-compose (placeholder)"; }
static void tpw_meta_destroy(void *self) { free(self); }
static const pchie_metacognate_ops tpw_meta_ops = {
    .compose = tpw_compose,
    .name = tpw_meta_name,
    .destroy = tpw_meta_destroy,
};

pchie_metacognate tpw_metacognate_new(void) {
    tpw_meta *m = (tpw_meta *)calloc(1, sizeof *m);
    pchie_metacognate meta;
    meta.ops = &tpw_meta_ops;
    meta.self = m;
    return meta;
}
