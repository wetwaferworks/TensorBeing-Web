/* gen_op_test.c - native test for the GENERATE harness op (being_gen.c).
 *
 * Drives the module with a STUB forward pass and STUB tokenizer implementing
 * the dependency contracts (qwen_fwd.h / qwen_tok.h signatures), so the lane
 * is provable before the real crews' implementations land. The stubs are
 * deterministic functions of (push count, last token): same inputs, same
 * logits, every run.
 *
 * Proves:
 *  1. Determinism: same seed + same prompt + same pack gives identical token
 *     ids across two runs, AND identical GENERATE seal payload bytes. The two
 *     runs use journals with DIFFERENT prior history, so their chain heads
 *     legitimately differ; what is compared is the produced ids and the full
 *     seal payload bytes (the payload carries no chain link, by design; the
 *     chain head is the link, and it is checked to differ).
 *  2. Seal verification: the journal containing a GENERATE record passes the
 *     existing replay verifier (pchie_chain_verify), and a tampered copy of
 *     the record fails it.
 *  3. Stop reasons: EOS stop and max_tokens stop land in the seal.
 *  4. Fail closed: bad parameters and an empty prompt fail with -1 and seal
 *     nothing (journal length unchanged).
 *
 * Build (native, from engine-wasm/):
 *   cc -std=gnu11 -Wall -Wextra -Isrc/pchie/include -Isrc \
 *      src/pchie/being_gen.c src/pchie/chain.c src/pchie/common.c \
 *      src/pchie/sha256.c test/gen_op_test.c -lm -o /tmp/gen_op_test
 * MIT License, (c) 2026 Jaydee Wetwork / Wet Wafer Works. */
#include "pchie_c/chain.h"
#include "pchie_c/common.h"
#include "pchie_c/gen.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ================= the stubs ================= */

/* Stub tokenizer: byte level. Token id = byte value + 1 (so NUL never
 * appears); decode is the inverse. Refuses bytes >= 0x80 (the stub's one
 * honest limitation) and capacity overflows. */
struct qwen_tok {
    int unused;
};
int qwen_tok_encode(const qwen_tok *t, const char *text, int len, int *out, int cap) {
    (void)t;
    if (!text || len < 0) return -1;
    if (len > cap) return -1;
    for (int i = 0; i < len; ++i) {
        const unsigned char c = (unsigned char)text[i];
        if (c >= 0x80) return -1;
        out[i] = (int)c + 1;
    }
    return len;
}
int qwen_tok_decode(const qwen_tok *t, const int *ids, int n, char *out, int cap) {
    (void)t;
    if (n < 0 || n + 1 > cap) return -1;
    for (int i = 0; i < n; ++i) out[i] = (char)(ids[i] - 1);
    out[n] = '\0';
    return n;
}

/* Stub forward: vocab is the real Qwen size so the default EOS ids are in
 * range. Logits are a deterministic hash field over (token id, last pushed
 * token, push count), with one preferred token boosted per step. When the
 * push count reaches stub_eos_at_push, <|im_end|> gets an overwhelming logit,
 * so a generation stops by EOS at a predictable point. */
#define STUB_VOCAB 151936
struct qwen_fwd {
    float *logits;
    int pushes;
    int last;
};
static int stub_eos_at_push = -1; /* push count at which EOS wins; -1 = never */

static uint64_t stub_hash(uint64_t x) {
    x += 0x9E3779B97F4A7C15ull;
    x = (x ^ (x >> 30)) * 0xBF58476D1CE4E5B9ull;
    x = (x ^ (x >> 27)) * 0x94D049BB133111EBull;
    return x ^ (x >> 31);
}
static qwen_fwd *stub_fwd_new(void) {
    qwen_fwd *f = calloc(1, sizeof *f);
    f->logits = malloc(STUB_VOCAB * sizeof *f->logits);
    f->last = -1;
    return f;
}
int qwen_fwd_reset(qwen_fwd *f) {
    f->pushes = 0;
    f->last = -1;
    return 0;
}
int qwen_fwd_push(qwen_fwd *f, int token) {
    if (token < 0 || token >= STUB_VOCAB) return -1;
    f->pushes++;
    f->last = token;
    return 0;
}
const float *qwen_fwd_logits(const qwen_fwd *f) {
    qwen_fwd *m = (qwen_fwd *)f; /* the stub fills its scratch in place */
    for (int i = 0; i < STUB_VOCAB; ++i) {
        const uint64_t h = stub_hash((uint64_t)i * 0x100000001B3ull ^ (uint64_t)(f->last + 1) * 0x9E37ull ^
                                     (uint64_t)f->pushes * 0xC2B2AE3D27D4EB4Full);
        m->logits[i] = (float)((double)(h >> 40) / 16777216.0 * 4.0 - 2.0); /* [-2, 2) */
    }
    const int preferred = 200 + (int)(stub_hash((uint64_t)f->pushes ^ (uint64_t)(f->last + 7)) % 400);
    m->logits[preferred] += 3.0f;
    if (stub_eos_at_push >= 0 && f->pushes >= stub_eos_at_push) m->logits[PCHIE_GEN_EOS_IM_END] = 30.0f;
    return m->logits;
}
int qwen_fwd_vocab_size(const qwen_fwd *f) {
    (void)f;
    return STUB_VOCAB;
}
unsigned long long qwen_fwd_generation(const qwen_fwd *f) {
    (void)f;
    return 7; /* the stub pack's generation */
}

