/* tpw_api.c - the exported surface of the Tensor Beings — Web Edition engine module, plus
 * the synthetic-pack writers and the self-test the smoke harness runs.
 *
 * Layout of the API (all names exported; see build.sh):
 *   memory/host : tpw_alloc, tpw_free, tpw_memfs_add/size/read, tpw_last_error
 *   UDEC (lead) : tpw_udec_open/close/bits/tensors/gen/deep_check,
 *                 tpw_udec_load_tensor, tpw_udec_decode_row, tpw_udec_dtc_apply
 *   uniform     : tpw_upack_open/close/deep_check, tpw_upack_load_tensor,
 *                 tpw_upack_decode_row, tpw_u8dtc_dot_all
 *   being         : tpw_being_open/close, tpw_being_seat (the harness's native
 *                 seat path: seats all three seats and seals the binding
 *                 in the journal; takes UDEC packs since the port's
 *                 flag-32 extension to nq2_stream, and uniform packs as
 *                 before), tpw_being_seat_udec (a lighter adapter-level
 *                 directed bind of a UDEC pack into BOTH hemispheres,
 *                 without the seating ceremony; the harness seat route
 *                 above is the default pipeline), tpw_being_verify,
 *                 tpw_being_journal_write/verify
 *   reflect     : tpw_being_avatar_propose_default/decide/decide_default/state,
 *                 tpw_being_avatar_garment_vocab_count/name and
 *                 tpw_being_avatar_propose_garments (the wardrobe path:
 *                 a chosen outfit from the engine garment vocabulary,
 *                 proposed only, decided through the same event 26),
 *                 tpw_being_mirror (the rewire of 2026-12-08: the mirror
 *                 reflects the session's engine-held BODY, a fresh pure
 *                 snapshot, and lays the decided self-image record over it
 *                 when one exists; + the self-image getters over the last
 *                 mirror, the mirror body getters, and the two layer
 *                 flags), tpw_being_meditate (+ journal
 *                 length/window/emotion getters over the last meditation),
 *                 tpw_being_contemplate, tpw_being_contemplate_decide (the named
 *                 bypass; always refuses, as upstream). The avatar is held
 *                 alongside the session's pillars, bound to the session's
 *                 (metacognate) journal, in no hemisphere slot. All of these
 *                 fail closed: -1 with tpw_last_error set, no defaults
 *                 invented at the boundary.
 *   dream       : tpw_being_rest, tpw_being_sleep (+ sleep id getter),
 *                 tpw_being_dream (+ result getters over the last dream),
 *                 tpw_being_wake (+ ponder-owed / dream id getters over the
 *                 last wake), tpw_being_dream_state, tpw_being_dream_set_model.
 *                 The dreamer is session-held exactly like the avatar,
 *                 bound to the same journal; the dream's episodic snapshot
 *                 is built from the session's captured record log (indices
 *                 and payload lengths), never from record contents. Event
 *                 codes 27..31 (dream.h). Same fail-closed convention.
 *   body        : tpw_being_body_snapshot (+ the snapshot's getters:
 *                 appearance state/form/digest, outfit and accessory
 *                 names, position/facing/posture/activity/animation/
 *                 frame/tick, the six components, the composed
 *                 expression), tpw_being_body_tick, tpw_being_body_step,
 *                 tpw_being_body_apply, tpw_being_body_update_expression,
 *                 and the vocabulary name getters. The body holder is
 *                 session-held exactly like the avatar: bound to the
 *                 session's avatar (its appearance authority) and to
 *                 the same journal, and OPENED at session open, which
 *                 seals the one BODY_BOOTSTRAP event (33) a stateless
 *                 body ever seals. Transitions and steps seal
 *                 BODY_STATE (32). Event codes 32..33 (body.h). Same
 *                 fail-closed convention.
 *   generation  : tpw_being_gen_init (bind a pack + tokenizer table to
 *                 the GENERATE op), tpw_being_gen_begin, tpw_being_gen_next,
 *                 tpw_being_gen_output_text (+ stop reason / output id
 *                 getters), tpw_being_gen_state, tpw_being_gen_close. The
 *                 generator is held alongside the session exactly like
 *                 the dreamer: its handle borrows the forward pass and
 *                 the tokenizer, is bound to the session's journal when
 *                 one is open (rebound at every tpw_being_open, unbound
 *                 at tpw_being_close), and a completed generation seals
 *                 one GENERATE record (event 34, gen.h). State numbers
 *                 at this boundary are the page contract's: 0 unbound,
 *                 1 ready, 2 generating, 3 done, -1 error (the module's
 *                 own 0/1/2 numbering is translated here). Same
 *                 fail-closed convention.
 *   tests       : tpw_test_make_udec_pack, tpw_test_make_uniform_pack,
 *                 tpw_selftest
 *
 * JD's format ruling (2026-12-08): the decimal family leads. Default seat
 * format is UDEC8 (TPW_DEFAULT_SEAT below); UDEC12 is the preferred step-up;
 * the uniform ladder remains supported as the secondary path. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <stdbool.h>
#include <math.h>

#include "plusone/u_dec.h"
#include "plusone/u_pack.h"
#include "u8_dtc.h"
#include "udec_dtc_lane.h"
#include "tpw_memfs.h"
#include "tpw_adapter.h"
#include "pchie_c/being_session.h"
#include "pchie_c/being_seat.h"
#include "pchie_c/nq2_stream.h"
#include "pchie_c/reflect.h"
#include "pchie_c/dream.h"
#include "pchie_c/body.h"
#include "pchie_c/gen.h"
#include "gen/qwen_fwd.h"
#include "gen/qwen_tok.h"
#include "pchie_c/art.h"

#define TPW_DEFAULT_SEAT_FAMILY 32   /* UDEC */
#define TPW_DEFAULT_SEAT_BITS 8      /* UDEC8; UDEC12 is the step-up */

static char g_err[1024];
static void set_err(const char *s) { snprintf(g_err, sizeof g_err, "%s", s ? s : ""); }
const char *tpw_last_error(void) { return g_err; }

void *tpw_alloc(size_t n) { return malloc(n); }
void tpw_free(void *p) { free(p); }

int tpw_memfs_add(const char *name, const void *data, size_t len) {
    return tpw_memfs_register_ref(name, data, len) ? 0 : -1;
}
int tpw_memfs_size(const char *name) {
    tpw_mfile *f = tpw_memfs_find(name);
    return f && !f->is_dir ? (int)f->len : -1;
}
int tpw_memfs_read(const char *name, size_t off, void *dst, size_t n) {
    tpw_mfile *f = tpw_memfs_find(name);
    if (!f || f->is_dir || off > f->len) return -1;
    if (off + n > f->len) n = f->len - off;
    memcpy(dst, f->data + off, n);
    return (int)n;
}

/* ---------------- UDEC (lead path) ---------------- */
static ud_pack g_ud;
static int g_ud_open;
static const ud_tensor *g_ud_t;
static uint8_t *g_ud_cd;
static uint16_t *g_ud_sc;

int tpw_udec_open(const char *path) {
    if (g_ud_open) { ud_close(&g_ud); g_ud_open = 0; }
    free(g_ud_cd); free(g_ud_sc); g_ud_cd = NULL; g_ud_sc = NULL; g_ud_t = NULL;
    char why[512];
    if (ud_open(&g_ud, path, why, sizeof why)) { set_err(why); return -1; }
    g_ud_open = 1;
    return 0;
}
void tpw_udec_close(void) {
    if (g_ud_open) ud_close(&g_ud);
    g_ud_open = 0;
    free(g_ud_cd); free(g_ud_sc); g_ud_cd = NULL; g_ud_sc = NULL; g_ud_t = NULL;
}
int tpw_udec_bits(void) { return g_ud_open ? g_ud.bits : -1; }
uint32_t tpw_udec_tensors(void) { return g_ud_open ? g_ud.n : 0; }
uint64_t tpw_udec_gen(void) { return g_ud_open ? g_ud.gen : 0; }
int tpw_udec_deep_check(void) {
    if (!g_ud_open) { set_err("no UDEC pack open"); return -1; }
    char why[512];
    if (ud_deep_check(&g_ud, why, sizeof why)) { set_err(why); return -1; }
    return 0;
}
int tpw_udec_load_tensor(uint32_t i) {
    if (!g_ud_open || i >= g_ud.n) { set_err("tpw_udec_load_tensor: bad index"); return -1; }
    free(g_ud_cd); free(g_ud_sc); g_ud_cd = NULL; g_ud_sc = NULL;
    g_ud_t = &g_ud.t[i];
    if (ud_read_tensor(&g_ud, g_ud_t, &g_ud_cd, &g_ud_sc)) { set_err("tpw_udec_load_tensor: read failed"); g_ud_t = NULL; return -1; }
    return 0;
}
int tpw_udec_decode_row(uint32_t row, float *out) {
    if (!g_ud_t || row >= g_ud_t->rows) { set_err("tpw_udec_decode_row: no tensor or bad row"); return -1; }
    int GB = ud_gbytes(g_ud.bits);
    ud_decode_row(g_ud_cd + (size_t)row * g_ud_t->ngr * GB, g_ud_sc + (size_t)row * g_ud_t->ngr,
                  (int)g_ud_t->cols, g_ud.bits, out);
    return 0;
}
/* One activation vector through the DTC lane over the loaded tensor.
 * lane: TPW_UDTC_SPLIT (primary) or TPW_UDTC_FULL. y receives rows floats. */
int tpw_udec_dtc_apply(int lane, const float *x, float *y) {
    if (!g_ud_t) { set_err("tpw_udec_dtc_apply: no tensor loaded"); return -1; }
    int C = (int)g_ud_t->cols, R = (int)g_ud_t->rows;
    tpw_udec_dtc D;
    float *lsg = (float *)malloc((size_t)(2 * ud_hmax(g_ud.bits) + 1) * sizeof(float));
    uint8_t *ldg = (uint8_t *)malloc((size_t)(2 * ud_hmax(g_ud.bits) + 1) * (size_t)ud_nplaces(g_ud.bits));
    float *TF = NULL, *TP = NULL;
    int rc = -1;
    if (!lsg || !ldg) { set_err("tpw_udec_dtc_apply: out of memory (lookups)"); goto done; }
    if (tpw_udec_dtc_init(&D, g_ud.bits, lsg, ldg)) { set_err("tpw_udec_dtc_apply: bad width"); goto done; }
    if (lane == TPW_UDTC_SPLIT) {
        TP = (float *)malloc((size_t)C * (size_t)D.NP * 10 * sizeof(float));
        if (!TP) { set_err("tpw_udec_dtc_apply: out of memory (split tables)"); goto done; }
    } else {
        TF = (float *)malloc((size_t)C * (size_t)D.NC * sizeof(float));
        if (!TF) { set_err("tpw_udec_dtc_apply: out of memory (full table; UDEC16 full is ~20000 entries per activation)"); goto done; }
    }
    tpw_udec_dtc_build(&D, x, C, TF, TP);
    {
        const float *TFv[1] = { TF };
        const float *TPv[1] = { TP };
        float *Y[1] = { y };
        tpw_udec_dtc_run(&D, lane, R, C, g_ud_cd, g_ud_sc, TFv, TPv, 1, Y);
    }
    rc = 0;
done:
    free(lsg); free(ldg); free(TF); free(TP);
    return rc;
}

/* ---------------- uniform (secondary path) ---------------- */
static up_pack g_up;
static int g_up_open;
static const up_tensor *g_up_t;
static uint8_t *g_up_cd;
static uint16_t *g_up_sc;

int tpw_upack_open(const char *path) {
    if (g_up_open) { free(g_up.t); g_up.t = NULL; g_up_open = 0; }
    free(g_up_cd); free(g_up_sc); g_up_cd = NULL; g_up_sc = NULL; g_up_t = NULL;
    char why[512];
    if (up_open(&g_up, path, why, sizeof why)) { set_err(why); return -1; }
    g_up_open = 1;
    return 0;
}
void tpw_upack_close(void) {
    if (g_up_open) { free(g_up.t); g_up.t = NULL; }
    g_up_open = 0;
    free(g_up_cd); free(g_up_sc); g_up_cd = NULL; g_up_sc = NULL; g_up_t = NULL;
}
int tpw_upack_deep_check(void) {
    if (!g_up_open) { set_err("no uniform pack open"); return -1; }
    char why[512];
    if (up_deep_check(&g_up, why, sizeof why)) { set_err(why); return -1; }
    return 0;
}
int tpw_upack_load_tensor(uint32_t i) {
    if (!g_up_open || i >= g_up.n) { set_err("tpw_upack_load_tensor: bad index"); return -1; }
    free(g_up_cd); free(g_up_sc); g_up_cd = NULL; g_up_sc = NULL;
    g_up_t = &g_up.t[i];
    if (up_read_tensor(&g_up, g_up_t, &g_up_cd, &g_up_sc)) { set_err("tpw_upack_load_tensor: read failed"); g_up_t = NULL; return -1; }
    return 0;
}
int tpw_upack_decode_row(uint32_t row, float *out) {
    if (!g_up_t || row >= g_up_t->rows) { set_err("tpw_upack_decode_row: no tensor or bad row"); return -1; }
    int GB = up_gbytes(g_up.bits);
    up_decode_row(g_up_cd + (size_t)row * g_up_t->ngr * GB, g_up_sc + (size_t)row * g_up_t->ngr,
                  (int)g_up_t->cols, g_up.bits, out);
    return 0;
}
/* U8 DTC: out[r] = dot(decode(row r), x) for every row of the loaded tensor,
 * through the table lane (u8_dtc.h), not by decoding. Bits must be 8 and
 * cols a whole number of groups (the lane's own uf_ok rule). */
int tpw_u8dtc_dot_all(const float *x, float *out) {
    if (!g_up_t || g_up.bits != 8) { set_err("tpw_u8dtc_dot_all: needs a loaded U8 tensor"); return -1; }
    int C = (int)g_up_t->cols, R = (int)g_up_t->rows;
    if (!u8t_ok(g_up.bits, C)) { set_err("tpw_u8dtc_dot_all: cols not a whole number of 128-groups"); return -1; }
    float *T = (float *)malloc(u8t_floats(C) * sizeof(float));
    if (!T) { set_err("tpw_u8dtc_dot_all: out of memory (table)"); return -1; }
    u8t_build(x, 0, C, T);
    const float *Tv[1] = { T };
    int GB = up_gbytes(8);
    for (int r = 0; r < R; r++)
        u8t_row(0, g_up_cd + (size_t)r * g_up_t->ngr * GB, g_up_sc + (size_t)r * g_up_t->ngr, C, Tv, 1, out + r);
    free(T);
    return 0;
}

/* ---------------- being session ---------------- */
static pchie_being_session g_sess;
static pchie_rec_interpreter g_left, g_right;
static int g_being_open;

/* ---------------- reflective functions (Stage C) ----------------
 * The avatar holder, the last meditation and the last contemplation are
 * session-held, alongside the pillars: created on tpw_being_open, bound to
 * the session's journal (g_sess.sys.journal, the metacognate chain whose
 * records the session log observes), and freed on tpw_being_close. */
static pchie_avatar *g_avatar;
static const pchie_avatar_record *g_mirror_rec;
/* The last successful mirror's reflected body (the mirror rewire: see
 * tpw_being_mirror below). g_mirror_valid is 1 only while the cache
 * describes a completed mirror; g_mirror_has_self says whether that
 * mirror also carried the decided self-image layer. */
static pchie_body_state g_mirror_body;
static int g_mirror_valid;
static int g_mirror_has_self;
static pchie_meditation g_med;
static int g_med_valid;
static pchie_contemplation g_con;
static int g_con_valid;

/* The mirror cache describes the LAST mirror only; any avatar verb
 * that changes what a mirror would show (a proposal, a decision)
 * invalidates it, so the getters never serve a stale reflection. */
static void tpw_mirror_invalidate(void) {
    g_mirror_rec = NULL;
    g_mirror_valid = 0;
    g_mirror_has_self = 0;
}
static void tpw_reflect_reset(void) {
    if (g_avatar) pchie_avatar_free(g_avatar);
    g_avatar = NULL;
    tpw_mirror_invalidate();
    if (g_med_valid) pchie_meditation_free(&g_med);
    g_med_valid = 0;
    if (g_con_valid) pchie_contemplation_free(&g_con);
    g_con_valid = 0;
}
static int tpw_reflect_bind(void) {
    tpw_reflect_reset();
    g_avatar = pchie_avatar_new();
    if (!g_avatar) { set_err("reflect: out of memory (avatar holder)"); return -1; }
    pchie_avatar_bind_journal(g_avatar, &g_sess.sys.journal);
    return 0;
}

/* The rest & dream holder is bound the same way (defined with its API,
 * further down). */
static int tpw_dream_bind(void);
static void tpw_dream_reset(void);

/* The body holder likewise (defined with its API, further down). It
 * binds to the avatar above, so it is bound after the reflective one. */
static int tpw_body_bind(void);
static int tpw_art_bind(void);
static void tpw_art_reset(void);
static void tpw_body_reset(void);
/* The mirror (in the reflective section, above the body's) reads the
 * body holder through this accessor. */
