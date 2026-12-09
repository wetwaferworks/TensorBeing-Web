/* Bolt PCHIE (C port) - generation as a harness operation: seeded sampling,
 * the GENERATE seal (event 34). See gen.h for the doctrine. Pure C11;
 * deterministic: no clocks, no rand(); the only stochastic element is the
 * splitmix64 stream seeded from the journaled seed inside begin.
 * MIT License, (c) 2026 Jaydee Wetwork / Wet Wafer Works. */
#if !defined(_WIN32) && !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif
#include "pchie_c/gen.h"
#include "pchie_c/sha256.h"
#include <math.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ---- the dependency contracts (tokenizer crew, forward crew) ----
 * Prefer the real headers when they are on the include path; otherwise
 * declare the contracted prototypes here. The signatures are the contract's,
 * character for character, either way. */
#if defined(__has_include)
#if __has_include("gen/qwen_fwd.h") && __has_include("gen/qwen_tok.h")
#include "gen/qwen_fwd.h"
#include "gen/qwen_tok.h"
#define PCHIE_GEN_HAVE_DEP_HEADERS 1
#endif
#endif
#ifndef PCHIE_GEN_HAVE_DEP_HEADERS
int qwen_tok_encode(const qwen_tok *, const char *, int, int *, int);
int qwen_tok_decode(const qwen_tok *, const int *, int, char *, int);
int qwen_fwd_reset(qwen_fwd *);
int qwen_fwd_push(qwen_fwd *, int);
const float *qwen_fwd_logits(const qwen_fwd *);
int qwen_fwd_vocab_size(const qwen_fwd *);
unsigned long long qwen_fwd_generation(const qwen_fwd *);
#endif

/* ---- the seeded stream: splitmix64 ----
 * The state advances by the golden gamma and the output passes Stafford's
 * mix13 finalizer. Seeded ONLY from the begin seed: state = seed, and the
 * first draw steps the state before mixing, so seed 0 is a valid stream.
 * This algorithm name and construction are part of the sampling method: a
 * generation replays from its sealed seed alone. */
