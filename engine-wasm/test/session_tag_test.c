/* session_tag_test.c - native test pinning the being session's own-turn
 * speaker tag byte-for-byte (Dec 10, 2026).
 *
 * The audit of Dec 9, 2026 (Crew X1, item 5.1) found that being_session.c
 * wrote its own-turn memory entry with the tag literal "being: " copied at
 * the OLD 5-byte length of the native tree's "pet: " tag, and an allocation
 * sized for the old tag: the entry that landed in MEMORY was "being"
 * immediately followed by the reply text, with no colon and no space, so
 * the classification rule documented in glimmer_process.h (entries whose
 * value starts with "being: " are the being's own earlier turns) could
 * never match an entry the session actually wrote. The fix copies the full
 * 7-byte tag into an allocation sized for it. This test drives one real
 * turn on a stub interpreter and pins the remembered own-turn entry to the
 * exact bytes "being: " + reply text: length, prefix, and full content.
 *
 * Build (native, from engine-wasm/; stock cc, no Emscripten):
 *   cc -O2 -std=gnu11 -ffp-contract=off -Wall \
 *      -Isrc -Isrc/ntse -Isrc/pchie/include \
 *      test/session_tag_test.c src/pchie/being_session.c \
 *      src/pchie/being_seat.c src/pchie/being_engine_setup.c \
 *      src/pchie/metacognate.c src/pchie/pillars.c src/pchie/chain.c \
 *      src/pchie/common.c src/pchie/sha256.c src/pchie/nq2_stream.c \
 *      src/pchie/interleave_text.c -lm -o /tmp/session_tag_test
 * MIT License, (c) 2026 Jaydee Wetwork / Wet Wafer Works. */
#define _POSIX_C_SOURCE 200809L
#define _DEFAULT_SOURCE
#include "pchie_c/being_session.h"
#include "pchie_c/being_seat.h"
#include "pchie_c/interleave_vision.h"
#include "pchie_c/pillars.h"
#include "pchie_c/sha256.h"
#include "pchie_c/state_table.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Link stubs for the two vendored-header surfaces the web port does not
 * carry sources for (state_table and interleave_vision are native-tree
 * modules; the wasm link leaves these symbols unprovided and no exported
 * path reaches them). The session turn under test never calls them; the
 * stubs exist only so the native link can close. */
void pchie_iv_stream_digest(const pchie_iv_stream *s, uint8_t out[32]) {
    (void)s;
    memset(out, 0, 32);
}
void pchie_st_coverage(const pchie_state_table *t, pchie_st_report *report) {
    (void)t;
    if (report) memset(report, 0, sizeof *report);
}
void pchie_st_digest(const pchie_state_table *t, uint8_t out[32]) {
    (void)t;
    memset(out, 0, 32);
}
uint32_t pchie_st_state(const pchie_state_table *t) {
    (void)t;
    return 0;
}
uint32_t pchie_st_peek(const pchie_state_table *t, uint32_t state, uint32_t symbol) {
    (void)t, (void)symbol;
    return state;
}
uint64_t pchie_st_steps(const pchie_state_table *t) {
    (void)t;
    return 0;
}
bool pchie_st_step(pchie_state_table *t, uint32_t symbol, uint32_t *from_out, uint32_t *to_out, pchie_err *err) {
    (void)t, (void)symbol, (void)from_out, (void)to_out, (void)err;
    return false;
}

static int g_fail = 0;
static void check(bool ok, const char *what) {
    printf("[SESSION-TAG] %-74s %s\n", what, ok ? "PASS" : "FAIL");
    if (!ok) ++g_fail;
}

/* ---- synthetic pack writer (the same writer shape as the native tree's
 * session test: one tensor, one group of 128 weights, uniform flag 8) ---- */
static uint64_t fnv1a(uint64_t h, const void *data, size_t n) {
    const uint8_t *b = data;
    for (size_t i = 0; i < n; ++i) {
        h ^= b[i];
        h *= 1099511628211ull;
    }
    return h;
}
static uint64_t fnv_u32le(uint64_t h, uint32_t v) {
    const uint8_t b[4] = {(uint8_t)v, (uint8_t)(v >> 8), (uint8_t)(v >> 16), (uint8_t)(v >> 24)};
    return fnv1a(h, b, 4);
}
static void w32(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)(v >> 8);
    p[2] = (uint8_t)(v >> 16);
    p[3] = (uint8_t)(v >> 24);
}
static void w64(uint8_t *p, uint64_t v) {
    w32(p, (uint32_t)v);
    w32(p + 4, (uint32_t)(v >> 32));
}
static uint64_t al256(uint64_t x) { return (x + 255) / 256 * 256; }