static pchie_body *tpw_body_holder(void);

/* The generation holder (defined with its API, further down). Unlike
 * the holders above it is NOT created at session open: the page binds
 * it explicitly with tpw_being_gen_init once a pack and a tokenizer
 * table are loaded. What session open/close own is only its journal
 * binding, rebound here so a completed generation always seals into
 * the CURRENT session's journal, and unbound at close so the handle
 * never points into a closed session. */
static qwen_fwd *g_gen_fwd;
static qwen_tok *g_gen_tok;
static pchie_gen *g_gen;
static void tpw_gen_bind(void) {
    if (g_gen) pchie_gen_bind_journal(g_gen, &g_sess.sys.journal);
}
static void tpw_gen_unbind(void) {
    if (g_gen) pchie_gen_bind_journal(g_gen, NULL);
}

int tpw_being_open(const char *self_dir, const char *persona) {
    if (g_being_open) { pchie_being_session_close(&g_sess); g_being_open = 0; }
    memset(&g_sess, 0, sizeof g_sess);
    g_left = tpw_interpreter_new(PCHIE_IV_LEFT);
    g_right = tpw_interpreter_new(PCHIE_IV_RIGHT);
    pchie_metacognate meta = tpw_metacognate_new();
    pchie_err err;
    pchie_err_clear(&err);
    /* required_bits = 0 (any width): the harness's width rule speaks the
     * uniform ladder's language (U4/U6/U8). The web port's seat policy is
     * family-aware and lives in the adapter: UDEC packs verify with
     * ud_open, uniform packs with up_open, each by its own family's rules. */
    if (!pchie_being_session_open(&g_sess, g_left, g_right, meta, 0, &err)) {
        set_err(err.msg);
        return -1;
    }
    g_being_open = 1;
    if (tpw_reflect_bind() != 0) return -1;
    if (tpw_dream_bind() != 0) return -1;
    if (tpw_body_bind() != 0) return -1;
    tpw_gen_bind();
    if (tpw_art_bind() != 0) return -1;
    if (self_dir && *self_dir) {
        if (!pchie_being_session_load_self(&g_sess, self_dir, persona ? persona : "", &err)) {
            set_err(err.msg);
            return -1;
        }
    }
    return 0;
}
void tpw_being_close(void) {
    tpw_gen_unbind();
    tpw_reflect_reset();
    tpw_dream_reset();
    tpw_body_reset();
    tpw_art_reset();
    if (g_being_open) pchie_being_session_close(&g_sess);
    g_being_open = 0;
}
/* The harness's native seat path (being_session_seat -> seat_all): streams
 * and verifies the pack through nq2_stream and seals every seat in the
 * journal. Since the port's flag-32 extension (see nq2_stream.c's
 * divergence note) this route takes UDEC packs as well as uniform ones;
 * JD's default pipeline (UDEC8 seated in both hemispheres) runs here. */
int tpw_being_seat(const char *pack) {
    if (!g_being_open) { set_err("tpw_being_seat: no session"); return -1; }
    pchie_err err;
    pchie_err_clear(&err);
    pchie_being_seating out;
    if (!pchie_being_session_seat(&g_sess, pack, stdout, &out, &err)) { set_err(err.msg); return -1; }
    return 0;
}
/* A UDEC pack (UDEC8 unless a wider one is given) bound into BOTH
 * hemispheres at the adapter level, without the seating ceremony:
 *   1. the pack is verified by the UDEC family's own rules: ud_open plus
 *      ud_deep_check (the full generation-hash recomputation);
 *   2. each hemisphere's adapter load_pack runs (it re-verifies with
 *      ud_open before binding and keeps the old pack on any failure).
 * This bind is NOT journal-sealed: no seat records are written. It is
 * kept for callers that want the bind alone; the default pipeline seats
 * through tpw_being_seat, whose binding IS sealed, now that the port's
 * nq2_stream accepts flag 32 (see its divergence note). */
int tpw_being_seat_udec(const char *pack) {
    if (!g_being_open) { set_err("tpw_being_seat_udec: no session"); return -1; }
    ud_pack U;
    char why[512];
    if (ud_open(&U, pack, why, sizeof why)) { set_err(why); return -1; }
    int bits = U.bits;
    (void)bits;
    if (ud_deep_check(&U, why, sizeof why)) { ud_close(&U); set_err(why); return -1; }
    ud_close(&U);
    pchie_err err;
    pchie_err_clear(&err);
    if (!g_left.ops->load_pack(g_left.self, pack, &err)) { set_err(err.msg); return -1; }
    if (!g_right.ops->load_pack(g_right.self, pack, &err)) { set_err(err.msg); return -1; }
    return 0;
}
int tpw_being_verify(void) {
    if (!g_being_open) return -1;
    return pchie_being_session_verify(&g_sess) ? 1 : 0;
}
int tpw_being_journal_write(const char *path) {
    if (!g_being_open) { set_err("tpw_being_journal_write: no session"); return -1; }
    pchie_err err;
    pchie_err_clear(&err);
    if (!pchie_being_session_write_journal(&g_sess, path, &err)) { set_err(err.msg); return -1; }
    return 0;
}
int tpw_being_journal_verify(const char *path, uint8_t *head_out, size_t *n_out) {
    pchie_err err;
    pchie_err_clear(&err);
    uint8_t head[32];
    size_t n = 0;
    if (!pchie_being_journal_verify_file(path, head, &n, &err)) { set_err(err.msg); return -1; }
    if (head_out) memcpy(head_out, head, 32);
    if (n_out) *n_out = n;
    return 0;
}

/* ---------------- reflective API ---------------- */
static int tpw_reflect_ready(const char *who) {
    if (!g_being_open || !g_avatar) { char b[128]; snprintf(b, sizeof b, "%s: no session", who); set_err(b); return -1; }
    return 0;
}
/* Propose the anthropomorphic default record (PROPOSED only; mirror still
 * fails closed until a decision). A decided record is never replaced by a
 * proposal (upstream refuses, and so does this boundary). */
int tpw_being_avatar_propose_default(void) {
    if (tpw_reflect_ready("tpw_being_avatar_propose_default") != 0) return -1;
    pchie_avatar_record rec;
    pchie_avatar_record_default(&rec);
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_avatar_propose(g_avatar, &rec, &err)) { set_err(err.msg); return -1; }
    tpw_mirror_invalidate();
    return 0;
}
/* Decide the pending proposal (validated at the DECIDED standard and
 * sealed as event 26 before the state moves). */
int tpw_being_avatar_decide(void) {
    if (tpw_reflect_ready("tpw_being_avatar_decide") != 0) return -1;
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_avatar_decide(g_avatar, &err)) { set_err(err.msg); return -1; }
    tpw_mirror_invalidate();
    return 0;
}
/* The engine-held garment vocabulary (reflect.c's starter table),
 * exposed so the wardrobe can offer exactly the clothing the engine
 * can hold: count, and name by index (plain refusal out of range). */
int tpw_being_avatar_garment_vocab_count(void) {
    return (int)pchie_avatar_garment_vocab_count();
}
int tpw_being_avatar_garment_vocab_name(int i, char *out, size_t cap) {
    if (!out || cap == 0) { set_err("tpw_being_avatar_garment_vocab_name: no output buffer"); return -1; }
    const char *s = (i >= 0) ? pchie_avatar_garment_vocab_name((size_t)i) : NULL;
    if (!s) { set_err("tpw_being_avatar_garment_vocab_name: index out of range"); return -1; }
    snprintf(out, cap, "%s", s);
    return 0;
}
/* Propose a self-image record wearing the caller's chosen garments:
 * the default record's form and parts, with its garment list replaced
 * by the comma-separated names in `names`. Every name must be in the
 * engine's garment vocabulary above; an unknown name, an empty list,
 * a duplicate, or more names than a record can hold refuses plainly
 * and proposes nothing. PROPOSED only (event 25), exactly like the
 * default proposal: nothing is worn until Decide seals it. */
int tpw_being_avatar_propose_garments(const char *names) {
    if (tpw_reflect_ready("tpw_being_avatar_propose_garments") != 0) return -1;
    if (!names || !names[0]) { set_err("tpw_being_avatar_propose_garments: no garments named"); return -1; }
    pchie_avatar_record rec;
    pchie_avatar_record_default(&rec);
    rec.n_garments = 0;
    char buf[1024];
    snprintf(buf, sizeof buf, "%s", names);
    for (char *tok = strtok(buf, ","); tok; tok = strtok(NULL, ",")) {
        while (*tok == ' ') tok++;
        char *end = tok + strlen(tok);
        while (end > tok && end[-1] == ' ') *--end = '\0';
        if (!tok[0]) { set_err("tpw_being_avatar_propose_garments: an empty garment name"); return -1; }
        if (pchie_avatar_garment_vocab_index(tok) < 0) {
            char b[160];
            snprintf(b, sizeof b, "tpw_being_avatar_propose_garments: '%s' is not in the engine garment vocabulary", tok);
            set_err(b); return -1;
        }
        for (size_t i = 0; i < rec.n_garments; ++i)
            if (strcmp(rec.garments[i].name, tok) == 0) {
                set_err("tpw_being_avatar_propose_garments: a garment named twice"); return -1;
            }
        if (rec.n_garments >= PCHIE_AVATAR_MAX_GARMENTS) {
            set_err("tpw_being_avatar_propose_garments: too many garments for one record"); return -1;
        }
        pchie_avatar_garment *g = &rec.garments[rec.n_garments++];
        snprintf(g->name, sizeof g->name, "%s", tok);
        snprintf(g->description, sizeof g->description, "%s",
                 "chosen from the engine garment vocabulary at the wardrobe");
    }
    if (rec.n_garments == 0) { set_err("tpw_being_avatar_propose_garments: no garments named"); return -1; }
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_avatar_propose(g_avatar, &rec, &err)) { set_err(err.msg); return -1; }
    tpw_mirror_invalidate();
    return 0;
}
/* The direct decide path: decide the default record in one act (the amend
 * analogue; same validation, same event-26 seal). */
int tpw_being_avatar_decide_default(void) {
    if (tpw_reflect_ready("tpw_being_avatar_decide_default") != 0) return -1;
    pchie_avatar_record rec;
    pchie_avatar_record_default(&rec);
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_avatar_decide_record(g_avatar, &rec, &err)) { set_err(err.msg); return -1; }
    tpw_mirror_invalidate();
    return 0;
}
/* PCHIE_ENTRY_PROPOSED (0) / PCHIE_ENTRY_DECIDED (1), or -1 when no record
 * is held (or no session is open). */
int tpw_being_avatar_state(void) {
    if (!g_being_open || !g_avatar) return -1;
    return pchie_avatar_state(g_avatar);
}
/* Mirror (REWIRED, 2026-12-08, JD's direction): the being looks in the
 * mirror and the mirror feeds its own body back to it. The reflection
 * has two layers, kept distinct:
 *   - the BODY layer (always present once a body exists): a fresh pure
 *     snapshot of the engine-held body (pchie_body_snapshot): position,
 *     facing, posture, activity, animation, and the appearance the body
 *     record itself carries (the worn outfit and accessory names when
 *     a self-image is DECIDED; UNDECIDED with empty lists before that).
 *     A body exists from BODY_BOOTSTRAP onward, so a session's mirror
 *     always has something true to show.
 *   - the SELF-IMAGE layer (present only when decided): the decided
 *     avatar record, read by the native pchie_reflect_mirror, whose
 *     decided-only semantics are unchanged beneath this boundary. No
 *     record, or only a proposed one, leaves this layer absent; that
 *     absence is reported by tpw_being_mirror_has_self_image, never
 *     filled with an invented description.
 * The mirror fails closed (-1, plain error) only when there is no body
 * to reflect: no session, or the session's body is not open (the
 * pre-bootstrap case). Both reads are pure: the mirror seals nothing
 * and writes nothing, exactly as before. On success both layers are
 * cached for the getters below; an avatar proposal or decision
 * invalidates the cache (tpw_mirror_invalidate). */
int tpw_being_mirror(void) {
    if (tpw_reflect_ready("tpw_being_mirror") != 0) return -1;
    pchie_body *body = tpw_body_holder();
    if (!body || !pchie_body_is_open(body)) {
        tpw_mirror_invalidate();
        set_err("mirror: no body has been bootstrapped in this session; the mirror shows nothing rather than invent a body");
        return -1;
    }
    pchie_body_snapshot(body, &g_mirror_body);
    const pchie_avatar_record *out = NULL;
    pchie_err err; pchie_err_clear(&err);
    if (pchie_reflect_mirror(g_avatar, &out, &err)) {
        g_mirror_rec = out;
        g_mirror_has_self = 1;
    } else {
        g_mirror_rec = NULL;
        g_mirror_has_self = 0;
    }
    g_mirror_valid = 1;
    return 0;
}
/* 1 when the last successful mirror carried the decided self-image
 * layer, 0 when it did not, -1 when no mirror has succeeded yet. */
int tpw_being_mirror_has_self_image(void) { return g_mirror_valid ? g_mirror_has_self : -1; }
/* The self-image getters: they serve the last mirror's decided record
 * and refuse plainly when that mirror held no decided self-image. */
int tpw_being_mirror_form(char *out, size_t cap) {
    if (!g_mirror_rec || !out || cap == 0) { set_err("tpw_being_mirror_form: the last mirror held no decided self-image"); return -1; }
    snprintf(out, cap, "%s", g_mirror_rec->form);
    return 0;
}
int tpw_being_mirror_parts(void) { return g_mirror_rec ? (int)g_mirror_rec->n_parts : -1; }
int tpw_being_mirror_garments(void) { return g_mirror_rec ? (int)g_mirror_rec->n_garments : -1; }
int tpw_being_mirror_digest(uint8_t *out) {
    if (!g_mirror_rec || !out) { set_err("tpw_being_mirror_digest: the last mirror held no decided self-image"); return -1; }
    pchie_avatar_record_digest(g_mirror_rec, PCHIE_ENTRY_DECIDED, out);
    return 0;
}
/* The reflected body getters, over the last successful mirror's
 * snapshot (-1 when no mirror has succeeded yet). The names for these
 * indices are the body section's own vocabulary getters; nothing here
 * keeps a second copy of the schema's tables. */
int tpw_being_mirror_body_appearance_state(void) { return g_mirror_valid ? g_mirror_body.appearance_state : -1; }
int tpw_being_mirror_body_pos_x(void) { return g_mirror_valid ? (int)g_mirror_body.anim.position_x : -1; }
int tpw_being_mirror_body_pos_y(void) { return g_mirror_valid ? (int)g_mirror_body.anim.position_y : -1; }
int tpw_being_mirror_body_facing(void) { return g_mirror_valid ? g_mirror_body.anim.facing : -1; }
int tpw_being_mirror_body_posture(void) { return g_mirror_valid ? g_mirror_body.anim.posture : -1; }
int tpw_being_mirror_body_activity(void) { return g_mirror_valid ? g_mirror_body.current_activity : -1; }
int tpw_being_mirror_body_animation(void) { return g_mirror_valid ? g_mirror_body.anim.animation : -1; }
int tpw_being_mirror_body_frame(void) { return g_mirror_valid ? g_mirror_body.anim.frame_index : -1; }
int tpw_being_mirror_body_outfit_count(void) { return g_mirror_valid ? (int)g_mirror_body.n_outfit : -1; }
int tpw_being_mirror_body_outfit_name(int i, char *out, size_t cap) {
    if (!g_mirror_valid) { set_err("tpw_being_mirror_body_outfit_name: no successful mirror yet"); return -1; }
    if (i < 0 || (size_t)i >= g_mirror_body.n_outfit || !out || cap == 0) {
        set_err("tpw_being_mirror_body_outfit_name: bad index or buffer"); return -1;
    }
    snprintf(out, cap, "%s", g_mirror_body.outfit[i]);
    return 0;
}
int tpw_being_mirror_body_accessory_count(void) { return g_mirror_valid ? (int)g_mirror_body.n_accessories : -1; }
int tpw_being_mirror_body_accessory_name(int i, char *out, size_t cap) {
    if (!g_mirror_valid) { set_err("tpw_being_mirror_body_accessory_name: no successful mirror yet"); return -1; }
    if (i < 0 || (size_t)i >= g_mirror_body.n_accessories || !out || cap == 0) {
        set_err("tpw_being_mirror_body_accessory_name: bad index or buffer"); return -1;
    }
    snprintf(out, cap, "%s", g_mirror_body.accessories[i]);
    return 0;
}
/* Meditate: assembles from the session pillars via the seal-free sample
 * read and seals exactly one event-23 act record into the session journal.
 * window == 0 selects the upstream default window. */
int tpw_being_meditate(int window) {
    if (tpw_reflect_ready("tpw_being_meditate") != 0) return -1;
    if (g_med_valid) { pchie_meditation_free(&g_med); g_med_valid = 0; }
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_reflect_meditate(g_sess.pp, &g_sess.sys.journal, window > 0 ? (size_t)window : 0, &g_med, &err)) {
        set_err(err.msg); return -1;
    }
    g_med_valid = 1;
    return 0;
}
int tpw_being_meditate_journal_length(void) { return g_med_valid ? (int)g_med.journal_length : -1; }
int tpw_being_meditate_journal_window(void) { return g_med_valid ? (int)g_med.journal_window : -1; }
/* The emotion value at a vocabulary index in the last meditation, or -1
 * when unset / out of range / no meditation has run. */