/* ================= journal capture (for replay verify) ================= */
#define CAP_MAX 16
typedef struct {
    pchie_chain_record recs[CAP_MAX];
    uint8_t *payloads[CAP_MAX];
    size_t n;
} capture;
static void capture_cb(void *ctx, const pchie_hash_chain *c, const pchie_chain_record *r) {
    (void)c;
    capture *cap = ctx;
    if (!r || cap->n >= CAP_MAX) return;
    cap->payloads[cap->n] = malloc(r->payload_len ? r->payload_len : 1);
    memcpy(cap->payloads[cap->n], r->payload, r->payload_len);
    cap->recs[cap->n].kind = r->kind;
    cap->recs[cap->n].payload = cap->payloads[cap->n];
    cap->recs[cap->n].payload_len = r->payload_len;
    cap->n++;
}

/* ================= the test rig ================= */
static int failures = 0;
#define CHECK(cond, msg)                                                                                              \
    do {                                                                                                              \
        if (!(cond)) {                                                                                                \
            printf("FAIL: %s (line %d)\n", msg, __LINE__);                                                            \
            failures++;                                                                                               \
        }                                                                                                             \
    } while (0)

/* Run one full generation on a fresh handle over the given journal. Collects
 * the produced ids into ids_out. Returns the token count, or -1 on failure. */
static int run_generation(pchie_hash_chain *journal, const char *prompt, unsigned long long seed, int max_tokens,
                          int temp_milli, int top_k, int top_p_milli, int *ids_out, int *stop_out) {
    qwen_tok tok = {0};
    qwen_fwd *f = stub_fwd_new();
    pchie_gen *g = NULL;
    pchie_err err;
    pchie_err_clear(&err);
    if (pchie_gen_open(&g, journal, f, &tok, &err) != 0) {
        printf("open failed: %s\n", err.msg);
        return -1;
    }
    if (pchie_gen_begin(g, prompt, seed, max_tokens, temp_milli, top_k, top_p_milli, &err) != 0) {
        printf("begin failed: %s\n", err.msg);
        pchie_gen_close(g);
        return -1;
    }
    int n = 0;
    while (pchie_gen_state(g) == PCHIE_GEN_STATE_GENERATING) {
        const int t = pchie_gen_next(g);
        if (t < 0) {
            printf("next failed mid-generation: %s\n", pchie_gen_error(g));
            pchie_gen_close(g);
            return -1;
        }
        ids_out[n++] = t;
    }
    if (pchie_gen_state(g) != PCHIE_GEN_STATE_DONE) {
        printf("generation did not finish DONE\n");
        pchie_gen_close(g);
        return -1;
    }
    if (stop_out) *stop_out = pchie_gen_stop_reason(g);
    const int *borrowed = NULL;
    int borrowed_n = 0;
    if (pchie_gen_output_ids(g, &borrowed, &borrowed_n) != 0 || borrowed_n != n ||
        memcmp(borrowed, ids_out, (size_t)n * sizeof(int)) != 0) {
        printf("output_ids disagrees with the streamed ids\n");
        pchie_gen_close(g);
        return -1;
    }
    pchie_gen_close(g);
    free(f->logits);
    free(f);
    return n;
}

static uint32_t rd_u32be(const uint8_t *p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}
static uint64_t rd_u64be(const uint8_t *p) {
    return ((uint64_t)rd_u32be(p) << 32) | (uint64_t)rd_u32be(p + 4);
}