static bool write_pack(const char *path, int bits) {
    static const char name[] = "w.weight";
    const uint32_t rows = 1, cols = 128;
    const size_t cbytes = (size_t)bits * 16, sbytes = 2;
    uint8_t codes[128], scales[2];
    for (size_t k = 0; k < cbytes; ++k) codes[k] = (uint8_t)(k * 7 + 3 + bits);
    for (size_t k = 0; k < sbytes; ++k) scales[k] = (uint8_t)(0x30 + k);
    uint64_t gen = 1469598103934665603ull;
    gen = fnv1a(gen, "NQ2U", 4);
    gen = fnv_u32le(gen, (uint32_t)bits);
    gen = fnv_u32le(gen, 1);
    gen = fnv1a(gen, name, strlen(name));
    gen = fnv_u32le(gen, rows);
    gen = fnv_u32le(gen, cols);
    gen = fnv1a(gen, codes, cbytes);
    gen = fnv1a(gen, scales, sbytes);
    const uint64_t hdr = 4 + 12 + 16 + 4 + 8 + 8 + 4 + 24 + 8 + 2 + strlen(name) + 12 + 32;
    const uint64_t body = al256(hdr);
    const uint64_t coff = body, soff = al256(coff + cbytes), total = al256(soff + sbytes);
    uint8_t *img = calloc(1, (size_t)total);
    if (!img) return false;
    uint8_t *p = img;
    memcpy(p, "NQ2\0", 4);
    p += 4;
    w32(p, 3);
    w32(p + 4, 128);
    w32(p + 8, 1u << bits);
    p += 12;
    w64(p, 128);
    w64(p + 8, 1);
    p += 16;
    w32(p, 1);
    p += 4;
    w64(p, 1);
    p += 8;
    w64(p, gen);
    p += 8;
    w32(p, 8); /* flags: uniform */
    p += 4;
    w32(p, (uint32_t)bits);
    w32(p + 4, (1u << bits) - 1);
    w32(p + 8, 1u << (bits - 1));
    w32(p + 12, 1);
    w32(p + 16, 256);
    w32(p + 20, 0);
    p += 24;
    w64(p, body);
    p += 8;
    const uint16_t L = (uint16_t)strlen(name);
    p[0] = (uint8_t)L;
    p[1] = (uint8_t)(L >> 8);
    p += 2;
    memcpy(p, name, L);
    p += L;
    w32(p, rows);
    w32(p + 4, cols);
    w32(p + 8, 1);
    p += 12;
    w64(p, coff);
    w64(p + 8, cbytes);
    w64(p + 16, soff);
    w64(p + 24, sbytes);
    memcpy(img + coff, codes, cbytes);
    memcpy(img + soff, scales, sbytes);
    FILE *f = fopen(path, "wb");
    if (!f) {
        free(img);
        return false;
    }
    const bool ok = fwrite(img, 1, (size_t)total, f) == (size_t)total && fclose(f) == 0;
    free(img);
    return ok;
}

/* ---- the stub interpreter: a deterministic reply from the sample bytes ---- */
typedef struct {
    char label[16];
    int swaps;
} stub_t;
static bool stub_swap(void *self, pchie_err *err) {
    (void)err;
    ++((stub_t *)self)->swaps;
    return true;
}
static bool stub_interpret(void *self, const pchie_rec_feed *feed, pchie_rec_reading *out, pchie_err *err) {
    (void)self, (void)feed, (void)out;
    if (err) pchie_err_set(err, "stub: feeds are not used here");
    return false;
}
static bool stub_interpret_sample(void *self, int pillar, const uint8_t *sample, size_t len, pchie_rec_reading *out,
                                  pchie_err *err) {
    stub_t *st = self;
    (void)err;
    uint8_t d[32];
    char hx[65];
    pchie_sha256(sample, len, d);
    pchie_being_hex(d, 8, hx);
    pchie_rec_reading_free(out);
    pchie_rec_reading_init(out);
    if (!pchie_buf_printf(&out->text, "stub-%s heard pillar %d (sample %s, %zu bytes, swap %d)", st->label, pillar, hx,
                          len, st->swaps))
        return false;
    pchie_sha256(out->text.data, out->text.len, out->digest);
    return true;
}
static const char *stub_name(const void *self) { return ((const stub_t *)self)->label; }
static void stub_destroy(void *self) { free(self); }
static bool stub_load_pack(void *self, const char *path, pchie_err *err) {
    (void)self;
    FILE *f = fopen(path, "rb");
    if (!f) {
        if (err) pchie_err_set(err, "stub: cannot open %s", path);
        return false;
    }
    fclose(f);
    return true;
}
static const pchie_rec_interp_ops stub_ops = {stub_swap, stub_interpret, stub_interpret_sample, stub_name, stub_destroy,
                                              stub_load_pack};