int tpw_being_meditate_emotion(int index) {
    if (!g_med_valid || index < 0 || index >= PCHIE_EMOTION_COUNT || !g_med.emotion_set[index]) return -1;
    return g_med.emotion[index];
}
/* Contemplate: routes a reasoned change into the ordinary pillar proposal
 * path (lands PROPOSED, never DECIDED) and seals exactly one event-24 act
 * record of its own. Empty reasoning is refused upstream, fail closed. */
int tpw_being_contemplate(int target, const char *key, const char *value, const char *reasoning) {
    if (tpw_reflect_ready("tpw_being_contemplate") != 0) return -1;
    if (g_con_valid) { pchie_contemplation_free(&g_con); g_con_valid = 0; }
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_reflect_contemplate(g_sess.pp, &g_sess.sys.journal, (pchie_pillar_kind)target, key, value,
                                    reasoning, &g_con, &err)) {
        set_err(err.msg); return -1;
    }
    g_con_valid = 1;
    return 0;
}
/* The named bypass: attempts to decide through the contemplation itself.
 * Upstream always fails closed; this boundary passes that refusal through
 * unchanged (-1, plain error, nothing decided). */
int tpw_being_contemplate_decide(void) {
    if (tpw_reflect_ready("tpw_being_contemplate_decide") != 0) return -1;
    if (!g_con_valid) { set_err("tpw_being_contemplate_decide: no contemplation"); return -1; }
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_contemplation_decide(&g_con, g_sess.pp, &err)) { set_err(err.msg); return -1; }
    return 0; /* unreachable while upstream fails closed */
}

/* ---------------- rest & dream API ----------------
 * The dreamer is session-held exactly like the avatar: created on
 * tpw_being_open, bound to the session's journal, freed on tpw_being_close.
 * The episodic snapshot for a dream is built here from the session's
 * captured record log (g_sess.log): each fragment is a journal index plus
 * its payload length, taken from the capture the chain's own observer
 * made. Record contents are never read by this boundary, mirroring the
 * native design (the chain retains heads, not payloads; the capture is
 * the harness's own record of lengths). If the capture is incomplete
 * (its oom flag), a dream is refused rather than taken over a partial
 * history. */
static pchie_dreamer *g_dreamer;
static pchie_sleep_result g_sleep_res;
static int g_sleep_valid;
static pchie_dream_result g_dream_res;
static int g_dream_valid;
static pchie_wake_result g_wake_res;
static int g_wake_valid;

static void tpw_dream_reset(void) {
    if (g_dreamer) pchie_dreamer_free(g_dreamer);
    g_dreamer = NULL;
    g_sleep_valid = 0;
    g_dream_valid = 0;
    g_wake_valid = 0;
}
static int tpw_dream_bind(void) {
    tpw_dream_reset();
    g_dreamer = pchie_dreamer_new();
    if (!g_dreamer) { set_err("dream: out of memory (dreamer)"); return -1; }
    pchie_dreamer_bind_journal(g_dreamer, &g_sess.sys.journal);
    return 0;
}
static int tpw_dream_ready(const char *who) {
    if (!g_being_open || !g_dreamer) { char b[128]; snprintf(b, sizeof b, "%s: no session", who); set_err(b); return -1; }
    return 0;
}
/* The dreamer's cognitive state (PCHIE_DREAM_STATE_*), or -1 with no
 * session. */
int tpw_being_dream_state(void) {
    if (!g_being_open || !g_dreamer) return -1;
    return pchie_dreamer_state(g_dreamer);
}
/* Register a seated model's identity for future dream records (slot:
 * 0 left, 1 right, 2 metacognate; digest: 32 identity bytes). */
int tpw_being_dream_set_model(int slot, const char *name, const uint8_t *digest) {
    if (tpw_dream_ready("tpw_being_dream_set_model") != 0) return -1;
    if (!digest) { set_err("tpw_being_dream_set_model: no digest"); return -1; }
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_dreamer_set_model(g_dreamer, slot, name, digest, &err)) { set_err(err.msg); return -1; }
    return 0;
}
/* rest(): AWAKE -> RESTING, sealing one event-27 act record. max_ms is
 * the rest's recorded bound; <= 0 means caller-managed (recorded as 0). */
int tpw_being_rest(int max_ms) {
    if (tpw_dream_ready("tpw_being_rest") != 0) return -1;
    pchie_rest_config cfg;
    cfg.max_duration_ms = max_ms > 0 ? (uint64_t)max_ms : 0;
    pchie_rest_result res;
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_dreamer_rest(g_dreamer, &cfg, &res, &err)) { set_err(err.msg); return -1; }
    return 0;
}
/* sleep(): RESTING -> SLEEPING, sealing one event-28 act record. The
 * bound is required (upstream refuses an unbounded sleep). */
int tpw_being_sleep(int max_ms) {
    if (tpw_dream_ready("tpw_being_sleep") != 0) return -1;
    pchie_sleep_config cfg;
    cfg.max_duration_ms = max_ms > 0 ? (uint64_t)max_ms : 0;
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_dreamer_sleep(g_dreamer, &cfg, &g_sleep_res, &err)) { set_err(err.msg); return -1; }
    g_sleep_valid = 1;
    return 0;
}
/* The current/last sleep's id, or -1 when no sleep has begun. */
int tpw_being_sleep_id(void) { return g_sleep_valid ? (int)g_sleep_res.sleep_id : -1; }
/* dream(): SLEEPING only, once per sleep. mode is PCHIE_DREAM_MODE_*
 * (0 DREAM-00 refuses upstream, 1 chronological, 2 random, 3 random +
 * alpha); window/count/max_fragment_len <= 0 select the native defaults
 * (whole snapshot / default count / no ceiling); alpha_milli is the
 * excitation coefficient in thousandths; the seed is seed_lo | seed_hi<<32. */
int tpw_being_dream(int mode, int window, int count, int max_fragment_len, int alpha_milli,
                  uint32_t seed_lo, uint32_t seed_hi) {
    if (tpw_dream_ready("tpw_being_dream") != 0) return -1;
    if (g_sess.log.oom) { set_err("tpw_being_dream: the session's captured journal is incomplete; refusing"); return -1; }
    const size_t n = g_sess.log.n;
    pchie_episodic_fragment *frags = (pchie_episodic_fragment *)malloc((n ? n : 1) * sizeof *frags);
    if (!frags) { set_err("tpw_being_dream: out of memory (snapshot)"); return -1; }
    for (size_t i = 0; i < n; i++) {
        frags[i].journal_index = (uint64_t)i;
        frags[i].payload_len = (uint32_t)g_sess.log.v[i].len;
    }
    pchie_episodic_snapshot snap;
    snap.fragments = frags;
    snap.count = n;
    snap.journal_length = pchie_metacognate_system_journal_length(&g_sess.sys);
    pchie_metacognate_system_journal_head(&g_sess.sys, snap.journal_head);
    pchie_dream_config cfg;
    memset(&cfg, 0, sizeof cfg);
    cfg.mode = mode;
    cfg.window = window > 0 ? (size_t)window : 0;
    cfg.fragment_count = count > 0 ? (size_t)count : 0;
    cfg.max_fragment_len = max_fragment_len > 0 ? (size_t)max_fragment_len : 0;
    cfg.alpha = alpha_milli > 0 ? (double)alpha_milli / 1000.0 : 0.0;
    cfg.max_generated_tokens = 512;
    cfg.max_duration_ms = 30000;
    cfg.hemisphere_policy = PCHIE_DREAM_HEMI_BOTH;
    const uint64_t seed = (uint64_t)seed_lo | ((uint64_t)seed_hi << 32);
    pchie_err err; pchie_err_clear(&err);
    const int ok = pchie_dreamer_dream(g_dreamer, &snap, &cfg, seed, &g_dream_res, &err);
    free(frags);
    if (!ok) { set_err(err.msg); return -1; }
    g_dream_valid = 1;
    return 0;
}
/* Getters over the last successful dream (-1 when none). */
int tpw_being_dream_id(void) { return g_dream_valid ? (int)g_dream_res.dream_id : -1; }
int tpw_being_dream_sleep_id(void) { return g_dream_valid ? (int)g_dream_res.sleep_id : -1; }
int tpw_being_dream_fragments(void) { return g_dream_valid ? (int)g_dream_res.n_fragments : -1; }
int tpw_being_dream_fragment(int i) {
    if (!g_dream_valid || i < 0 || (size_t)i >= g_dream_res.n_fragments) return -1;
    return (int)g_dream_res.fragment_index[i];
}
int tpw_being_dream_eligible(void) { return g_dream_valid ? (int)g_dream_res.eligible : -1; }
int tpw_being_dream_termination(void) { return g_dream_valid ? g_dream_res.termination : -1; }
int tpw_being_dream_generated(void) { return g_dream_valid ? (int)g_dream_res.generated_tokens : -1; }
/* wake(): RESTING|SLEEPING -> AWAKE, sealing one event-30 act record and,
 * after a dreamt sleep, the event-31 wake-ponder citation (JD's
 * amendment). The citation is a debt record: no ponder is executed at
 * this layer, and the getters below report it as owed, never as done. */
int tpw_being_wake(void) {
    if (tpw_dream_ready("tpw_being_wake") != 0) return -1;
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_dreamer_wake(g_dreamer, &g_wake_res, &err)) { set_err(err.msg); return -1; }
    g_wake_valid = 1;
    return 0;
}
/* Getters over the last successful wake (-1 when none). */
int tpw_being_wake_dreamt(void) { return g_wake_valid ? (g_wake_res.dreamt ? 1 : 0) : -1; }
int tpw_being_wake_ponder_owed(void) { return g_wake_valid ? (g_wake_res.ponder_owed ? 1 : 0) : -1; }
int tpw_being_wake_dream_id(void) { return g_wake_valid ? (int)g_wake_res.dream_id : -1; }
int tpw_being_wake_sleep_id(void) { return g_wake_valid ? (int)g_wake_res.sleep_id : -1; }

/* ---------------- body schema API ----------------
 * The body holder is session-held exactly like the avatar and the
 * dreamer: created on tpw_being_open, bound to the session's avatar (the
 * body's appearance authority: the body holds no appearance of its
 * own) and to the session's journal, then OPENED there. Opening a
 * stateless body seals the one BODY_BOOTSTRAP event (33) with the
 * neutral AnimState (standing idle at the home position, tick 0);
 * the holder is created fresh per session, so the bootstrap seals
 * exactly once per session and never re-seals. Reads are the native
 * pure snapshot, cached here for the getters (the mirror pattern);
 * changes go through the native verbs: tpw_being_body_step (one
 * walking step, sealing BODY_STATE 32), tpw_being_body_apply (a field-
 * masked transition, sealing BODY_STATE 32) and tpw_being_body_tick
 * (the deterministic tick, sealing nothing: frame phase is derived).
 * The expression update composes the native descriptor from a
 * caller-supplied emotion vector; it seals nothing and writes
 * nothing back, exactly as natively. */
static pchie_body *g_body;
static pchie_body_state g_body_snap;
static int g_body_snap_valid;

static pchie_body *tpw_body_holder(void) { return g_body; }

static void tpw_body_reset(void) {
    if (g_body) pchie_body_free(g_body);
    g_body = NULL;
    g_body_snap_valid = 0;
}
static int tpw_body_bind(void) {
    tpw_body_reset();
    g_body = pchie_body_new();
    if (!g_body) { set_err("body: out of memory (body holder)"); return -1; }
    pchie_body_bind_avatar(g_body, g_avatar);
    pchie_body_bind_journal(g_body, &g_sess.sys.journal);
    pchie_err err;
    pchie_err_clear(&err);
    if (!pchie_body_open(g_body, &err)) { set_err(err.msg); return -1; }
    return 0;
}
static int tpw_body_ready(const char *who) {
    if (!g_being_open || !g_body) { char b[128]; snprintf(b, sizeof b, "%s: no session", who); set_err(b); return -1; }
    return 0;
}
/* Refresh the cached snapshot from the holder (the native read is
 * pure: it seals nothing and changes nothing). The getters below
 * serve this cache; call this first. */
int tpw_being_body_snapshot(void) {
    if (tpw_body_ready("tpw_being_body_snapshot") != 0) return -1;
    pchie_body_snapshot(g_body, &g_body_snap);
    g_body_snap_valid = 1;
    return 0;
}
static int tpw_body_snap_ready(const char *who) {
    if (tpw_body_ready(who) != 0) return -1;
    if (!g_body_snap_valid) { char b[160]; snprintf(b, sizeof b, "%s: no body snapshot taken", who); set_err(b); return -1; }
    return 0;
}
/* 1 when the session's body is open (it is, from tpw_being_open on),
 * 0 when not, -1 with no session. */
int tpw_being_body_is_open(void) {
    if (!g_being_open || !g_body) return -1;
    return pchie_body_is_open(g_body) ? 1 : 0;
}
/* PCHIE_BODY_APPEARANCE_UNDECIDED (0) / _DECIDED (1), from the last
 * snapshot; -1 when none was taken. */
int tpw_being_body_appearance_state(void) {
    if (!g_body_snap_valid) return -1;
    return g_body_snap.appearance_state;
}
int tpw_being_body_form(char *out, size_t cap) {
    if (tpw_body_snap_ready("tpw_being_body_form") != 0) return -1;
    if (!out || cap == 0) { set_err("tpw_being_body_form: no output buffer"); return -1; }
    snprintf(out, cap, "%s", g_body_snap.form);
    return 0;
}
/* The decided record's digest (zero while UNDECIDED: the snapshot
 * says so plainly and carries no invented identity). */
int tpw_being_body_digest(uint8_t *out) {
    if (tpw_body_snap_ready("tpw_being_body_digest") != 0) return -1;
    if (!out) { set_err("tpw_being_body_digest: no output buffer"); return -1; }
    memcpy(out, g_body_snap.appearance_digest, 32);
    return 0;
}
int tpw_being_body_outfit_count(void) { return g_body_snap_valid ? (int)g_body_snap.n_outfit : -1; }
int tpw_being_body_outfit_name(int i, char *out, size_t cap) {
    if (tpw_body_snap_ready("tpw_being_body_outfit_name") != 0) return -1;
    if (i < 0 || (size_t)i >= g_body_snap.n_outfit || !out || cap == 0) {
        set_err("tpw_being_body_outfit_name: bad index or buffer"); return -1;
    }
    snprintf(out, cap, "%s", g_body_snap.outfit[i]);
    return 0;
}
int tpw_being_body_accessory_count(void) { return g_body_snap_valid ? (int)g_body_snap.n_accessories : -1; }
int tpw_being_body_accessory_name(int i, char *out, size_t cap) {
    if (tpw_body_snap_ready("tpw_being_body_accessory_name") != 0) return -1;
    if (i < 0 || (size_t)i >= g_body_snap.n_accessories || !out || cap == 0) {
        set_err("tpw_being_body_accessory_name: bad index or buffer"); return -1;
    }
    snprintf(out, cap, "%s", g_body_snap.accessories[i]);
    return 0;
}
/* The AnimState, from the last snapshot (-1 when none was taken). */
int tpw_being_body_pos_x(void) { return g_body_snap_valid ? (int)g_body_snap.anim.position_x : -1; }
int tpw_being_body_pos_y(void) { return g_body_snap_valid ? (int)g_body_snap.anim.position_y : -1; }
int tpw_being_body_facing(void) { return g_body_snap_valid ? g_body_snap.anim.facing : -1; }
int tpw_being_body_posture(void) { return g_body_snap_valid ? g_body_snap.anim.posture : -1; }
int tpw_being_body_activity(void) { return g_body_snap_valid ? g_body_snap.current_activity : -1; }
int tpw_being_body_animation(void) { return g_body_snap_valid ? g_body_snap.anim.animation : -1; }
int tpw_being_body_frame(void) { return g_body_snap_valid ? g_body_snap.anim.frame_index : -1; }
uint32_t tpw_being_body_tick_lo(void) { return g_body_snap_valid ? (uint32_t)(g_body_snap.anim.tick & 0xffffffffu) : 0; }
uint32_t tpw_being_body_tick_hi(void) { return g_body_snap_valid ? (uint32_t)(g_body_snap.anim.tick >> 32) : 0; }
uint32_t tpw_being_body_clip_tick_lo(void) { return g_body_snap_valid ? (uint32_t)(g_body_snap.anim.clip_tick & 0xffffffffu) : 0; }
uint32_t tpw_being_body_clip_tick_hi(void) { return g_body_snap_valid ? (uint32_t)(g_body_snap.anim.clip_tick >> 32) : 0; }
/* The six anatomical components, by schema index (head, torso,
 * arm_left, arm_right, leg_left, leg_right). */