int main(void) {
    const char *prompt = "The being opens its eyes and says:";
    const int prompt_len = (int)strlen(prompt);
    int ids_a[64], ids_b[64], ids_c[64];
    int stop = -1;

    /* ---- Run A: greedy, fresh journal ---- */
    stub_eos_at_push = prompt_len + 6; /* EOS wins on the 7th produced token */
    pchie_hash_chain chain_a;
    pchie_chain_init_sha256(&chain_a);
    capture cap_a = {0};
    chain_a.observer = capture_cb;
    chain_a.observer_ctx = &cap_a;
    const int na = run_generation(&chain_a, prompt, 42, 64, 0, 0, 0, ids_a, &stop);
    CHECK(na == 7, "run A produces 7 tokens (6 + EOS)");
    CHECK(stop == PCHIE_GEN_STOP_EOS, "run A stops by EOS");
    CHECK(ids_a[na - 1] == PCHIE_GEN_EOS_IM_END, "run A's last token is <|im_end|>");
    CHECK(pchie_chain_length(&chain_a) == 1, "run A seals exactly one record");
    CHECK(cap_a.n == 1 && cap_a.recs[0].payload[0] == PCHIE_GEN_EV_GENERATE, "run A's record is GENERATE (34)");

    /* ---- Run B: greedy, same everything, journal with prior history ---- */
    pchie_hash_chain chain_b;
    pchie_chain_init_sha256(&chain_b);
    capture cap_b = {0};
    chain_b.observer = capture_cb;
    chain_b.observer_ctx = &cap_b;
    {
        const uint8_t dummy[3] = {99, 1, 2}; /* some earlier session fact */
        const pchie_chain_record dr = {PCHIE_REC_CUSTOM, dummy, sizeof dummy};
        const char *cerr = NULL;
        CHECK(pchie_chain_append(&chain_b, &dr, &cerr), "dummy record appends");
    }
    const int nb = run_generation(&chain_b, prompt, 42, 64, 0, 0, 0, ids_b, &stop);
    CHECK(nb == na, "run B produces the same token count");
    CHECK(memcmp(ids_a, ids_b, (size_t)na * sizeof(int)) == 0, "DETERMINISM: identical token ids across runs");
    CHECK(cap_b.n == 2, "run B's journal holds dummy + GENERATE");
    const pchie_chain_record *ga = &cap_a.recs[0], *gb = &cap_b.recs[1];
    CHECK(ga->payload_len == gb->payload_len && memcmp(ga->payload, gb->payload, ga->payload_len) == 0,
          "DETERMINISM: identical GENERATE seal payload bytes across different journal histories");
    uint8_t head_a[32], head_b[32];
    pchie_chain_head(&chain_a, head_a);
    pchie_chain_head(&chain_b, head_b);
    CHECK(memcmp(head_a, head_b, 32) != 0, "chain heads differ (the prior history is the legitimate difference)");

    /* ---- the seal payload says what the contract says ---- */
    const uint8_t *p = ga->payload;
    CHECK(ga->payload_len == 70 + (size_t)na * 4, "payload length matches the layout");
    CHECK(rd_u64be(p + 1) == 7, "payload: pack generation 7");
    CHECK(rd_u64be(p + 9) == 42, "payload: seed 42");
    CHECK(rd_u32be(p + 17) == (uint32_t)prompt_len, "payload: prompt token count (byte tokenizer: one per byte)");
    CHECK(rd_u32be(p + 53) == 0 && rd_u32be(p + 57) == 0 && rd_u32be(p + 61) == 0, "payload: greedy parameters");
    CHECK(rd_u32be(p + 65) == (uint32_t)na, "payload: produced token count");
    CHECK(p[69] == PCHIE_GEN_STOP_EOS, "payload: stop reason EOS");
    bool ids_match = true;
    for (int i = 0; i < na; ++i)
        if ((int)rd_u32be(p + 70 + (size_t)i * 4) != ids_a[i]) ids_match = false;
    CHECK(ids_match, "payload: the sealed ids are the produced ids, in order");

    /* ---- replay verify: the existing path, with a GENERATE record in it ---- */
    {
        pchie_hash_chain scratch;
        pchie_chain_init_sha256(&scratch);
        const pchie_chain_verify_result vr = pchie_chain_verify(&scratch, cap_b.recs, cap_b.n, head_b, 32);
        CHECK(vr.ok, "journal replay-verify passes with a GENERATE record in it");
        /* tamper: flip one sealed token id byte; verify must fail */
        uint8_t *evil = malloc(gb->payload_len);
        memcpy(evil, gb->payload, gb->payload_len);
        evil[gb->payload_len - 1] ^= 0xFF;
        pchie_chain_record tampered[2] = {cap_b.recs[0], cap_b.recs[1]};
        tampered[1].payload = evil;
        pchie_hash_chain scratch2;
        pchie_chain_init_sha256(&scratch2);
        const pchie_chain_verify_result vr2 = pchie_chain_verify(&scratch2, tampered, 2, head_b, 32);
        CHECK(!vr2.ok, "tampered GENERATE record fails replay-verify");
        free(evil);
    }

    /* ---- sampled determinism: temperature + top-k + top-p, same seed ---- */
    stub_eos_at_push = prompt_len + 10;
    pchie_hash_chain chain_c, chain_d;
    pchie_chain_init_sha256(&chain_c);
    pchie_chain_init_sha256(&chain_d);
    const int nc = run_generation(&chain_c, prompt, 123456789ull, 64, 800, 50, 950, ids_c, &stop);
    int ids_d[64];
    const int nd = run_generation(&chain_d, prompt, 123456789ull, 64, 800, 50, 950, ids_d, &stop);
    CHECK(nc > 0 && nc == nd, "sampled runs produce the same count");
    CHECK(memcmp(ids_c, ids_d, (size_t)nc * sizeof(int)) == 0,
          "DETERMINISM: identical sampled ids for the same seed");
    printf("sampled ids (seed 123456789):");
    for (int i = 0; i < nc; ++i) printf(" %d", ids_c[i]);
    printf("\n");
    printf("greedy ids (seed 42):");
    for (int i = 0; i < na; ++i) printf(" %d", ids_a[i]);
    printf("\n");

    /* ---- max_tokens stop ---- */
    stub_eos_at_push = -1; /* never */
    pchie_hash_chain chain_e;
    pchie_chain_init_sha256(&chain_e);
    capture cap_e = {0};
    chain_e.observer = capture_cb;
    chain_e.observer_ctx = &cap_e;
    int ids_e[64];
    const int ne = run_generation(&chain_e, prompt, 9, 3, 0, 0, 0, ids_e, &stop);
    CHECK(ne == 3, "max_tokens run produces exactly 3 tokens");
    CHECK(stop == PCHIE_GEN_STOP_MAX_TOKENS, "max_tokens stop reason reported");
    CHECK(cap_e.n == 1 && cap_e.recs[0].payload[69] == PCHIE_GEN_STOP_MAX_TOKENS, "max_tokens stop reason sealed");

    /* ---- fail closed: nothing seals ---- */
    {
        qwen_tok tok = {0};
        qwen_fwd *f = stub_fwd_new();
        pchie_gen *g = NULL;
        pchie_err err;
        pchie_err_clear(&err);
        pchie_hash_chain chain_f;
        pchie_chain_init_sha256(&chain_f);
        CHECK(pchie_gen_open(&g, &chain_f, f, &tok, &err) == 0, "fail-closed rig opens");
        CHECK(pchie_gen_next(g) == -1, "next before begin returns -1");
        CHECK(pchie_gen_begin(g, prompt, 1, 0, 0, 0, 0, &err) == -1, "max_tokens 0 refused");
        CHECK(pchie_gen_begin(g, prompt, 1, PCHIE_GEN_MAX_TOKENS_CAP + 1, 0, 0, 0, &err) == -1,
              "max_tokens over the hard cap refused");
        CHECK(pchie_gen_begin(g, prompt, 1, 8, -5, 0, 0, &err) == -1, "negative temperature refused");
        CHECK(pchie_gen_begin(g, prompt, 1, 8, 0, 0, 1001, &err) == -1, "top_p over 1000 refused");
        CHECK(pchie_gen_begin(g, "", 1, 8, 0, 0, 0, &err) == -1, "empty prompt refused");
        CHECK(pchie_chain_length(&chain_f) == 0, "every refusal sealed NOTHING");
        CHECK(err.msg[0] != '\0', "failures carry plain error text");
        pchie_gen_close(g);
        free(f->logits);
        free(f);
    }

    if (failures == 0)
        printf("GEN OP TEST: ALL PASS\n");
    else
        printf("GEN OP TEST: %d FAILURES\n", failures);
    return failures ? 1 : 0;
}