static pchie_rec_interpreter make_stub(const char *label) {
    stub_t *st = calloc(1, sizeof *st);
    if (st) snprintf(st->label, sizeof st->label, "%s", label);
    return (pchie_rec_interpreter){&stub_ops, st};
}
static bool meta_compose(void *self, const char *query, const pchie_rec_reading *l, const pchie_rec_reading *r,
                         pchie_buf *answer, pchie_err *err) {
    (void)self, (void)query, (void)r, (void)err;
    return pchie_buf_append(answer, l->text.data, l->text.len);
}
static const char *meta_name(const void *self) {
    (void)self;
    return "stub-metacognate";
}
static const pchie_metacognate_ops meta_ops = {meta_compose, meta_name, NULL};

/* ---- the memory sample framing: u32be key len | key | u32be value len | value ---- */
static uint32_t rd32be(const uint8_t *p) {
    return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | (uint32_t)p[3];
}
static size_t sample_values(const pchie_buf *s, const char **vals, size_t *lens, size_t cap) {
    size_t n = 0;
    const uint8_t *p = (const uint8_t *)s->data;
    const uint8_t *end = p + s->len;
    while (p < end && n < cap) {
        if (end - p < 4) return 0;
        const uint32_t kl = rd32be(p);
        p += 4;
        if ((size_t)(end - p) < kl + 4) return 0;
        p += kl;
        const uint32_t vl = rd32be(p);
        p += 4;
        if ((size_t)(end - p) < vl) return 0;
        vals[n] = (const char *)p;
        lens[n] = vl;
        ++n;
        p += vl;
    }
    return n;
}

int main(void) {
    const char *PACK8 = "session-tag-u8.nq2";
    check(write_pack(PACK8, 8), "synthetic U8 pack written");
    pchie_err err;
    pchie_err_clear(&err);

    static pchie_being_session a;
    pchie_metacognate meta = {&meta_ops, NULL};
    check(pchie_being_session_open(&a, make_stub("left"), make_stub("right"), meta, 8, &err), "session opens");
    check(pchie_being_session_seat(&a, PACK8, NULL, NULL, &err), "the U8 pack seats");
    check(pchie_being_session_load_self(&a, NULL, NULL, &err), "the self comes home (no folder)");

    pchie_buf reply;
    pchie_buf_init(&reply);
    check(pchie_being_session_turn(&a, PCHIE_IV_LEFT, "hello being", &reply, &err), "turn 1 runs");
    const char *rtext = pchie_buf_cstr(&reply);
    check(rtext && strncmp(rtext, "stub-left heard pillar ", 23) == 0, "the reply is the left stub's reading");
    check(pchie_being_session_verify(&a), "the captured records recompute to the live head");

    /* The pin: MEMORY holds the user line and the own-turn entry, and the
     * own-turn entry is exactly "being: " + the reply text, byte for byte. */
    pchie_buf sample;
    pchie_buf_init(&sample);
    check(pchie_pillars_sample(a.pp, PCHIE_PILLAR_MEMORY, 64, &sample, &err), "the MEMORY sample reads");
    const char *vals[8];
    size_t lens[8];
    const size_t n = sample_values(&sample, vals, lens, 8);
    check(n == 2, "two memory entries after one turn");
    if (n == 2 && rtext) {
        check(lens[0] == strlen("user: hello being") && memcmp(vals[0], "user: hello being", lens[0]) == 0,
              "entry 1 is the user line under its \"user: \" prefix, as written");
        const size_t want = 7 + strlen(rtext);
        char *expect = malloc(want + 1);
        bool pinned = false;
        if (expect) {
            memcpy(expect, "being: ", 7);
            memcpy(expect + 7, rtext, strlen(rtext) + 1);
            pinned = lens[1] == want && memcmp(vals[1], expect, want) == 0;
            free(expect);
        }
        check(pinned, "entry 2 is exactly \"being: \" + the reply text, byte for byte");
        check(!(lens[1] > 5 && memcmp(vals[1], "being", 5) == 0 && vals[1][5] != ':'),
              "entry 2 is NOT the truncated \"being<reply>\" form");
    }
    pchie_buf_free(&sample);
    pchie_buf_free(&reply);
    pchie_being_session_close(&a);
    remove(PACK8);

    printf("[SESSION-TAG] %s (%d failures)\n", g_fail == 0 ? "ALL PASS" : "FAILURES", g_fail);
    return g_fail == 0 ? 0 : 1;
}