static const pchie_body_component *tpw_body_comp_at(int i) {
    if (!g_body_snap_valid) return NULL;
    switch (i) {
        case 0: return &g_body_snap.head;
        case 1: return &g_body_snap.torso;
        case 2: return &g_body_snap.arm_left;
        case 3: return &g_body_snap.arm_right;
        case 4: return &g_body_snap.leg_left;
        case 5: return &g_body_snap.leg_right;
        default: return NULL;
    }
}
int tpw_being_body_component_count(void) { return g_body_snap_valid ? PCHIE_COMPONENT_COUNT : -1; }
int tpw_being_body_comp_present(int i) {
    const pchie_body_component *c = tpw_body_comp_at(i);
    return c ? (c->present ? 1 : 0) : -1;
}
int tpw_being_body_comp_anchor_x(int i) {
    const pchie_body_component *c = tpw_body_comp_at(i);
    return c ? c->anchor_x : -1;
}
int tpw_being_body_comp_anchor_y(int i) {
    const pchie_body_component *c = tpw_body_comp_at(i);
    return c ? c->anchor_y : -1;
}
int tpw_being_body_comp_part(int i, char *out, size_t cap) {
    if (tpw_body_snap_ready("tpw_being_body_comp_part") != 0) return -1;
    const pchie_body_component *c = tpw_body_comp_at(i);
    if (!c || !out || cap == 0) { set_err("tpw_being_body_comp_part: bad index or buffer"); return -1; }
    snprintf(out, cap, "%s", c->part_name);
    return 0;
}
/* The composed expression descriptor, from the last snapshot: the
 * emotion index it represents (-1 neutral), its authoritative value,
 * and the six parameter choices as schema indices. */
int tpw_being_body_expr_top(void) { return g_body_snap_valid ? g_body_snap.expression.top_emotion : -2; }
int tpw_being_body_expr_top_value(void) { return g_body_snap_valid ? g_body_snap.expression.top_value : -1; }
int tpw_being_body_expr_eye(void) { return g_body_snap_valid ? g_body_snap.expression.eye_shape : -1; }
int tpw_being_body_expr_mouth(void) { return g_body_snap_valid ? g_body_snap.expression.mouth_shape : -1; }
int tpw_being_body_expr_head(void) { return g_body_snap_valid ? g_body_snap.expression.head_orientation : -1; }
int tpw_being_body_expr_posture_mod(void) { return g_body_snap_valid ? g_body_snap.expression.posture_modifier : -1; }
int tpw_being_body_expr_arms(void) { return g_body_snap_valid ? g_body_snap.expression.arm_position : -1; }
int tpw_being_body_expr_indicator(void) { return g_body_snap_valid ? g_body_snap.expression.indicator : -1; }
/* Advance the deterministic tick by one environment tick. Seals
 * nothing (the frame phase is derived from the tick). */
int tpw_being_body_tick(void) {
    if (tpw_body_ready("tpw_being_body_tick") != 0) return -1;
    pchie_body_tick(g_body);
    return 0;
}
/* One walking step of the harness's activity execution, in native
 * terms: advance one tick, move by (dx, dy) environment units, face
 * the dominant axis, stand in the walking activity/clip, and seal
 * one BODY_STATE event (32). A (0, 0) step is refused natively. */
int tpw_being_body_step(int dx, int dy) {
    if (tpw_body_ready("tpw_being_body_step") != 0) return -1;
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_body_step(g_body, dx, dy, &err)) { set_err(err.msg); return -1; }
    return 0;
}
/* A field-masked transition (PCHIE_BODY_FIELD_* bits): the named
 * fields change, the rest hold; a changed clip restarts its phase.
 * Seals exactly one BODY_STATE event (32) carrying the resulting
 * state. Out-of-range values refuse, fail closed, unsealed. */
int tpw_being_body_apply(int fields, int x, int y, int facing, int posture, int activity, int animation) {
    if (tpw_body_ready("tpw_being_body_apply") != 0) return -1;
    pchie_body_change chg;
    memset(&chg, 0, sizeof chg);
    chg.fields = (uint32_t)fields;
    chg.position_x = x;
    chg.position_y = y;
    chg.facing = facing;
    chg.posture = posture;
    chg.activity = activity;
    chg.animation = animation;
    pchie_err err; pchie_err_clear(&err);
    if (!pchie_body_apply(g_body, &chg, &err)) { set_err(err.msg); return -1; }
    return 0;
}
/* Refresh the body's stored expression descriptor from an emotion
 * vector: two caller arrays of PCHIE_EMOTION_COUNT bytes (values,
 * and set flags as 0/1), the arrays a meditation carries. Derived
 * representation: seals nothing, and the composer structurally
 * cannot write back into the emotion state. */
int tpw_being_body_update_expression(const uint8_t *values, const uint8_t *setflags) {
    if (tpw_body_ready("tpw_being_body_update_expression") != 0) return -1;
    if (!values || !setflags) { set_err("tpw_being_body_update_expression: no emotion vector"); return -1; }
    bool setb[PCHIE_EMOTION_COUNT];
    for (int i = 0; i < PCHIE_EMOTION_COUNT; i++) setb[i] = setflags[i] != 0;
    pchie_body_update_expression(g_body, values, setb);
    return 0;
}
/* The schema's own vocabulary strings, so no caller has to keep a
 * second copy of the tables: NULL from the native getter (an
 * out-of-range index) comes back as a plain refusal. */
static int tpw_body_name(const char *(*fn)(int), int v, char *out, size_t cap, const char *who) {
    if (!out || cap == 0) { char b[128]; snprintf(b, sizeof b, "%s: no output buffer", who); set_err(b); return -1; }
    const char *s = fn(v);
    if (!s) { char b[128]; snprintf(b, sizeof b, "%s: value out of range", who); set_err(b); return -1; }
    snprintf(out, cap, "%s", s);
    return 0;
}
int tpw_being_body_facing_name(int v, char *out, size_t cap) { return tpw_body_name(pchie_facing_name, v, out, cap, "tpw_being_body_facing_name"); }
int tpw_being_body_posture_name(int v, char *out, size_t cap) { return tpw_body_name(pchie_posture_name, v, out, cap, "tpw_being_body_posture_name"); }
int tpw_being_body_activity_name(int v, char *out, size_t cap) { return tpw_body_name(pchie_activity_name, v, out, cap, "tpw_being_body_activity_name"); }
int tpw_being_body_clip_name(int v, char *out, size_t cap) { return tpw_body_name(pchie_clip_name, v, out, cap, "tpw_being_body_clip_name"); }
int tpw_being_body_eye_name(int v, char *out, size_t cap) { return tpw_body_name(pchie_eye_shape_name, v, out, cap, "tpw_being_body_eye_name"); }
int tpw_being_body_mouth_name(int v, char *out, size_t cap) { return tpw_body_name(pchie_mouth_shape_name, v, out, cap, "tpw_being_body_mouth_name"); }
int tpw_being_body_head_name(int v, char *out, size_t cap) { return tpw_body_name(pchie_head_orientation_name, v, out, cap, "tpw_being_body_head_name"); }
int tpw_being_body_posture_mod_name(int v, char *out, size_t cap) { return tpw_body_name(pchie_posture_modifier_name, v, out, cap, "tpw_being_body_posture_mod_name"); }
int tpw_being_body_arm_name(int v, char *out, size_t cap) { return tpw_body_name(pchie_arm_position_name, v, out, cap, "tpw_being_body_arm_name"); }
int tpw_being_body_indicator_name(int v, char *out, size_t cap) { return tpw_body_name(pchie_indicator_name, v, out, cap, "tpw_being_body_indicator_name"); }

/* ---------------- generation API ----------------
 * The boundary over pchie_gen (event 34, gen.h), qwen_fwd (the Qwen2.5
 * forward pass over a packed U4 pack) and qwen_tok (the Qwen BPE
 * tokenizer). The page's contract, fixed with the web lane:
 *   tpw_being_gen_init(pack_path, tok_path): open the forward pass on
 *     the pack at pack_path (read through the stdio shim over the
 *     memfs, the nq2_stream style) and load the tokenizer from the
 *     QWT1 table registered in the memfs under tok_path, then open the
 *     GENERATE handle over both, bound to the session journal when a
 *     session is open (NULL journal otherwise: an unsealed run, the
 *     avatar convention). Any previous binding is closed first.
 *   tpw_being_gen_begin(prompt, prompt_len, seed_lo, seed_hi,
 *     max_tokens, temperature_milli, top_k, top_p_milli): the prompt
 *     arrives as bytes (not NUL-terminated); the seed arrives as two
 *     32-bit halves of one u64. 0 on success.
 *   tpw_being_gen_next(): the next token id, or -1 when the generation
 *     finished (the GENERATE record sealed by that call) or failed
 *     (state -1 here, the reason in tpw_last_error).
 *   tpw_being_gen_output_text(out, cap): the decoded text of the ids
 *     produced so far; returns the byte count excluding the NUL. The
 *     stop tokens (the EOS set) are skipped in this TEXT surface only,
 *     as chat displays do; the sealed record and the id getters below
 *     carry every produced id, EOS included.
 *   tpw_being_gen_state(): 0 unbound, 1 ready, 2 generating, 3 done,
 *     -1 error (translated from the module's numbering at this line).
 * Fail-closed throughout, like the siblings. */
static void tpw_gen_reset(void) {
    if (g_gen) pchie_gen_close(g_gen);
    g_gen = NULL;
    if (g_gen_fwd) qwen_fwd_close(g_gen_fwd);
    g_gen_fwd = NULL;
    if (g_gen_tok) qwen_tok_free(g_gen_tok);
    g_gen_tok = NULL;
}
int tpw_being_gen_init(const char *pack_path, const char *tok_path) {
    tpw_gen_reset();
    if (!pack_path || !*pack_path || !tok_path || !*tok_path) {
        set_err("tpw_being_gen_init: a pack path and a tokenizer table path are required");
        return -1;
    }
    if (qwen_fwd_open(&g_gen_fwd, pack_path) != 0) {
        char b[512];
        snprintf(b, sizeof b, "tpw_being_gen_init: the forward pass refused the pack at %s", pack_path);
        set_err(b);
        tpw_gen_reset();
        return -1;
    }
    tpw_mfile *tf = tpw_memfs_find(tok_path);
    if (!tf || tf->is_dir) {
        char b[512];
        snprintf(b, sizeof b, "tpw_being_gen_init: no tokenizer table in the memory file system at %s", tok_path);
        set_err(b);
        tpw_gen_reset();
        return -1;
    }
    if (qwen_tok_load(&g_gen_tok, tf->data, (unsigned long)tf->len) != 0) {
        set_err("tpw_being_gen_init: the tokenizer table is malformed");
        tpw_gen_reset();
        return -1;
    }
    pchie_err err;
    pchie_err_clear(&err);
    if (pchie_gen_open(&g_gen, g_being_open ? &g_sess.sys.journal : NULL,
                       g_gen_fwd, g_gen_tok, &err) != 0) {
        set_err(err.msg);
        tpw_gen_reset();
        return -1;
    }
    return 0;
}
int tpw_being_gen_begin(const char *prompt, int prompt_len, uint32_t seed_lo, uint32_t seed_hi,
                        int max_tokens, int temperature_milli, int top_k, int top_p_milli) {
    if (!g_gen) { set_err("tpw_being_gen_begin: generation is not bound (tpw_being_gen_init first)"); return -1; }
    if (!prompt || prompt_len < 0) { set_err("tpw_being_gen_begin: a prompt is required"); return -1; }
    char *buf = (char *)malloc((size_t)prompt_len + 1);
    if (!buf) { set_err("tpw_being_gen_begin: out of memory"); return -1; }
    memcpy(buf, prompt, (size_t)prompt_len);
    buf[prompt_len] = '\0';
    unsigned long long seed = ((unsigned long long)seed_hi << 32) | (unsigned long long)seed_lo;
    pchie_err err;
    pchie_err_clear(&err);
    int rc = pchie_gen_begin(g_gen, buf, seed, max_tokens, temperature_milli, top_k, top_p_milli, &err);
    free(buf);
    if (rc != 0) { set_err(err.msg); return -1; }
    return 0;
}
/* The chunked begin (gen.h): start validates, tokenizes and arms the
 * generation; push feeds up to `budget` prompt ids per call and returns
 * how many remain (0 = feed complete), so the page can yield to its UI
 * thread between slices instead of blocking for the whole prompt feed.
 * tpw_being_gen_begin above remains the one-shot form over the same
 * path. */
int tpw_being_gen_begin_start(const char *prompt, int prompt_len, uint32_t seed_lo, uint32_t seed_hi,
                              int max_tokens, int temperature_milli, int top_k, int top_p_milli) {
    if (!g_gen) { set_err("tpw_being_gen_begin_start: generation is not bound (tpw_being_gen_init first)"); return -1; }
    if (!prompt || prompt_len < 0) { set_err("tpw_being_gen_begin_start: a prompt is required"); return -1; }
    char *buf = (char *)malloc((size_t)prompt_len + 1);
    if (!buf) { set_err("tpw_being_gen_begin_start: out of memory"); return -1; }
    memcpy(buf, prompt, (size_t)prompt_len);
    buf[prompt_len] = '\0';
    unsigned long long seed = ((unsigned long long)seed_hi << 32) | (unsigned long long)seed_lo;
    pchie_err err;
    pchie_err_clear(&err);
    int rc = pchie_gen_begin_start(g_gen, buf, seed, max_tokens, temperature_milli, top_k, top_p_milli, &err);
    free(buf);
    if (rc != 0) { set_err(err.msg); return -1; }
    return 0;
}
int tpw_being_gen_begin_push(int budget) {
    if (!g_gen) { set_err("tpw_being_gen_begin_push: generation is not bound"); return -1; }
    pchie_err err;
    pchie_err_clear(&err);
    int remaining = pchie_gen_begin_push(g_gen, budget, &err);
    if (remaining < 0) { set_err(err.msg); return -1; }
    return remaining;
}
int tpw_being_gen_next(void) {
    if (!g_gen) { set_err("tpw_being_gen_next: generation is not bound"); return -1; }
    int t = pchie_gen_next(g_gen);
    if (t < 0 && pchie_gen_state(g_gen) == PCHIE_GEN_STATE_ERROR) set_err(pchie_gen_error(g_gen));
    return t;
}
int tpw_being_gen_output_text(char *out, int cap) {
    if (!g_gen) { set_err("tpw_being_gen_output_text: generation is not bound"); return -1; }
    if (!out || cap <= 0) { set_err("tpw_being_gen_output_text: an output buffer is required"); return -1; }
    const int *ids = NULL;
    int count = 0;
    if (pchie_gen_output_ids(g_gen, &ids, &count) != 0) { set_err("tpw_being_gen_output_text: no production to read"); return -1; }
    if (count == 0) { out[0] = '\0'; return 0; }
    /* The text surface skips the stop tokens; the sealed ids do not. */
    int *vis = (int *)malloc((size_t)count * sizeof(int));
    if (!vis) { set_err("tpw_being_gen_output_text: out of memory"); return -1; }
    int nv = 0;
    for (int i = 0; i < count; i++)
        if (ids[i] != PCHIE_GEN_EOS_IM_END && ids[i] != PCHIE_GEN_EOS_ENDOFTEXT) vis[nv++] = ids[i];
    int rc = nv ? qwen_tok_decode(g_gen_tok, vis, nv, out, cap) : (out[0] = '\0', 0);
    free(vis);
    if (rc == -2) return (int)strlen(out); /* truncated to the buffer; the bytes written are the answer */
    if (rc < 0) { set_err("tpw_being_gen_output_text: decode failed"); return -1; }
    return rc;
}
int tpw_being_gen_state(void) {
    if (!g_gen) return 0; /* unbound */
    int s = pchie_gen_state(g_gen);
    if (s == PCHIE_GEN_STATE_IDLE) return 1;       /* ready */
    if (s == PCHIE_GEN_STATE_GENERATING) return 2; /* generating */
    if (s == PCHIE_GEN_STATE_DONE) return 3;       /* done */
    return -1;                                     /* error */
}
int tpw_being_gen_stop_reason(void) {
    if (!g_gen) { set_err("tpw_being_gen_stop_reason: generation is not bound"); return -1; }
    return pchie_gen_stop_reason(g_gen);
}
int tpw_being_gen_output_count(void) {
    if (!g_gen) return -1;
    const int *ids = NULL;
    int count = 0;
    if (pchie_gen_output_ids(g_gen, &ids, &count) != 0) return -1;
    return count;
}
int tpw_being_gen_output_id(int i) {
    if (!g_gen) return -1;
    const int *ids = NULL;
    int count = 0;
    if (pchie_gen_output_ids(g_gen, &ids, &count) != 0 || i < 0 || i >= count) return -1;
    return ids[i];
}
void tpw_being_gen_close(void) { tpw_gen_reset(); }

/* ---------------- art studio API ----------------
 * The studio holder is session-held exactly like the body: created on
 * tpw_being_open and bound to the session's journal, so canvas acts seal
 * events 48..55 ([PROVISIONAL] block, art.h) into the same session log.
 * No canvas exists until tpw_being_art_create; drawing before that
 * fails closed. Reads (pixel, hash, inspect, records) seal nothing. */
static pchie_art_studio *g_art;
static pchie_artwork_record g_art_rec_snap;
static int g_art_rec_valid;
static uint64_t g_art_last_id;