typedef struct {
    uint64_t s;
} gen_rng;
static void gen_rng_seed(gen_rng *r, uint64_t seed) { r->s = seed; }
static uint64_t gen_rng_next(gen_rng *r) {
    uint64_t z = (r->s += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
}
/* A uniform double in [0, 1) from the top 53 bits: exact in binary64. */
static double gen_rng_unit(gen_rng *r) { return (double)(gen_rng_next(r) >> 11) * (1.0 / 9007199254740992.0); }

/* ---- the handle ---- */
struct pchie_gen {
    pchie_hash_chain *journal; /* borrowed; may be NULL (unsealed runs) */
    qwen_fwd *fwd;             /* borrowed */
    const qwen_tok *tok;       /* borrowed */
    int state;                 /* PCHIE_GEN_STATE_* */
    pchie_err err;             /* the last failure's text (next has no err param) */
    int eos[PCHIE_GEN_MAX_EOS];
    int n_eos;
    /* the current/last generation */
    uint64_t pack_generation;
    uint64_t seed;
    int prompt_count;
    uint8_t prompt_hash[32];
    int temperature_milli;
    int top_k;
    int top_p_milli;
    int max_tokens;
    int out[PCHIE_GEN_MAX_TOKENS_CAP];
    int n_out;
    int stop_reason; /* PCHIE_GEN_STOP_* once DONE; -1 until then */
    gen_rng rng;
    /* sampling scratch, allocated at open at the forward's vocab size */
    int *order;      /* vocab indices, sorted by logit descending during a draw */
    double *weights; /* per-position weights in sorted order */
    int vocab;
};

static int gen_fail(pchie_gen *g, pchie_err *err, const char *fmt, ...) PCHIE_PRINTF(3, 4);
static int gen_fail(pchie_gen *g, pchie_err *err, const char *fmt, ...) {
    /* Route through pchie_err_set on the handle's own err, then mirror to the
     * caller's err when one was passed. The formatting happens once, on a
     * scratch pchie_err, so both surfaces carry the identical text. */
    va_list ap;
    va_start(ap, fmt);
    char scratch[PCHIE_ERR_CAP];
    vsnprintf(scratch, sizeof scratch, fmt, ap);
    va_end(ap);
    pchie_err_set(&g->err, "%s", scratch);
    if (err) pchie_err_set(err, "%s", scratch);
    g->state = PCHIE_GEN_STATE_ERROR;
    return -1;
}

int pchie_gen_open(pchie_gen **out, pchie_hash_chain *journal, qwen_fwd *f, const qwen_tok *t, pchie_err *err) {
    if (!out || !f || !t) {
        if (err) pchie_err_set(err, "gen: a handle out, a forward pass and a tokenizer are required");
        return -1;
    }
    *out = NULL;
    const int vocab = qwen_fwd_vocab_size(f);
    if (vocab <= 0) {
        if (err) pchie_err_set(err, "gen: the forward pass reports no vocabulary");
        return -1;
    }
    pchie_gen *g = calloc(1, sizeof *g);
    if (!g) {
        if (err) pchie_err_set(err, "gen: out of memory");
        return -1;
    }
    g->order = malloc((size_t)vocab * sizeof *g->order);
    g->weights = malloc((size_t)vocab * sizeof *g->weights);
    if (!g->order || !g->weights) {
        free(g->order);
        free(g->weights);
        free(g);
        if (err) pchie_err_set(err, "gen: out of memory");
        return -1;
    }
    g->journal = journal;
    g->fwd = f;
    g->tok = t;
    g->vocab = vocab;
    g->state = PCHIE_GEN_STATE_IDLE;
    g->stop_reason = -1;
    g->eos[0] = PCHIE_GEN_EOS_IM_END;
    g->eos[1] = PCHIE_GEN_EOS_ENDOFTEXT;
    g->n_eos = 2;
    *out = g;
    return 0;
}

void pchie_gen_bind_journal(pchie_gen *g, pchie_hash_chain *journal) {
    if (g) g->journal = journal;
}

int pchie_gen_set_eos(pchie_gen *g, const int *ids, int count, pchie_err *err) {
    if (!g || !ids || count < 1 || count > PCHIE_GEN_MAX_EOS) {
        if (err) pchie_err_set(err, "gen: the EOS set needs 1..%d token ids", PCHIE_GEN_MAX_EOS);
        return -1;
    }
    for (int i = 0; i < count; ++i) {
        if (ids[i] < 0 || ids[i] >= g->vocab) {
            if (err) pchie_err_set(err, "gen: EOS token id %d is outside the vocabulary", ids[i]);
            return -1;
        }
    }
    memcpy(g->eos, ids, (size_t)count * sizeof *ids);
    g->n_eos = count;
    return 0;
}

/* SHA-256 over the prompt token ids, each as u32be: the seal's prompt hash.
 * The byte order is part of the recorded method. */
static void prompt_ids_hash(const int *ids, int count, uint8_t out[32]) {
    pchie_sha256_ctx s;
    pchie_sha256_init(&s);
    for (int i = 0; i < count; ++i) {
        const uint32_t v = (uint32_t)ids[i];
        const uint8_t b[4] = {(uint8_t)(v >> 24), (uint8_t)(v >> 16), (uint8_t)(v >> 8), (uint8_t)v};
        pchie_sha256_update(&s, b, 4);
    }
    pchie_sha256_final(&s, out);
}

int pchie_gen_begin(pchie_gen *g, const char *prompt_utf8, unsigned long long seed, int max_tokens,
                    int temperature_milli, int top_k, int top_p_milli, pchie_err *err) {
    if (!g || !prompt_utf8) {
        if (err) pchie_err_set(err, "gen: a handle and a prompt are required");
        if (g) {
            pchie_err_set(&g->err, "gen: a handle and a prompt are required");
            g->state = PCHIE_GEN_STATE_ERROR;
        }
        return -1;
    }
    pchie_err_clear(&g->err);
    if (g->state == PCHIE_GEN_STATE_GENERATING)
        return gen_fail(g, err, "gen: a generation is already in progress on this handle");
    if (max_tokens < 1 || max_tokens > PCHIE_GEN_MAX_TOKENS_CAP)
        return gen_fail(g, err, "gen: max_tokens must be 1..%d, got %d", PCHIE_GEN_MAX_TOKENS_CAP, max_tokens);
    if (temperature_milli < 0 || temperature_milli > PCHIE_GEN_TEMP_MILLI_MAX)
        return gen_fail(g, err, "gen: temperature_milli must be 0..%d, got %d", PCHIE_GEN_TEMP_MILLI_MAX,
                        temperature_milli);
    if (top_k < 0)
        return gen_fail(g, err, "gen: top_k must be 0 (no cut) or positive, got %d", top_k);
    if (top_p_milli < 0 || top_p_milli > 1000)
        return gen_fail(g, err, "gen: top_p_milli must be 0..1000, got %d", top_p_milli);
    /* Tokenize into scratch on the stack side of the vocab buffers: the prompt
     * ids live only for the push and the hash, so a bounded static-cap array
     * segment is enough; allocate for the cap. */
    int *prompt_ids = malloc(PCHIE_GEN_MAX_PROMPT_TOKENS * sizeof *prompt_ids);
    if (!prompt_ids) return gen_fail(g, err, "gen: out of memory");
    const int plen = (int)strlen(prompt_utf8);
    const int n_prompt =
        qwen_tok_encode(g->tok, prompt_utf8, plen, prompt_ids, PCHIE_GEN_MAX_PROMPT_TOKENS);
    if (n_prompt < 0) {
        free(prompt_ids);
        return gen_fail(g, err, "gen: the tokenizer refused the prompt");
    }
    if (n_prompt == 0) {
        free(prompt_ids);
        return gen_fail(g, err, "gen: the prompt tokenizes to nothing; there is nothing to generate from");
    }
    if (qwen_fwd_reset(g->fwd) < 0) {
        free(prompt_ids);
        return gen_fail(g, err, "gen: the forward pass refused a reset");
    }
    for (int i = 0; i < n_prompt; ++i) {
        if (prompt_ids[i] < 0 || prompt_ids[i] >= g->vocab) {
            const int bad_id = prompt_ids[i];
            free(prompt_ids);
            return gen_fail(g, err, "gen: prompt token id %d is outside the vocabulary", bad_id);
        }
        if (qwen_fwd_push(g->fwd, prompt_ids[i]) < 0) {
            free(prompt_ids);
            return gen_fail(g, err, "gen: the forward pass refused prompt token %d of %d", i + 1, n_prompt);
        }
    }
    prompt_ids_hash(prompt_ids, n_prompt, g->prompt_hash);
    free(prompt_ids);
    g->pack_generation = (uint64_t)qwen_fwd_generation(g->fwd);
    g->seed = (uint64_t)seed;
    g->prompt_count = n_prompt;
    g->temperature_milli = temperature_milli;
    g->top_k = top_k;
    g->top_p_milli = top_p_milli;
    g->max_tokens = max_tokens;
    g->n_out = 0;
    g->stop_reason = -1;
    gen_rng_seed(&g->rng, (uint64_t)seed);
    g->state = PCHIE_GEN_STATE_GENERATING;
    return 0;
}

/* ---- sampling ----
 * The candidate order is a full sort of the vocabulary by (logit descending,
 * token id ascending): the tie break is part of the method, so equal logits
 * order identically on every platform. Greedy is the temperature-0 special
 * case of the same order (its head is the argmax). */
static const float *g_sort_logits;
static int gen_order_cmp(const void *a, const void *b) {
    const int ia = *(const int *)a, ib = *(const int *)b;
    const float la = g_sort_logits[ia], lb = g_sort_logits[ib];
    if (la > lb) return -1;
    if (la < lb) return 1;
    return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/* Draw one token from the forward's current logits. Returns the token id, or
 * -1 when the logits are unusable (the caller fails the generation). */
static int gen_draw(pchie_gen *g) {
    const float *logits = qwen_fwd_logits(g->fwd);
    if (!logits) return -1;
    const int v = g->vocab;
    for (int i = 0; i < v; ++i) g->order[i] = i;
    if (g->temperature_milli == 0) {
        /* Greedy argmax, ties to the lowest token id. NaN logits lose to any
         * real value and to lower ids among themselves, deterministically. */
        int best = 0;
        for (int i = 1; i < v; ++i)
            if (logits[i] > logits[best]) best = i;
        return best;
    }
    g_sort_logits = logits;
    qsort(g->order, (size_t)v, sizeof *g->order, gen_order_cmp);
    const double temp = (double)g->temperature_milli / 1000.0;
    const double top = logits[g->order[0]];
    if (!(top == top)) return -1; /* the best logit is NaN: nothing sane to draw */
    /* Weights over the sorted order; the top-k cut first. */
    int keep = v;
    if (g->top_k > 0 && g->top_k < keep) keep = g->top_k;
    double sum = 0.0;
    for (int i = 0; i < keep; ++i) {
        const double w = exp(((double)logits[g->order[i]] - top) / temp);
        g->weights[i] = w;
        sum += w;
    }
    if (!(sum > 0.0) || sum != sum) return -1;
    /* The top-p cut: the smallest prefix whose normalized mass reaches the
     * bound, always keeping at least the head. */
    if (g->top_p_milli > 0 && g->top_p_milli < 1000) {
        const double bound = (double)g->top_p_milli / 1000.0;
        double acc = 0.0;
        int cut = keep;
        for (int i = 0; i < keep; ++i) {
            acc += g->weights[i] / sum;
            if (acc >= bound) {
                cut = i + 1;
                break;
            }
        }
        keep = cut;
        sum = 0.0;
        for (int i = 0; i < keep; ++i) sum += g->weights[i];
    }
    const double target = gen_rng_unit(&g->rng) * sum;
    double acc = 0.0;
    for (int i = 0; i < keep; ++i) {
        acc += g->weights[i];
        if (target < acc) return g->order[i];
    }
    return g->order[keep - 1]; /* rounding guard: the last kept candidate */
}

/* Seal the completed act (event 34; layout at pchie_gen_begin in gen.h).
 * False when a journal is bound but the seal failed. Unbound: no seal, the
 * run is the caller's own record, the avatar convention. */
static bool gen_seal(pchie_gen *g) {
    if (!g->journal) return true;
    pchie_bytebuf b;
    pchie_bytes_init(&b);
    pchie_bytes_put_u8(&b, PCHIE_GEN_EV_GENERATE);
    pchie_bytes_put_u64be(&b, g->pack_generation);
    pchie_bytes_put_u64be(&b, g->seed);
    pchie_bytes_put_u32be(&b, (uint32_t)g->prompt_count);
    pchie_bytes_put(&b, g->prompt_hash, 32);
    pchie_bytes_put_u32be(&b, (uint32_t)g->temperature_milli);
    pchie_bytes_put_u32be(&b, (uint32_t)g->top_k);
    pchie_bytes_put_u32be(&b, (uint32_t)g->top_p_milli);
    pchie_bytes_put_u32be(&b, (uint32_t)g->n_out);
    pchie_bytes_put_u8(&b, (uint8_t)g->stop_reason);
    for (int i = 0; i < g->n_out; ++i) pchie_bytes_put_u32be(&b, (uint32_t)g->out[i]);
    bool ok = true;
    if (b.oom) {
        ok = false;
    } else {
        const pchie_chain_record r = {PCHIE_REC_CUSTOM, b.p, b.n};
        const char *cerr = NULL;
        if (!pchie_chain_append(g->journal, &r, &cerr)) ok = false;
    }
    pchie_bytes_free(&b);
    return ok;
}

static bool gen_is_eos(const pchie_gen *g, int token) {
    for (int i = 0; i < g->n_eos; ++i)
        if (g->eos[i] == token) return true;
    return false;
}

int pchie_gen_next(pchie_gen *g) {
    if (!g) return -1;
    if (g->state != PCHIE_GEN_STATE_GENERATING) return -1;
    const int token = gen_draw(g);
    if (token < 0) {
        gen_fail(g, NULL, "gen: the forward pass produced unusable logits; the generation fails and seals nothing");
        return -1;
    }
    g->out[g->n_out++] = token;
    int stop = -1;
    if (gen_is_eos(g, token))
        stop = PCHIE_GEN_STOP_EOS;
    else if (g->n_out >= g->max_tokens)
        stop = PCHIE_GEN_STOP_MAX_TOKENS;
    if (stop < 0) {
        if (qwen_fwd_push(g->fwd, token) < 0) {
            gen_fail(g, NULL,
                     "gen: the forward pass refused a produced token; the generation fails and seals nothing");
            return -1;
        }
        return token;
    }
    g->stop_reason = stop;
    if (!gen_seal(g)) {
        gen_fail(g, NULL,
                 "gen: the GENERATE seal failed; the generation is reported failed and its produced ids are "
                 "UNSEALED in the journal");
        return -1;
    }
    g->state = PCHIE_GEN_STATE_DONE;
    return token;
}

int pchie_gen_state(const pchie_gen *g) { return g ? g->state : -1; }

int pchie_gen_output_ids(const pchie_gen *g, const int **ids, int *count) {
    if (!g || !ids || !count) return -1;
    *ids = g->out;
    *count = g->n_out;
    return 0;
}

int pchie_gen_stop_reason(const pchie_gen *g) { return g ? g->stop_reason : -1; }

const char *pchie_gen_error(const pchie_gen *g) { return g ? g->err.msg : "gen: no handle"; }

void pchie_gen_close(pchie_gen *g) {
    if (!g) return;
    free(g->order);
    free(g->weights);
    free(g);
}