static void tpw_art_reset(void) {
    if (g_art) pchie_art_studio_free(g_art);
    g_art = NULL; g_art_rec_valid = 0; g_art_last_id = 0;
}
static int tpw_art_bind(void) {
    tpw_art_reset();
    g_art = pchie_art_studio_new();
    if (!g_art) { set_err("art: out of memory (studio holder)"); return -1; }
    pchie_art_studio_bind_journal(g_art, &g_sess.sys.journal);
    return 0;
}
static int tpw_art_ready(const char *who) {
    if (!g_being_open || !g_art) { char b[128]; snprintf(b, sizeof b, "%s: no session", who); set_err(b); return -1; }
    return 0;
}
#define TPW_ART_CALL(who, expr) do { if (tpw_art_ready(who) != 0) return -1; pchie_err e; pchie_err_clear(&e); if (!(expr)) { set_err(e.msg); return -1; } return 0; } while (0)
int tpw_being_art_create(int w, int h) { TPW_ART_CALL("tpw_being_art_create", pchie_art_create(g_art, w, h, NULL, 0, &e)); }
int tpw_being_art_width(void) { return g_art ? pchie_art_width(g_art) : -1; }
int tpw_being_art_height(void) { return g_art ? pchie_art_height(g_art) : -1; }
int tpw_being_art_op_count(void) { return g_art ? (int)pchie_art_op_count(g_art) : -1; }
int tpw_being_art_current_color(void) { return g_art ? pchie_art_current_color(g_art) : -1; }
int tpw_being_art_pixel_at(int x, int y) { return g_art ? pchie_art_pixel_at(g_art, x, y) : -1; }
int tpw_being_art_select(int color) { TPW_ART_CALL("tpw_being_art_select", pchie_art_select(g_art, color, &e)); }
int tpw_being_art_pixel(int x, int y) { TPW_ART_CALL("tpw_being_art_pixel", pchie_art_pixel(g_art, x, y, &e)); }
int tpw_being_art_line(int x0, int y0, int x1, int y1) { TPW_ART_CALL("tpw_being_art_line", pchie_art_line(g_art, x0, y0, x1, y1, &e)); }
int tpw_being_art_rect(int x0, int y0, int x1, int y1, int filled) { TPW_ART_CALL("tpw_being_art_rect", pchie_art_rect(g_art, x0, y0, x1, y1, filled != 0, &e)); }
int tpw_being_art_circle(int cx, int cy, int r, int filled) { TPW_ART_CALL("tpw_being_art_circle", pchie_art_circle(g_art, cx, cy, r, filled != 0, &e)); }
int tpw_being_art_fill(int x, int y) { TPW_ART_CALL("tpw_being_art_fill", pchie_art_fill(g_art, x, y, &e)); }
int tpw_being_art_erase(int x, int y) { TPW_ART_CALL("tpw_being_art_erase", pchie_art_erase(g_art, x, y, &e)); }
int tpw_being_art_undo(void) { TPW_ART_CALL("tpw_being_art_undo", pchie_art_undo(g_art, &e)); }
int tpw_being_art_redo(void) { TPW_ART_CALL("tpw_being_art_redo", pchie_art_redo(g_art, &e)); }
int tpw_being_art_hash(uint8_t *out) {
    if (tpw_art_ready("tpw_being_art_hash") != 0) return -1;
    if (!out || !pchie_art_canvas_hash(g_art, out)) { set_err("tpw_being_art_hash: no canvas"); return -1; }
    return 0;
}
/* Symbolic inspection text into out (NUL-terminated, truncated at cap);
 * returns the full length the text needs, or -1. */
int tpw_being_art_inspect(char *out, size_t cap) {
    if (tpw_art_ready("tpw_being_art_inspect") != 0) return -1;
    pchie_buf b; pchie_buf_init(&b);
    pchie_err e; pchie_err_clear(&e);
    if (!pchie_art_inspect(g_art, &b, &e)) { pchie_buf_free(&b); set_err(e.msg); return -1; }
    int need = (int)b.len;
    if (out && cap) { size_t n = b.len < cap - 1 ? b.len : cap - 1; memcpy(out, b.data, n); out[n] = 0; }
    pchie_buf_free(&b);
    return need;
}
int tpw_being_art_save(const char *resident, const char *title, const char *desc, int origin,
                       uint32_t ts_lo, uint32_t ts_hi) {
    if (tpw_art_ready("tpw_being_art_save") != 0) return -1;
    uint64_t id = 0;
    pchie_err e; pchie_err_clear(&e);
    uint64_t ts = (uint64_t)ts_lo | ((uint64_t)ts_hi << 32);
    if (!pchie_art_save(g_art, resident, title, desc, origin, ts, &id, &e)) { set_err(e.msg); return -1; }
    g_art_last_id = id;
    return 0;
}
int tpw_being_art_last_id(void) { return g_art ? (int)g_art_last_id : -1; }
int tpw_being_art_name(int id, const char *title) { TPW_ART_CALL("tpw_being_art_name", pchie_art_name(g_art, (uint64_t)id, title, &e)); }
int tpw_being_art_record_count(void) { return g_art ? (int)pchie_art_record_count(g_art) : -1; }
int tpw_being_art_record(int id) {
    if (tpw_art_ready("tpw_being_art_record") != 0) return -1;
    const pchie_artwork_record *r = pchie_art_record_by_id(g_art, (uint64_t)id);
    if (!r) { set_err("tpw_being_art_record: no artwork with that id"); return -1; }
    g_art_rec_snap = *r; g_art_rec_valid = 1;
    return 0;
}
static int tpw_art_rec_ready(const char *who) {
    if (!g_art_rec_valid) { char b[128]; snprintf(b, sizeof b, "%s: no artwork record read", who); set_err(b); return -1; }
    return 0;
}
int tpw_being_art_record_title(char *out, size_t cap) {
    if (tpw_art_rec_ready("tpw_being_art_record_title") != 0) return -1;
    if (!out || !cap) { set_err("tpw_being_art_record_title: no buffer"); return -1; }
    snprintf(out, cap, "%s", g_art_rec_snap.title); return 0;
}
int tpw_being_art_record_resident(char *out, size_t cap) {
    if (tpw_art_rec_ready("tpw_being_art_record_resident") != 0) return -1;
    if (!out || !cap) { set_err("tpw_being_art_record_resident: no buffer"); return -1; }
    snprintf(out, cap, "%s", g_art_rec_snap.resident_id); return 0;
}
int tpw_being_art_record_origin(void) { return g_art_rec_valid ? g_art_rec_snap.origin : -1; }
int tpw_being_art_record_revision(void) { return g_art_rec_valid ? (int)g_art_rec_snap.revision : -1; }
int tpw_being_art_record_slot(void) { return g_art_rec_valid ? g_art_rec_snap.display_slot : -1; }
int tpw_being_art_record_archived(void) { return g_art_rec_valid ? (g_art_rec_snap.archived ? 1 : 0) : -1; }
int tpw_being_art_record_hash(uint8_t *out) {
    if (tpw_art_rec_ready("tpw_being_art_record_hash") != 0) return -1;
    if (!out) { set_err("tpw_being_art_record_hash: no buffer"); return -1; }
    memcpy(out, g_art_rec_snap.content_hash, 32); return 0;
}
int tpw_being_art_display(int id, int slot) { TPW_ART_CALL("tpw_being_art_display", pchie_art_display(g_art, (uint64_t)id, slot, &e)); }
int tpw_being_art_remove_display(int slot) { TPW_ART_CALL("tpw_being_art_remove_display", pchie_art_remove_display(g_art, slot, &e)); }
int tpw_being_art_archive(int id) { TPW_ART_CALL("tpw_being_art_archive", pchie_art_archive(g_art, (uint64_t)id, &e)); }
int tpw_being_art_slot_artwork(int slot) { return g_art ? (int)pchie_art_slot_artwork(g_art, slot) : -1; }
int tpw_being_art_slot_count(void) { return PCHIE_ART_SLOTS; }
static int tpw_art_slot_str(const char *(*pick)(const pchie_art_slot_info *), int slot, char *out, size_t cap, const char *who) {
    const pchie_art_slot_info *info = pchie_art_slot_info_get(slot);
    if (!info || !out || !cap) { char b[128]; snprintf(b, sizeof b, "%s: bad slot or buffer", who); set_err(b); return -1; }
    snprintf(out, cap, "%s", pick(info)); return 0;
}
static const char *tpw_pick_name(const pchie_art_slot_info *i) { return i->name; }
static const char *tpw_pick_room(const pchie_art_slot_info *i) { return i->room; }
static const char *tpw_pick_kind(const pchie_art_slot_info *i) { return i->kind; }
int tpw_being_art_slot_name(int slot, char *out, size_t cap) { return tpw_art_slot_str(tpw_pick_name, slot, out, cap, "tpw_being_art_slot_name"); }
int tpw_being_art_slot_room(int slot, char *out, size_t cap) { return tpw_art_slot_str(tpw_pick_room, slot, out, cap, "tpw_being_art_slot_room"); }
int tpw_being_art_slot_kind(int slot, char *out, size_t cap) { return tpw_art_slot_str(tpw_pick_kind, slot, out, cap, "tpw_being_art_slot_kind"); }
int tpw_being_art_slot_x(int slot) { const pchie_art_slot_info *i = pchie_art_slot_info_get(slot); return i ? i->pos_x : -1; }
int tpw_being_art_slot_y(int slot) { const pchie_art_slot_info *i = pchie_art_slot_info_get(slot); return i ? i->pos_y : -1; }
int tpw_being_art_replay(int id) {
    if (tpw_art_ready("tpw_being_art_replay") != 0) return -1;
    bool match = false;
    pchie_err e; pchie_err_clear(&e);
    if (!pchie_art_replay(g_art, (uint64_t)id, &match, &e)) { set_err(e.msg); return -1; }
    return match ? 1 : 0;
}

/* ---------------- synthetic pack writers (tests + demos) ---------------- */
/* One shared container writer for both families: the on-disk layout is the
 * same; only the flag, the header field rules and the generation recipe
 * differ (ud_open / up_open are the specification, read side by side). */
typedef struct { const char *name; uint32_t rows, cols; const float *w; } tpw_tt;

static uint64_t tpw_align(uint64_t x) { return (x + UP_ALIGN - 1) / UP_ALIGN * UP_ALIGN; }

static int tpw_write_pack(const char *path, int family, int bits, uint32_t n, const tpw_tt *tt) {
    int GB = family == 32 ? ud_gbytes(bits) : up_gbytes(bits);
    ud_tensor *T = (ud_tensor *)calloc(n, sizeof(ud_tensor));
    uint8_t **cds = (uint8_t **)calloc(n, sizeof(uint8_t *));
    uint16_t **scs = (uint16_t **)calloc(n, sizeof(uint16_t *));
    if (!T || !cds || !scs) { free(T); free(cds); free(scs); return -1; }
    uint64_t tw = 0, tg = 0;
    for (uint32_t i = 0; i < n; i++) {
        snprintf(T[i].name, sizeof T[i].name, "%s", tt[i].name);
        T[i].rows = tt[i].rows;
        T[i].cols = tt[i].cols;
        T[i].ngr = (tt[i].cols + UP_G - 1) / UP_G;
        T[i].cbytes = (uint64_t)T[i].rows * T[i].ngr * (uint64_t)GB;
        T[i].sbytes = (uint64_t)T[i].rows * T[i].ngr * 2;
        tw += (uint64_t)T[i].rows * T[i].cols;
        tg += (uint64_t)T[i].rows * T[i].ngr;
        cds[i] = (uint8_t *)malloc((size_t)T[i].cbytes);
        scs[i] = (uint16_t *)malloc((size_t)T[i].sbytes);
        if (!cds[i] || !scs[i]) goto oom;
        for (uint32_t r = 0; r < T[i].rows; r++) {
            if (family == 32)
                ud_quant_row(tt[i].w + (size_t)r * T[i].cols, (int)T[i].cols, bits,
                             cds[i] + (size_t)r * T[i].ngr * GB, scs[i] + (size_t)r * T[i].ngr);
            else
                up_quant_row(tt[i].w + (size_t)r * T[i].cols, (int)T[i].cols, bits,
                             cds[i] + (size_t)r * T[i].ngr * GB, scs[i] + (size_t)r * T[i].ngr);
        }
    }
    {
        uint64_t hdr = 4 + 12 + 16 + 4 + 8ull * n + 8 + 4 + 24 + 8;
        for (uint32_t i = 0; i < n; i++) hdr += 2 + strlen(T[i].name) + 12 + 32;
        uint64_t body = tpw_align(hdr);
        uint64_t cur = body;
        for (uint32_t i = 0; i < n; i++) {
            T[i].coff = cur;
            cur = tpw_align(cur + T[i].cbytes);
            T[i].soff = cur;
            cur += T[i].sbytes;
            if (i + 1 < n) cur = tpw_align(cur);
        }
        uint64_t fsize = cur;
        /* generation: the family's recipe over the header parameters, the
         * tensor table, then codes and scales (ud_deep_check / up_deep_check) */
        uint64_t g;
        if (family == 32) g = ud_gen_prefix(bits, n, T);
        else {
            uint32_t bb = (uint32_t)bits;
            g = up_fnv(UP_FNV0, "NQ2U", 4);
            g = up_fnv(g, &bb, 4);
            g = up_fnv(g, &n, 4);
            for (uint32_t i = 0; i < n; i++) {
                g = up_fnv(g, T[i].name, strlen(T[i].name));
                g = up_fnv(g, &T[i].rows, 4);
                g = up_fnv(g, &T[i].cols, 4);
            }
        }
        for (uint32_t i = 0; i < n; i++) {
            g = up_fnv(g, cds[i], (size_t)T[i].cbytes);
            g = up_fnv(g, scs[i], (size_t)T[i].sbytes);
        }
        FILE *f = fopen(path, "wb");
        if (!f) goto oom;
        uint8_t *img = (uint8_t *)calloc(1, (size_t)fsize);
        if (!img) { fclose(f); goto oom; }
        uint8_t *p = img;
#define W4(v) do { uint32_t x = (uint32_t)(v); memcpy(p, &x, 4); p += 4; } while (0)
#define W8(v) do { uint64_t x = (uint64_t)(v); memcpy(p, &x, 8); p += 8; } while (0)
#define W2(v) do { uint16_t x = (uint16_t)(v); memcpy(p, &x, 2); p += 2; } while (0)
        memcpy(p, "NQ2\0", 4); p += 4;
        W4(3); W4(UP_G); W4(1u << bits); W8(tw); W8(tg); W4(n);
        for (uint32_t i = 0; i < n; i++) W8((uint64_t)T[i].rows * T[i].ngr);
        W8(g); W4(family);
        if (family == 32) { int hm = ud_hmax(bits); W4(bits); W4(hm); W4(hm); }
        else { W4(bits); W4(up_qmax(bits)); W4(up_off(bits)); }
        W4(1); W4(UP_ALIGN); W4(0); W8(body);
        for (uint32_t i = 0; i < n; i++) {
            size_t L = strlen(T[i].name);
            W2(L); memcpy(p, T[i].name, L); p += L;
            W4(T[i].rows); W4(T[i].cols); W4(T[i].ngr);
            W8(T[i].coff); W8(T[i].cbytes); W8(T[i].soff); W8(T[i].sbytes);
            memcpy(img + T[i].coff, cds[i], (size_t)T[i].cbytes);
            memcpy(img + T[i].soff, scs[i], (size_t)T[i].sbytes);
        }
#undef W4
#undef W8
#undef W2
        int bad = fwrite(img, 1, (size_t)fsize, f) != (size_t)fsize;
        fclose(f);
        free(img);
        if (bad) goto oom;
    }
    for (uint32_t i = 0; i < n; i++) { free(cds[i]); free(scs[i]); }
    free(cds); free(scs); free(T);
    return 0;
oom:
    for (uint32_t i = 0; i < n; i++) { free(cds[i]); free(scs[i]); }
    free(cds); free(scs); free(T);
    return -1;
}

/* Deterministic test weights (the harness's splitmix frand, reseeded). */
static uint64_t g_ts;
static float tpw_frand(void) {
    uint64_t z = (g_ts += 0x9e3779b97f4a7c15ull);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
    z ^= z >> 31;
    return (float)((z >> 11) * (1.0 / 9007199254740992.0)) * 2.f - 1.f;
}
static int tpw_make_pack(const char *path, int family, int bits) {
    enum { R1 = 5, C1 = 384, R2 = 3, C2 = 256 };
    float *w1 = (float *)malloc((size_t)R1 * C1 * sizeof(float));
    float *w2 = (float *)malloc((size_t)R2 * C2 * sizeof(float));
    if (!w1 || !w2) { free(w1); free(w2); return -1; }
    g_ts = 12345;
    for (int i = 0; i < R1 * C1; i++) w1[i] = tpw_frand() * 0.5f;
    for (int i = 0; i < R2 * C2; i++) w2[i] = tpw_frand() * 0.25f;
    tpw_tt tt[2] = { { "test.alpha", R1, C1, w1 }, { "test.beta", R2, C2, w2 } };
    int rc = tpw_write_pack(path, family, bits, 2, tt);
    free(w1); free(w2);
    return rc;
}
int tpw_test_make_udec_pack(const char *path, int bits) { return tpw_make_pack(path, 32, bits); }
int tpw_test_make_uniform_pack(const char *path) { return tpw_make_pack(path, 8, 8); }

/* ---------------- self-test ---------------- */
static int g_fail;
static void check(int ok, const char *what) {
    printf("selftest: %-64s %s\n", what, ok ? "PASS" : "FAIL");
    if (!ok) g_fail++;
}
/* Whole-file snapshot helpers for the reflective battery's byte-identity
 * pins (pillar files in the memfs store). */
static uint8_t *tpw_slurp(const char *path, size_t *len_out) {
    FILE *f = fopen(path, "rb");
    if (!f) return NULL;
    size_t cap = 4096, n = 0;
    uint8_t *buf = (uint8_t *)malloc(cap);
    if (!buf) { fclose(f); return NULL; }
    for (;;) {
        if (n == cap) { cap *= 2; uint8_t *g = (uint8_t *)realloc(buf, cap); if (!g) { free(buf); fclose(f); return NULL; } buf = g; }
        size_t got = fread(buf + n, 1, cap - n, f);
        n += got;
        if (got == 0) break;
    }
    fclose(f);
    *len_out = n;
    return buf;
}
static const char *const TPW_PILLAR_FILES[5] = {"personality.pchie", "preferences.pchie", "memory.pchie",
                                                "mood.pchie", "emotion.pchie"};
static int tpw_pillar_files_match(const char *dir, uint8_t *snap[5], size_t snaplen[5]) {
    for (int k = 0; k < 5; k++) {
        char path[1200];
        snprintf(path, sizeof path, "%s/%s", dir, TPW_PILLAR_FILES[k]);
        size_t n = 0;
        uint8_t *b = tpw_slurp(path, &n);
        int eq = b && snap[k] && n == snaplen[k] && memcmp(b, snap[k], n) == 0;
        free(b);
        if (!eq) return 0;
    }
    return 1;
}

static double rel_l2(const float *a, const float *b, size_t n) {
    double e = 0, d = 0;
    for (size_t i = 0; i < n; i++) { double t = (double)a[i] - b[i]; e += t * t; d += (double)b[i] * b[i]; }
    return sqrt(e / (d > 0 ? d : 1));
}

int tpw_selftest(void) {
    g_fail = 0;
    char why[512];

    /* libm spot checks (the smoke harness compares against host Math too) */
    check(fabs(exp(1.0) - 2.718281828459045) < 1e-12, "libm exp(1)");
    check(fabs(log(2.718281828459045) - 1.0) < 1e-12, "libm log(e)");
    check(fabs(sin(1.0) - 0.841470984807897) < 1e-12, "libm sin(1)");
    check(fabs(pow(2.0, 10.0) - 1024.0) < 1e-9, "libm pow(2,10)");
    check(fabs(tanh(0.5) - 0.462117157260010) < 1e-12, "libm tanh(0.5)");
    check(fabs(atan2(1.0, 2.0) - 0.463647609000806) < 1e-12, "libm atan2(1,2)");

    /* ---- UDEC8: the lead path ---- */
    check(tpw_test_make_udec_pack("selftest-udec8.nq2", TPW_DEFAULT_SEAT_BITS) == 0, "make synthetic UDEC8 pack");
    check(tpw_udec_open("selftest-udec8.nq2") == 0, "ud_open UDEC8");
    check(tpw_udec_bits() == 8 && tpw_udec_tensors() == 2, "UDEC8 header fields");
    check(tpw_udec_deep_check() == 0, "UDEC8 deep check (generation hash recomputed)");
    check(tpw_udec_load_tensor(0) == 0, "UDEC8 load tensor 0");
    {
        enum { R = 5, C = 384 };
        float *x = (float *)malloc((size_t)C * sizeof(float));
        float *ys = (float *)malloc((size_t)R * sizeof(float));
        float *yf = (float *)malloc((size_t)R * sizeof(float));
        float *yd = (float *)malloc((size_t)R * sizeof(float));
        float *w = (float *)malloc((size_t)C * sizeof(float));
        g_ts = 777;
        for (int k = 0; k < C; k++) x[k] = tpw_frand();
        check(tpw_udec_dtc_apply(TPW_UDTC_SPLIT, x, ys) == 0, "UDEC8 Split DTC apply");
        check(tpw_udec_dtc_apply(TPW_UDTC_FULL, x, yf) == 0, "UDEC8 full-table DTC apply");
        for (int r = 0; r < R; r++) {
            if (tpw_udec_decode_row((uint32_t)r, w)) { yd[r] = 0; continue; }
            double a = 0;
            for (int k = 0; k < C; k++) a += (double)w[k] * (double)x[k];
            yd[r] = (float)a;
        }
        check(rel_l2(ys, yd, R) <= 1e-6, "UDEC8 Split DTC within 1e-6 of dense control");
        check(rel_l2(yf, yd, R) <= 1e-6, "UDEC8 full lane within 1e-6 of dense control");
        free(x); free(ys); free(yf); free(yd); free(w);
    }
    tpw_udec_close();

    /* ---- UDEC12: the step-up ---- */
    check(tpw_test_make_udec_pack("selftest-udec12.nq2", 12) == 0, "make synthetic UDEC12 pack");
    check(tpw_udec_open("selftest-udec12.nq2") == 0 && tpw_udec_deep_check() == 0, "UDEC12 open + deep check");
    check(tpw_udec_load_tensor(1) == 0, "UDEC12 load tensor 1");
    {
        enum { R = 3, C = 256 };
        float *x = (float *)malloc((size_t)C * sizeof(float));
        float *ys = (float *)malloc((size_t)R * sizeof(float));
        float *yd = (float *)malloc((size_t)R * sizeof(float));
        float *w = (float *)malloc((size_t)C * sizeof(float));
        g_ts = 4242;
        for (int k = 0; k < C; k++) x[k] = tpw_frand();
        check(tpw_udec_dtc_apply(TPW_UDTC_SPLIT, x, ys) == 0, "UDEC12 Split DTC apply");
        for (int r = 0; r < R; r++) {
            if (tpw_udec_decode_row((uint32_t)r, w)) { yd[r] = 0; continue; }
            double a = 0;
            for (int k = 0; k < C; k++) a += (double)w[k] * (double)x[k];
            yd[r] = (float)a;
        }
        check(rel_l2(ys, yd, R) <= 1e-6, "UDEC12 Split DTC within 1e-6 of dense control");
        free(x); free(ys); free(yd); free(w);
    }
    tpw_udec_close();

    /* ---- uniform U8: the secondary path ---- */
    check(tpw_test_make_uniform_pack("selftest-u8.nq2") == 0, "make synthetic uniform U8 pack");
    check(tpw_upack_open("selftest-u8.nq2") == 0, "up_open U8");
    check(tpw_upack_deep_check() == 0, "U8 deep check");
    check(tpw_upack_load_tensor(0) == 0, "U8 load tensor 0");
    {
        enum { R = 5, C = 384 };
        float *x = (float *)malloc((size_t)C * sizeof(float));
        float *ydtc = (float *)malloc((size_t)R * sizeof(float));
        float *yd = (float *)malloc((size_t)R * sizeof(float));
        float *w = (float *)malloc((size_t)C * sizeof(float));
        g_ts = 31337;
        for (int k = 0; k < C; k++) x[k] = tpw_frand();
        check(tpw_u8dtc_dot_all(x, ydtc) == 0, "U8 DTC dot-all");
        for (int r = 0; r < R; r++) {
            if (tpw_upack_decode_row((uint32_t)r, w)) { yd[r] = 0; continue; }
            double a = 0;
            for (int k = 0; k < C; k++) a += (double)w[k] * (double)x[k];
            yd[r] = (float)a;
        }
        check(rel_l2(ydtc, yd, R) <= 1e-5, "U8 DTC within 1e-5 of dense control (fused rounding)");
        free(x); free(ydtc); free(yd); free(w);
    }
    tpw_upack_close();

    /* ---- being session: self, native seat, UDEC seat, journal ---- */
    check(tpw_being_open("selftest-self", "A small test being.") == 0, "being session open + load_self (memfs pillars)");
    check(tpw_being_seat("selftest-u8.nq2") == 0, "native seat path seats the uniform U8 pack");
    check(tpw_being_verify() == 1, "journal recompute matches after native seat");
    check(tpw_being_seat_udec("selftest-udec8.nq2") == 0, "UDEC8 directed into both hemispheres (adapter verifies)");
    check(tpw_being_verify() == 1, "journal recompute matches after UDEC seat");
    {
        tpw_binding b;
        int ok = tpw_interpreter_binding(&g_left, &b) && b.bound && b.family == 32 && b.bits == 8;
        check(ok, "left hemisphere holds the UDEC8 pack");
        ok = tpw_interpreter_binding(&g_right, &b) && b.bound && b.family == 32 && b.bits == 8;
        check(ok, "right hemisphere holds the UDEC8 pack");
    }
    check(tpw_being_journal_write("selftest-journal.jsonl") == 0, "journal JSONL written to the store");
    {
        uint8_t head[32];
        size_t nrec = 0;
        int ok = tpw_being_journal_verify("selftest-journal.jsonl", head, &nrec) == 0 && nrec > 0;
        check(ok, "journal file replays and verifies from the store");
    }
    tpw_being_close();

    /* ---- being sessions 2 and 3: the flag-32 extension battery ----
     * Session 2: the default pack seats through being_session_seat
     * (seat_all), the binding lands in the journal and replays, and a
     * corrupted copy is refused by the adapter bind without touching the
     * journal or the seated binding. Session 3 (a session seats once, so
     * the harness-level refusal needs an unseated session): the verifier
     * and the seat route refuse the corrupted pack, and the uniform seat
     * that follows proves the uniform route is unchanged. */
    uint64_t udec8_gen = 0;
    if (tpw_udec_open("selftest-udec8.nq2") == 0) { udec8_gen = tpw_udec_gen(); tpw_udec_close(); }
    check(udec8_gen != 0, "UDEC8 generation read back for the journal checks");
    {
        /* The stream verifier itself, at unit level: flag 32 accepted with
         * its identity intact, flag 8 accepted as before. */
        pchie_nq2_pack *pk = NULL;
        pchie_err e;
        pchie_err_clear(&e);
        int ok = pchie_nq2_open("selftest-udec8.nq2", &pk, &e) && pchie_nq2_bits(pk) == 8 &&
                 pchie_nq2_count(pk) == 2 && pchie_nq2_generation(pk) == udec8_gen;
        if (pk) pchie_nq2_close(pk);
        check(ok, "stream verifier opens the UDEC8 pack (flag 32, generation intact)");
        pk = NULL;
        pchie_err_clear(&e);
        ok = pchie_nq2_open("selftest-u8.nq2", &pk, &e) && pchie_nq2_bits(pk) == 8 && pchie_nq2_count(pk) == 2;
        if (pk) pchie_nq2_close(pk);
        check(ok, "stream verifier opens the uniform U8 pack as before");
    }
    check(tpw_being_open("selftest-self2", "A small test being.") == 0, "second being session open + load_self");
    check(tpw_being_seat("selftest-udec8.nq2") == 0, "harness seat route seats the UDEC8 pack (flag 32)");
    check(tpw_being_verify() == 1, "journal recompute matches after the harness UDEC8 seat");
    {
        tpw_binding b;
        int ok = tpw_interpreter_binding(&g_left, &b) && b.bound && b.family == 32 && b.bits == 8 && b.gen == udec8_gen;
        check(ok, "left hemisphere bound to the UDEC8 pack by the seat route");
        ok = tpw_interpreter_binding(&g_right, &b) && b.bound && b.family == 32 && b.bits == 8 && b.gen == udec8_gen;
        check(ok, "right hemisphere bound to the UDEC8 pack by the seat route");
    }
    {
        /* The binding must be IN the journal: a FEED_HEMI record carrying
         * this pack's generation and width, and a LOAD_PACK_DONE record
         * reporting the directed bind as bound. */
        char genhex[17];
        snprintf(genhex, sizeof genhex, "%016llx", (unsigned long long)udec8_gen);
        int feed_hemi = 0, load_done = 0;
        char desc[2048];
        for (size_t i = 0; i < g_sess.log.n; i++) {
            const char *ev = pchie_being_event_name(&g_sess.log.v[i]);
            pchie_being_describe(&g_sess.log.v[i], desc, sizeof desc);
            if (!strcmp(ev, "FEED_HEMI") && strstr(desc, genhex) && strstr(desc, "bits=8")) feed_hemi = 1;
            if (!strcmp(ev, "LOAD_PACK_DONE") && strstr(desc, "outcome=bound")) load_done = 1;
        }
        check(feed_hemi, "journal seals the UDEC8 seat identity (FEED_HEMI, generation + bits)");
        check(load_done, "journal seals the directed bind (LOAD_PACK_DONE, bound)");
    }
    check(tpw_being_journal_write("selftest-journal2.jsonl") == 0, "second journal JSONL written to the store");
    {
        uint8_t head[32];
        size_t nrec = 0;
        int ok = tpw_being_journal_verify("selftest-journal2.jsonl", head, &nrec) == 0 && nrec > 0;
        check(ok, "second journal file replays and verifies from the store");
    }
    {
        /* A corrupted UDEC pack: a copy of the good pack with one payload
         * byte flipped (offset 300 is inside tensor 0's codes; the body
         * starts at 256). Its header still parses, so only the UDEC
         * content verification (payload rules + generation recomputation)
         * can refuse it. */
        int made = 0;
        FILE *in = fopen("selftest-udec8.nq2", "rb");
        if (in) {
            fseek(in, 0, SEEK_END);
            long sz = ftell(in);
            fseek(in, 0, SEEK_SET);
            uint8_t *img = (uint8_t *)malloc((size_t)sz);
            if (img && sz > 400 && fread(img, 1, (size_t)sz, in) == (size_t)sz) {
                img[300] ^= 0xff;
                FILE *outf = fopen("selftest-udec8-corrupt.nq2", "wb");
                if (outf) { made = fwrite(img, 1, (size_t)sz, outf) == (size_t)sz; fclose(outf); }
            }
            free(img);
            fclose(in);
        }
        check(made, "corrupted UDEC8 copy written (one payload byte flipped)");
    }
    check(tpw_being_seat_udec("selftest-udec8-corrupt.nq2") != 0, "corrupted UDEC8 pack refused by the adapter bind");
    check(tpw_being_verify() == 1, "journal still verifies after the refusals (nothing sealed)");
    {
        tpw_binding b;
        int ok = tpw_interpreter_binding(&g_left, &b) && b.bound && b.family == 32 && b.gen == udec8_gen;
        check(ok, "the good UDEC8 binding survives the refused seat");
    }
    tpw_being_close();

    /* ---- being session 3: the verifier's refusal, in an unseated session ----
     * A session seats once (being_session's own rule), so the harness-level
     * refusal of the corrupted pack is proven here, where seat-once cannot
     * be the reason: the only refusal path left is the verifier's. The
     * uniform seat that follows proves the flag-32 extension left the
     * uniform route unchanged. */
    check(tpw_being_open("selftest-self3", "A small test being.") == 0, "third being session open + load_self");
    {
        pchie_nq2_pack *pk = NULL;
        pchie_err e;
        pchie_err_clear(&e);
        int ok = !pchie_nq2_open("selftest-udec8-corrupt.nq2", &pk, &e) && strstr(e.msg, "UDEC pack refused");
        if (pk) pchie_nq2_close(pk);
        check(ok, "stream verifier refuses the corrupted UDEC8 pack (UDEC deep check)");
    }
    check(tpw_being_seat("selftest-udec8-corrupt.nq2") != 0, "harness seat route refuses the corrupted UDEC8 pack");
    check(tpw_being_verify() == 1, "third journal verifies after the refusal (nothing sealed)");
    check(tpw_being_seat("selftest-u8.nq2") == 0, "harness seat route still seats the uniform U8 pack");
    {
        tpw_binding b;
        int ok = tpw_interpreter_binding(&g_left, &b) && b.bound && b.family == 8 && b.bits == 8;
        check(ok, "left hemisphere bound to the uniform U8 pack");
    }
    check(tpw_being_verify() == 1, "journal recompute matches after the uniform seat");
    tpw_being_close();

    /* ---- being session 4: the reflective functions battery (Stage C) ----
     * (a) mirror fails closed with no session (no body to reflect);
     * with a body open it reflects the body even with no avatar held,
     * and with only a proposed record the self-image layer stays
     * absent (the rewire of 2026-12-08); (b) decide, then mirror
     * returns both layers: the body wearing the record's garments,
     * and the decided record itself; (c) meditate
     * seals exactly one act event and the journal verifies; (d) contemplate
     * yields a PROPOSED pillar entry, not a decision, and the decide bypass
     * fails; (e) pillar files and the journal head are byte-identical
     * across mirror calls, and across meditate calls excepting the act
     * seals (journal length +1 per meditate, pillar files untouched). */
    check(tpw_being_mirror() != 0 && tpw_last_error()[0],
          "mirror fails closed with no session: no body to reflect (plain error)");
    check(tpw_being_open("selftest-self4", "A small test being.") == 0, "fourth being session open + load_self");
    {
        /* The rewire: with a body open and no avatar held at all, the
         * mirror reflects the body (the bootstrap AnimState, appearance
         * UNDECIDED, no garments recorded) and the self-image layer is
         * absent rather than invented. */
        int ok = tpw_being_mirror() == 0 && tpw_being_mirror_has_self_image() == 0 &&
                 tpw_being_mirror_body_appearance_state() == PCHIE_BODY_APPEARANCE_UNDECIDED &&
                 tpw_being_mirror_body_pos_x() == PCHIE_BODY_HOME_X &&
                 tpw_being_mirror_body_pos_y() == PCHIE_BODY_HOME_Y &&
                 tpw_being_mirror_body_facing() == PCHIE_FACING_DOWN &&
                 tpw_being_mirror_body_posture() == PCHIE_POSTURE_STANDING &&
                 tpw_being_mirror_body_activity() == PCHIE_ACTIVITY_IDLE &&
                 tpw_being_mirror_body_outfit_count() == 0 &&
                 tpw_being_mirror_body_accessory_count() == 0 &&
                 tpw_being_mirror_parts() == -1 && tpw_being_mirror_garments() == -1;
        check(ok, "mirror with no avatar reflects the bootstrapped body; the self-image layer is absent");
    }
    check(tpw_being_avatar_propose_default() == 0, "the default self-image is proposed");
    check(tpw_being_avatar_state() == PCHIE_ENTRY_PROPOSED, "avatar state is PROPOSED after the proposal");
    check(tpw_being_mirror() == 0 && tpw_being_mirror_has_self_image() == 0,
          "mirror with only a PROPOSED record still reflects the body; a proposal is not a self-image yet");
    check(tpw_being_avatar_decide() == 0, "the model decides its self-image (event 26 sealed)");
    check(tpw_being_avatar_state() == PCHIE_ENTRY_DECIDED, "avatar state is DECIDED after the decision");
    {
        char form[64];
        uint8_t dig[32];
        int nonzero = 0;
        int mirrored = tpw_being_mirror() == 0;
        if (mirrored && tpw_being_mirror_digest(dig) == 0) for (int i = 0; i < 32; i++) if (dig[i]) nonzero = 1;
        int ok = mirrored && tpw_being_mirror_form(form, sizeof form) == 0 &&
                 strcmp(form, "anthropomorphic") == 0 && tpw_being_mirror_parts() >= 7 &&
                 tpw_being_mirror_garments() >= 1 && nonzero;
        check(ok, "mirror returns the decided record (form, floor parts, dressed, digest)");
        /* ...and the body layer of the same mirror wears that record's
         * garments, read through the body at mirror time. */
        char g0[64], g1[64], g2[64];
        int body_ok = mirrored && tpw_being_mirror_has_self_image() == 1 &&
                      tpw_being_mirror_body_appearance_state() == PCHIE_BODY_APPEARANCE_DECIDED &&
                      tpw_being_mirror_body_outfit_count() == 3 &&
                      tpw_being_mirror_body_accessory_count() == 0 &&
                      tpw_being_mirror_body_outfit_name(0, g0, sizeof g0) == 0 && strcmp(g0, "shirt") == 0 &&
                      tpw_being_mirror_body_outfit_name(1, g1, sizeof g1) == 0 && strcmp(g1, "trousers") == 0 &&
                      tpw_being_mirror_body_outfit_name(2, g2, sizeof g2) == 0 && strcmp(g2, "shoes") == 0;
        check(body_ok, "the same mirror's body layer wears the decided record's garments (shirt, trousers, shoes)");
    }
    {
        /* (e) snapshot the pillar files (saved first, so all five exist),
         * then pin bytes + journal head/length across mirror calls. */
        pchie_err e;
        pchie_err_clear(&e);
        check(pchie_pillars_save(g_sess.pp, "selftest-self4", &e), "pillars saved for the reflective byte-identity pins");
        uint8_t *snap[5] = {0};
        size_t snaplen[5] = {0};
        int snapped = 1;
        for (int k = 0; k < 5; k++) {
            char path[1200];
            snprintf(path, sizeof path, "selftest-self4/%s", TPW_PILLAR_FILES[k]);
            snap[k] = tpw_slurp(path, &snaplen[k]);
            if (!snap[k]) snapped = 0;
        }
        check(snapped, "pillar file snapshots taken (all five present)");
        uint8_t head0[32], head1[32];
        pchie_metacognate_system_journal_head(&g_sess.sys, head0);
        size_t jlen0 = pchie_metacognate_system_journal_length(&g_sess.sys);
        for (int i = 0; i < 3; i++) tpw_being_mirror();
        pchie_metacognate_system_journal_head(&g_sess.sys, head1);
        check(pchie_metacognate_system_journal_length(&g_sess.sys) == jlen0 && memcmp(head0, head1, 32) == 0,
              "mirror is a pure read: journal head and length identical across mirror calls");
        check(tpw_pillar_files_match("selftest-self4", snap, snaplen),
              "pillar files byte-identical across a sequence of mirror calls");
        /* (c)+(e) meditate: exactly one act seal per call, journal verifies,
         * pillar files untouched. */
        size_t jlen_m0 = pchie_metacognate_system_journal_length(&g_sess.sys);
        check(tpw_being_meditate(3) == 0, "meditate assembles a meditation");
        check(pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_m0 + 1 &&
                  tpw_being_meditate_journal_length() == (int)jlen_m0 && tpw_being_meditate_journal_window() == 3,
              "meditate seals exactly one act event (23) and reports the journal it saw");
        check(tpw_being_verify() == 1, "journal verifies after the meditate act seal");
        check(tpw_pillar_files_match("selftest-self4", snap, snaplen),
              "pillar files byte-identical after a meditate (excepting the act seal)");
        size_t jlen_m1 = pchie_metacognate_system_journal_length(&g_sess.sys);
        check(tpw_being_meditate(3) == 0 && pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_m1 + 1 &&
                  tpw_pillar_files_match("selftest-self4", snap, snaplen),
              "a second meditate again seals exactly one act event and touches no pillar file");
        /* Mirror across the meditations: still a pure read. */
        pchie_metacognate_system_journal_head(&g_sess.sys, head0);
        size_t jlen_m2 = pchie_metacognate_system_journal_length(&g_sess.sys);
        tpw_being_mirror();
        pchie_metacognate_system_journal_head(&g_sess.sys, head1);
        check(pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_m2 && memcmp(head0, head1, 32) == 0 &&
                  tpw_pillar_files_match("selftest-self4", snap, snaplen),
              "mirror after meditate: journal and pillar files still byte-identical");
        for (int k = 0; k < 5; k++) free(snap[k]);
    }
    {
        /* (d) contemplate: proposal, not decision; the bypass fails. */
        size_t jlen_c0 = pchie_metacognate_system_journal_length(&g_sess.sys);
        check(tpw_being_contemplate(PCHIE_PILLAR_PREFERENCES, "focus", "proofs before speed",
                                   "the journal's arc shows haste costing rework twice") == 0,
              "contemplate completes and routes its proposal");
        check(pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_c0 + 2,
              "contemplate seals its act (24) plus only the proposal path's own propose record");
        const char *pv = NULL;
        int pstate = -1;
        int ok = pchie_pillars_get(g_sess.pp, PCHIE_PILLAR_PREFERENCES, "focus", &pv, &pstate) &&
                 pstate == PCHIE_ENTRY_PROPOSED && pv && strcmp(pv, "proofs before speed") == 0;
        check(ok, "the contemplated change sits PROPOSED in the pillar, undecided");
        check(tpw_being_contemplate_decide() != 0, "attempting to decide through the contemplation fails closed");
        pv = NULL; pstate = -1;
        pchie_pillars_get(g_sess.pp, PCHIE_PILLAR_PREFERENCES, "focus", &pv, &pstate);
        check(pstate == PCHIE_ENTRY_PROPOSED, "the bypass attempt decided nothing: still PROPOSED");
        check(tpw_being_contemplate(PCHIE_PILLAR_PREFERENCES, "x", "y", "") != 0,
              "contemplate refuses a proposal with no reasoning");
        check(tpw_being_verify() == 1, "journal verifies after the reflective battery");
    }
    tpw_being_close();

    /* ---- being session 5: the rest & dream battery ----
     * (a) the state machine fails closed from AWAKE (dream, wake) and on
     * repeated transitions; (b) rest/sleep seal events 27/28 and the dream
     * seals exactly one event-29 record whose selection the getters report;
     * (c) one dream per sleep; (d) waking from the dreamt sleep seals 30
     * then the 31 wake-ponder citation (JD's amendment) and reports the
     * debt as owed; (e) a dreamless wake seals 30 only; (f) DREAM-00
     * refuses; (g) DREAM-01's selection is chronological; (h) the journal
     * verifies throughout. */
    check(tpw_being_open("selftest-self5", "A small test being.") == 0, "fifth being session open + load_self");
    {
        /* The event code of the session journal's last captured record. */
        #define TPW_LAST_CODE() \
            ((g_sess.log.n && g_sess.log.v[g_sess.log.n - 1].len) ? (int)g_sess.log.v[g_sess.log.n - 1].payload[0] : -1)
        check(tpw_being_dream_state() == PCHIE_DREAM_STATE_AWAKE, "the dreamer starts AWAKE");
        check(tpw_being_dream(2, 0, 4, 0, 350, 42, 0) != 0 && tpw_last_error()[0],
              "dream while awake fails closed (plain error)");
        check(tpw_being_wake() != 0, "wake while awake fails closed");
        check(tpw_being_rest(60000) == 0 && tpw_being_dream_state() == PCHIE_DREAM_STATE_RESTING &&
                  TPW_LAST_CODE() == PCHIE_DREAM_EV_REST,
              "rest seals one REST act (27) and enters RESTING");
        check(tpw_being_rest(60000) != 0, "rest while resting fails closed");
        check(tpw_being_sleep(0) != 0, "sleep without a bound fails closed");
        check(tpw_being_sleep(480000) == 0 && tpw_being_sleep_id() == 1 &&
                  tpw_being_dream_state() == PCHIE_DREAM_STATE_SLEEPING && TPW_LAST_CODE() == PCHIE_DREAM_EV_SLEEP,
              "sleep seals one SLEEP act (28, id 1) and enters SLEEPING");
        check(tpw_being_sleep(480000) != 0, "sleep while sleeping fails closed");
        size_t jlen_d0 = pchie_metacognate_system_journal_length(&g_sess.sys);
        check(tpw_being_dream(2, 0, 4, 0, 350, 424242, 0) == 0 && tpw_being_dream_id() == 1 &&
                  tpw_being_dream_sleep_id() == 1 && tpw_being_dream_fragments() == 4 &&
                  tpw_being_dream_generated() == 0 && TPW_LAST_CODE() == PCHIE_DREAM_EV_DREAM &&
                  pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_d0 + 1,
              "the dream seals exactly one DREAM record (29): 4 fragments, 0 generated tokens");
        {
            int distinct = 1, inrange = 1;
            for (int i = 0; i < tpw_being_dream_fragments(); i++) {
                int f = tpw_being_dream_fragment(i);
                if (f < 0 || (size_t)f >= jlen_d0) inrange = 0;
                for (int j = i + 1; j < tpw_being_dream_fragments(); j++)
                    if (tpw_being_dream_fragment(j) == f) distinct = 0;
            }
            check(inrange && distinct, "mode 2 fragments are distinct journal indices inside the journal");
        }
        size_t jlen_d1 = pchie_metacognate_system_journal_length(&g_sess.sys);
        check(tpw_being_dream(2, 0, 4, 0, 350, 777, 0) != 0 &&
                  pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_d1,
              "a second dream in the same sleep fails closed and seals nothing");
        check(tpw_being_wake() == 0 && tpw_being_wake_dreamt() == 1 && tpw_being_wake_ponder_owed() == 1 &&
                  tpw_being_wake_dream_id() == 1 && tpw_being_dream_state() == PCHIE_DREAM_STATE_AWAKE,
              "waking from the dreamt sleep reports the wake-ponder debt (owed, not executed)");
        check(g_sess.log.n >= 2 && g_sess.log.v[g_sess.log.n - 2].payload[0] == PCHIE_DREAM_EV_WAKE &&
                  g_sess.log.v[g_sess.log.n - 1].payload[0] == PCHIE_DREAM_EV_PONDER_OWED,
              "the wake seals WAKE (30) then PONDER OWED (31), in that order");
        check(tpw_being_verify() == 1, "journal verifies after the dream and the citation");
        /* A dreamless sleep: WAKE only. */
        check(tpw_being_rest(60000) == 0 && tpw_being_sleep(480000) == 0 && tpw_being_sleep_id() == 2,
              "a second sleep begins (id 2)");
        size_t jlen_w0 = pchie_metacognate_system_journal_length(&g_sess.sys);
        check(tpw_being_wake() == 0 && tpw_being_wake_dreamt() == 0 && tpw_being_wake_ponder_owed() == 0 &&
                  pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_w0 + 1 &&
                  TPW_LAST_CODE() == PCHIE_DREAM_EV_WAKE,
              "waking from a dreamless sleep seals WAKE (30) only: no citation");
        /* DREAM-00 refuses; DREAM-01 replays chronologically. */
        check(tpw_being_rest(60000) == 0 && tpw_being_sleep(480000) == 0, "a third sleep begins");
        check(tpw_being_dream(0, 0, 4, 0, 350, 42, 0) != 0, "DREAM-00 makes no dream (refused at the boundary)");
        check(tpw_being_dream(1, 0, 3, 0, 0, 1, 0) == 0 && tpw_being_dream_fragments() == 3 &&
                  tpw_being_dream_fragment(0) < tpw_being_dream_fragment(1) &&
                  tpw_being_dream_fragment(1) < tpw_being_dream_fragment(2),
              "DREAM-01 replays the most recent fragments chronologically");
        check(tpw_being_wake() == 0 && tpw_being_wake_ponder_owed() == 1, "the chronological dream's wake owes its ponder");
        check(tpw_being_verify() == 1, "journal verifies after the rest & dream battery");
        #undef TPW_LAST_CODE
    }
    tpw_being_close();

    /* ---- being session 6: the body schema battery ----
     * (a) opening the session sealed exactly one BODY_BOOTSTRAP (33)
     * with the native 13-byte payload (the harness's neutral first
     * AnimState, home position, tick 0) and the snapshot reports it
     * with appearance UNDECIDED (zero digest, empty form, no
     * garments); (b) a step seals one BODY_STATE (32) with the
     * native 25-byte payload and moves/faces the body; a (0,0) step
     * refuses; a tick seals nothing; (c) an apply transition seals
     * and an out-of-range one refuses unsealed; (d) the expression
     * update composes the native descriptor and seals nothing;
     * (e) appearance reads through the avatar binding: a proposal
     * does not populate the body, a decision does (digest equal to
     * the mirror's, garments split outfit/accessories); (f) the six
     * components and the vocabulary getters speak the schema's own
     * words; (g) the journal verifies throughout. */
    check(tpw_being_open("selftest-self6", "A small test being.") == 0, "sixth being session open + load_self");
    {
        static const uint8_t want_boot[13] = {33, 0, 0, 0, 50, 0, 0, 0, 55, 0, 0, 0, 0};
        int boots = 0, boot_ok = 0;
        for (size_t i = 0; i < g_sess.log.n; i++) {
            if (g_sess.log.v[i].len && g_sess.log.v[i].payload[0] == PCHIE_BODY_EV_BOOTSTRAP) {
                boots++;
                if (g_sess.log.v[i].len == sizeof want_boot &&
                    memcmp(g_sess.log.v[i].payload, want_boot, sizeof want_boot) == 0) boot_ok = 1;
            }
        }
        check(boots == 1 && boot_ok,
              "session open sealed exactly one BODY_BOOTSTRAP (33), the native 13-byte payload");
        check(tpw_being_body_is_open() == 1 && tpw_being_body_snapshot() == 0, "the body is open; a snapshot is taken");
        uint8_t dig[32];
        int dig_zero = tpw_being_body_digest(dig) == 0;
        if (dig_zero) for (int i = 0; i < 32; i++) if (dig[i]) dig_zero = 0;
        char form[64];
        check(tpw_being_body_appearance_state() == PCHIE_BODY_APPEARANCE_UNDECIDED && dig_zero &&
                  tpw_being_body_form(form, sizeof form) == 0 && form[0] == '\0' &&
                  tpw_being_body_outfit_count() == 0 && tpw_being_body_accessory_count() == 0,
              "the bootstrap body reports appearance UNDECIDED (zero digest, no form, no garments)");
        check(tpw_being_body_pos_x() == PCHIE_BODY_HOME_X && tpw_being_body_pos_y() == PCHIE_BODY_HOME_Y &&
                  tpw_being_body_facing() == PCHIE_FACING_DOWN && tpw_being_body_posture() == PCHIE_POSTURE_STANDING &&
                  tpw_being_body_activity() == PCHIE_ACTIVITY_IDLE && tpw_being_body_animation() == PCHIE_CLIP_IDLE &&
                  tpw_being_body_frame() == 0 && tpw_being_body_tick_lo() == 0 && tpw_being_body_tick_hi() == 0,
              "the snapshot is the bootstrapped AnimState (home, standing idle, tick 0)");
        static const char *const want_parts[6] = {"head", "body", "arm_left", "arm_right", "leg_left", "leg_right"};
        static const int want_ax[6] = {16, 16, 6, 26, 12, 20};
        static const int want_ay[6] = {8, 24, 24, 24, 38, 38};
        int comps_ok = tpw_being_body_component_count() == 6;
        for (int i = 0; i < 6 && comps_ok; i++) {
            char part[64];
            comps_ok = tpw_being_body_comp_present(i) == 1 && tpw_being_body_comp_anchor_x(i) == want_ax[i] &&
                       tpw_being_body_comp_anchor_y(i) == want_ay[i] &&
                       tpw_being_body_comp_part(i, part, sizeof part) == 0 && strcmp(part, want_parts[i]) == 0;
        }
        check(comps_ok, "the six components are present, anchored, and named for their avatar-record parts");
        /* (b) a step: one 25-byte BODY_STATE with the native layout */
        static const uint8_t want_state[25] = {32, 0, 0, 0, 0x1f, 0, 0, 0, 53, 0, 0, 0, 55,
                                               2, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 1};
        size_t jlen_s0 = pchie_metacognate_system_journal_length(&g_sess.sys);
        int step_ok = tpw_being_body_step(3, 0) == 0 && tpw_being_body_snapshot() == 0 &&
                      tpw_being_body_pos_x() == 53 && tpw_being_body_pos_y() == 55 &&
                      tpw_being_body_facing() == PCHIE_FACING_RIGHT &&
                      tpw_being_body_activity() == PCHIE_ACTIVITY_WALKING &&
                      tpw_being_body_animation() == PCHIE_CLIP_WALK &&
                      tpw_being_body_tick_lo() == 1 &&
                      pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_s0 + 1 &&
                      g_sess.log.n && g_sess.log.v[g_sess.log.n - 1].len == sizeof want_state &&
                      memcmp(g_sess.log.v[g_sess.log.n - 1].payload, want_state, sizeof want_state) == 0;
        check(step_ok, "a step seals one BODY_STATE (32), the native 25-byte payload, and walks the body");
        size_t jlen_s1 = pchie_metacognate_system_journal_length(&g_sess.sys);
        check(tpw_being_body_step(0, 0) != 0 &&
                  pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_s1,
              "a (0,0) step refuses and seals nothing");
        check(tpw_being_body_tick() == 0 && tpw_being_body_snapshot() == 0 && tpw_being_body_tick_lo() == 2 &&
                  pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_s1,
              "a tick advances the deterministic tick and seals nothing");
        /* (c) apply: seals the transition; out-of-range refuses */
        int apply_ok = tpw_being_body_apply(PCHIE_BODY_FIELD_POSTURE | PCHIE_BODY_FIELD_ACTIVITY |
                                              PCHIE_BODY_FIELD_ANIMATION,
                                          0, 0, 0, PCHIE_POSTURE_SITTING, PCHIE_ACTIVITY_SITTING,
                                          PCHIE_CLIP_SIT) == 0 &&
                       tpw_being_body_snapshot() == 0 && tpw_being_body_posture() == PCHIE_POSTURE_SITTING &&
                       tpw_being_body_activity() == PCHIE_ACTIVITY_SITTING &&
                       tpw_being_body_animation() == PCHIE_CLIP_SIT &&
                       g_sess.log.n && g_sess.log.v[g_sess.log.n - 1].payload[0] == PCHIE_BODY_EV_STATE;
        check(apply_ok, "an apply transition seals one BODY_STATE (32) and sits the body down");
        size_t jlen_a1 = pchie_metacognate_system_journal_length(&g_sess.sys);
        check(tpw_being_body_apply(PCHIE_BODY_FIELD_POSTURE, 0, 0, 0, 99, 0, 0) != 0 &&
                  pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_a1,
              "an out-of-range transition refuses, fail closed, unsealed");
        /* (d) expression: the native descriptor, composed, unsealed */
        {
            uint8_t vals[PCHIE_EMOTION_COUNT] = {0};
            uint8_t sets[PCHIE_EMOTION_COUNT] = {0};
            vals[23] = 200; /* Joy, in the pillar vocabulary's order */
            sets[23] = 1;
            size_t jlen_e0 = pchie_metacognate_system_journal_length(&g_sess.sys);
            int expr_ok = tpw_being_body_update_expression(vals, sets) == 0 && tpw_being_body_snapshot() == 0 &&
                          tpw_being_body_expr_top() == 23 && tpw_being_body_expr_top_value() == 200 &&
                          tpw_being_body_expr_eye() == PCHIE_EYE_HAPPY_CLOSED &&
                          tpw_being_body_expr_mouth() == PCHIE_MOUTH_GRIN &&
                          tpw_being_body_expr_head() == PCHIE_HEAD_LEVEL &&
                          tpw_being_body_expr_posture_mod() == PCHIE_POSTURE_MOD_UPRIGHT &&
                          tpw_being_body_expr_arms() == PCHIE_ARMS_RAISED &&
                          tpw_being_body_expr_indicator() == PCHIE_INDICATOR_HEARTS &&
                          pchie_metacognate_system_journal_length(&g_sess.sys) == jlen_e0;
            check(expr_ok, "the expression update composes the native Joy descriptor and seals nothing");
        }
        /* (f) the vocabulary getters speak the schema's own words */
        {
            char nm[64];
            int names_ok = tpw_being_body_facing_name(PCHIE_FACING_RIGHT, nm, sizeof nm) == 0 &&
                               strcmp(nm, "right") == 0 &&
                           tpw_being_body_posture_name(PCHIE_POSTURE_SEATED_MEDITATION, nm, sizeof nm) == 0 &&
                               strcmp(nm, "seated_meditation") == 0 &&
                           tpw_being_body_activity_name(PCHIE_ACTIVITY_DREAMING, nm, sizeof nm) == 0 &&
                               strcmp(nm, "dreaming") == 0 &&
                           tpw_being_body_clip_name(PCHIE_CLIP_SLEEP, nm, sizeof nm) == 0 &&
                               strcmp(nm, "sleep") == 0 &&
                           tpw_being_body_indicator_name(PCHIE_INDICATOR_HEARTS, nm, sizeof nm) == 0 &&
                               strcmp(nm, "hearts") == 0 &&
                           tpw_being_body_facing_name(99, nm, sizeof nm) != 0;
            check(names_ok, "the name getters return the schema's vocabulary (and refuse out of range)");
        }
        /* (e) appearance through the avatar binding */
        check(tpw_being_avatar_propose_default() == 0 && tpw_being_body_snapshot() == 0 &&
                  tpw_being_body_appearance_state() == PCHIE_BODY_APPEARANCE_UNDECIDED,
              "a merely PROPOSED record does not populate the body");
        check(tpw_being_avatar_decide() == 0 && tpw_being_body_snapshot() == 0 &&
                  tpw_being_body_appearance_state() == PCHIE_BODY_APPEARANCE_DECIDED,
              "the DECIDED record populates the body's appearance at read time");
        {
            uint8_t bdig[32], mdig[32];
            int nz = 0;
            int ok = tpw_being_body_form(form, sizeof form) == 0 && strcmp(form, "anthropomorphic") == 0 &&
                     tpw_being_body_digest(bdig) == 0 && tpw_being_mirror() == 0 &&
                     tpw_being_mirror_digest(mdig) == 0 && memcmp(bdig, mdig, 32) == 0 &&
                     tpw_being_body_outfit_count() == 3 && tpw_being_body_accessory_count() == 0;
            if (ok) for (int i = 0; i < 32; i++) if (bdig[i]) nz = 1;
            char g0[64], g1[64], g2[64];
            ok = ok && nz && tpw_being_body_outfit_name(0, g0, sizeof g0) == 0 && strcmp(g0, "shirt") == 0 &&
                 tpw_being_body_outfit_name(1, g1, sizeof g1) == 0 && strcmp(g1, "trousers") == 0 &&
                 tpw_being_body_outfit_name(2, g2, sizeof g2) == 0 && strcmp(g2, "shoes") == 0;
            check(ok, "the decided appearance: form, the mirror's own digest, outfit split from the record");
        }
        check(tpw_being_verify() == 1, "journal verifies after the body battery");
    }
    tpw_being_close();

    /* ---- being session 6b: the wardrobe battery (Crew A, 2026-12-08) ----
     * The garment vocabulary is the engine's own table; a custom
     * proposal wears only words from it; the decision seals it and
     * the body record then reads exactly those garments. */
    check(tpw_being_open("selftest-self6b", "A small test being.") == 0, "wardrobe being session open + load_self");
    {
        char v0[64], v9[64];
        check(tpw_being_avatar_garment_vocab_count() == 10 &&
              tpw_being_avatar_garment_vocab_name(0, v0, sizeof v0) == 0 && strcmp(v0, "shirt") == 0 &&
              tpw_being_avatar_garment_vocab_name(9, v9, sizeof v9) == 0 && strcmp(v9, "cloak") == 0 &&
              tpw_being_avatar_garment_vocab_name(10, v9, sizeof v9) != 0,
              "wardrobe: the garment vocabulary is the engine's own ten words, refused out of range");
        check(tpw_being_avatar_propose_garments("tunic, trousers, boots, hat") == 0 &&
              tpw_being_avatar_state() == PCHIE_ENTRY_PROPOSED,
              "wardrobe: a chosen outfit is proposed from the vocabulary (event 25)");
        check(tpw_being_body_snapshot() == 0 &&
              tpw_being_body_appearance_state() == PCHIE_BODY_APPEARANCE_UNDECIDED,
              "wardrobe: a proposal alone dresses nobody; the body stays UNDECIDED");
        check(tpw_being_avatar_decide() == 0 && tpw_being_avatar_state() == PCHIE_ENTRY_DECIDED,
              "wardrobe: the decision seals the chosen outfit (event 26)");
        char g0[64], g1[64], g2[64], g3[64];
        check(tpw_being_body_snapshot() == 0 &&
              tpw_being_body_appearance_state() == PCHIE_BODY_APPEARANCE_DECIDED &&
              tpw_being_body_outfit_count() == 4 &&
              tpw_being_body_outfit_name(0, g0, sizeof g0) == 0 && strcmp(g0, "tunic") == 0 &&
              tpw_being_body_outfit_name(1, g1, sizeof g1) == 0 && strcmp(g1, "trousers") == 0 &&
              tpw_being_body_outfit_name(2, g2, sizeof g2) == 0 && strcmp(g2, "boots") == 0 &&
              tpw_being_body_outfit_name(3, g3, sizeof g3) == 0 && strcmp(g3, "hat") == 0,
              "wardrobe: the body record wears exactly the decided garments (tunic, trousers, boots, hat)");
        check(tpw_being_avatar_propose_garments("sweater") != 0 &&
              tpw_being_avatar_propose_garments("") != 0 &&
              tpw_being_avatar_propose_garments("shirt, shirt") != 0,
              "wardrobe: a word outside the vocabulary, an empty list, and a duplicate all refuse");
        check(tpw_being_verify() == 1, "journal verifies after the wardrobe battery");
    }
    tpw_being_close();


    /* ---- being session 7: the art studio battery ----
     * Determinism (same ops, same hash), undo/redo, symbolic inspect,
     * save + record hash, gallery display/remove, archive, replay. */
    check(tpw_being_open("selftest-self7", "A small test being.") == 0, "seventh being session open + load_self");
    {
        uint8_t h1[32], h2[32], hr[32];
        check(tpw_being_art_pixel(1, 1) != 0, "art: drawing before a canvas exists fails closed");
        check(tpw_being_art_create(32, 32) == 0 && tpw_being_art_width() == 32 && tpw_being_art_height() == 32,
              "art: a 32x32 canvas is created (event 48)");
        check(tpw_being_art_create(65, 32) != 0, "art: a 65-wide canvas refuses (bounded dimensions)");
        check(tpw_being_art_select(2) == 0 && tpw_being_art_pixel(3, 3) == 0 &&
              tpw_being_art_line(0, 0, 10, 0) == 0 && tpw_being_art_rect(5, 5, 12, 9, 1) == 0 &&
              tpw_being_art_circle(20, 20, 4, 0) == 0 && tpw_being_art_op_count() == 5,
              "art: select, pixel, line, rect and circle ops apply in order (event 49)");
        check(tpw_being_art_pixel_at(3, 3) == 2 && tpw_being_art_pixel_at(10, 0) == 2 &&
              tpw_being_art_pixel_at(7, 7) == 2 && tpw_being_art_pixel_at(31, 31) == 0,
              "art: pixels land where the ops put them");
        check(tpw_being_art_pixel(99, 0) != 0 && tpw_being_art_op_count() == 5,
              "art: an out-of-bounds pixel refuses and records no op");
        check(tpw_being_art_hash(h1) == 0, "art: the canvas content hash computes");
        check(tpw_being_art_erase(3, 3) == 0 && tpw_being_art_pixel_at(3, 3) == 0 &&
              tpw_being_art_undo() == 0 && tpw_being_art_pixel_at(3, 3) == 2 &&
              tpw_being_art_hash(h2) == 0 && memcmp(h1, h2, 32) == 0,
              "art: erase then undo restores the pixel and the hash (events 49, 50)");
        check(tpw_being_art_redo() == 0 && tpw_being_art_pixel_at(3, 3) == 0 &&
              tpw_being_art_undo() == 0 && tpw_being_art_pixel_at(3, 3) == 2,
              "art: redo reapplies, undo reverses again (event 51)");
        {
            char txt[8192];
            int need = tpw_being_art_inspect(txt, sizeof txt);
            check(need > 0 && strstr(txt, "INSPECT SYMBOLIC 1") && strstr(txt, "SIZE 32 32") &&
                  strstr(txt, "SHAPE line") && strstr(txt, "SHAPE circle") && strstr(txt, "ROW 0"),
                  "art: inspect returns the symbolic structured form (runs and named shapes)");
        }
        check(tpw_being_art_save("qweno", "First Study", "", 2, 1000, 0) == 0 && tpw_being_art_last_id() == 1 &&
              tpw_being_art_record_count() == 1 && tpw_being_art_record(1) == 0 &&
              tpw_being_art_record_origin() == 2 && tpw_being_art_record_revision() == 1 &&
              tpw_being_art_record_hash(hr) == 0 && memcmp(h1, hr, 32) == 0,
              "art: save seals a record (event 52) whose content hash equals the canvas hash");
        check(tpw_being_art_display(1, 3) == 0 && tpw_being_art_slot_artwork(3) == 1 &&
              tpw_being_art_display(1, 4) != 0,
              "art: display hangs the work in slot 3 (event 53); a second hang refuses");
        check(tpw_being_art_remove_display(3) == 0 && tpw_being_art_slot_artwork(3) == 0,
              "art: remove takes the work down (event 54)");
        check(tpw_being_art_replay(1) == 1 && tpw_being_art_hash(h2) == 0 && memcmp(h1, h2, 32) == 0,
              "art: replay of the saved ops reproduces the identical canvas and hash");
        {
            char nm[64], rm[64], kd[64];
            int studio = 0, easels = 0, per_room_ok = 1;
            const char *rooms[6] = {"living-room", "bedroom", "study", "studio", "kitchen", "meditation"};
            int counts[6] = {0, 0, 0, 0, 0, 0};
            for (int sl = 1; sl <= tpw_being_art_slot_count(); sl++) {
                if (tpw_being_art_slot_room(sl, rm, sizeof rm) != 0) { per_room_ok = 0; break; }
                for (int ri = 0; ri < 6; ri++) if (strcmp(rm, rooms[ri]) == 0) counts[ri]++;
                if (strcmp(rm, "studio") == 0) {
                    studio++;
                    if (tpw_being_art_slot_kind(sl, kd, sizeof kd) == 0 && strcmp(kd, "display-easel") == 0) easels++;
                }
            }
            for (int ri = 0; ri < 6; ri++) if (counts[ri] < 2) per_room_ok = 0;
            check(tpw_being_art_slot_count() == 15 && per_room_ok && studio == 4 && easels == 2 &&
                  tpw_being_art_slot_name(1, nm, sizeof nm) == 0 && strcmp(nm, "living-room-1") == 0 &&
                  tpw_being_art_slot_name(16, nm, sizeof nm) != 0,
                  "art: the slot registry is data: 15 slots, every room 2+, studio 4 with 2 display easels");
        }
        check(tpw_being_art_archive(1) == 0 && tpw_being_art_record(1) == 0 &&
              tpw_being_art_record_archived() == 1 && tpw_being_art_display(1, 2) != 0,
              "art: archive seals (event 55); an archived work cannot be displayed");
        check(tpw_being_verify() == 1, "journal verifies after the art studio battery");
    }
    tpw_being_close();

    printf("selftest: %s (%d failures)\n", g_fail ? "FAIL" : "ALL PASS", g_fail);
    (void)why;
    return g_fail;
}
