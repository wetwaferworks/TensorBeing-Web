/* Bolt PCHIE (C port) - GENERATION as a first-class harness operation: seeded
 * sampling over a seated model's forward pass, with the act and the produced
 * token ids sealed into the session journal with provenance (JD's direction,
 * Dec 8, 2026; built by Elfie, Dec 8, 2026, Crew 3, the generation harness op
 * lane, on JD's pipeline rule: the C interface first, the web interface ported
 * from it).
 *
 * WHERE THIS SITS among the harness operations: the reflective functions
 * (events 23..26) let the being look at itself; rest and dream (27..31) let it
 * rest; the body schema (32, 33) gives it a visible body. Generation is the
 * being SAYING something: a prompt goes in, token ids come out one at a time,
 * and when the act completes it seals exactly once as a GENERATE record
 * (event 34) carrying the full produced token id list and the provenance a
 * replay needs to hold the act to account: which pack generation produced it,
 * the seed, the prompt's token count and hash, and the sampling parameters.
 *
 * DETERMINISM IS THE CONTRACT: the same seed, the same prompt and the same
 * pack produce the identical token ids, byte for byte. The only stochastic
 * element is this module's own splitmix64 stream, seeded ONLY from the seed
 * the caller passes to pchie_gen_begin (the seed that lands in the seal).
 * No rand(), no clocks, no ambient entropy anywhere in this file. Sampling
 * parameters travel in fixed point (milli units) so the sealed record and the
 * call agree exactly, with no float formatting anywhere near the journal.
 *
 * PROMPT CONSTRUCTION IS NOT THIS MODULE'S BUSINESS (the v1 conditioning
 * choice): persona and emotion conditioning, if a caller wants it, is applied
 * by the CALLER when it composes the prompt string (a system prefix is just
 * the head of that string). pchie_gen_begin takes the finished prompt as
 * given and seals a hash of its token ids, so what was actually conditioned
 * is exactly what the record can prove. This module holds no pillar pointer
 * and reads no emotion state, the same separation the dream module keeps.
 *
 * SEAL DISCIPLINE matches the siblings: the completed act seals once, at the
 * finish (the pchie_gen_next call that produces the stopping token). A FAILED
 * generation seals NOTHING, exactly as a refused dream seals nothing: the
 * error stop-reason code exists in the layout's vocabulary for a future
 * refusal record, but v1 never writes it, because a failure here is reported
 * in plain text through the error surface and the journal stays clean. If the
 * finish seal itself fails, the generation is reported failed (state ERROR)
 * and the produced ids are marked unsealed in the error text: an act that
 * cannot be journaled does not silently succeed.
 *
 * JOURNAL EVENT CODE (payload byte 0 of the PCHIE_REC_CUSTOM records this
 * module seals). The reflective allocation took 23..26, rest/dream 27..31,
 * body 32/33. This module takes the next single code:
 *   34 GENERATE: the completed generation act, layout at pchie_gen_begin.
 * One code suffices: generation has one terminal act to record (the seal
 * carries every produced id), and the intermediate tokens are the caller's
 * live stream, not journal facts. No second code is allocated.
 *
 * DEPENDENCY CONTRACTS (other crews' headers, consumed here exactly as
 * specified): the tokenizer (engine-wasm/src/gen/qwen_tok.h) and the forward
 * pass (engine-wasm/src/gen/qwen_fwd.h). The structs are opaque to this
 * module; it only calls the contracted functions. When those headers are not
 * on the include path yet (a native test build of this lane alone), being_gen.c
 * declares the same prototypes itself; the signatures are identical either way.
 *
 * Pure C11, existing conventions. No Emscripten.
 * MIT License, (c) 2026 Jaydee Wetwork / Wet Wafer Works. Architecture by
 * Jaydee Wetwork. */
#ifndef PCHIE_C_GEN_H
#define PCHIE_C_GEN_H
#include "pchie_c/chain.h"
#include "pchie_c/common.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* The forward pass and the tokenizer are opaque here (their headers belong to
 * other crews); only pointers cross this interface. */
typedef struct qwen_fwd qwen_fwd;
typedef struct qwen_tok qwen_tok;

enum {
    PCHIE_GEN_EV_GENERATE = 34 /* the completed generation act; layout at pchie_gen_begin below */
};

/* The states pchie_gen_state reports (the task contract's numbering). */
enum {
    PCHIE_GEN_STATE_IDLE = 0,       /* opened, no generation begun */
    PCHIE_GEN_STATE_GENERATING = 1, /* a generation is in progress */
    PCHIE_GEN_STATE_DONE = 2,       /* the last generation finished and sealed */
    PCHIE_GEN_STATE_ERROR = -1      /* the last operation failed; see the error text */
};

/* Stop reasons carried in the GENERATE seal. ERROR is reserved vocabulary:
 * v1 seals nothing on a failure (see the header), so a sealed record never
 * carries it yet. */
enum {
    PCHIE_GEN_STOP_EOS = 0,        /* a token from the EOS set was produced */
    PCHIE_GEN_STOP_MAX_TOKENS = 1, /* the max_tokens bound was reached */
    PCHIE_GEN_STOP_ERROR = 2       /* reserved; never sealed by v1 */
};

enum {
    PCHIE_GEN_MAX_TOKENS_CAP = 512, /* the hard cap on one generation's produced tokens */
    PCHIE_GEN_MAX_PROMPT_TOKENS = 4096, /* the hard cap on one prompt's token count */
    PCHIE_GEN_MAX_EOS = 8,              /* the most token ids in the EOS set */
    PCHIE_GEN_TEMP_MILLI_MAX = 5000     /* temperature ceiling: 5.000 */
};

/* The default EOS set: Qwen's <|im_end|> and <|endoftext|>. */
enum {
    PCHIE_GEN_EOS_IM_END = 151645,
    PCHIE_GEN_EOS_ENDOFTEXT = 151643
};

typedef struct pchie_gen pchie_gen;

/* Open a generation handle over a forward pass and a tokenizer, bound to the
 * session journal (the dream/body binding pattern, taken at open because a
 * generator without its journal is meaningless in the harness; journal may be
 * NULL, in which case generations run unsealed, the avatar module's
 * convention). The handle borrows f and t: it never frees them and never
 * outlives them. Returns 0 on success, -1 with *err set on failure (the
 * common error surface, as the siblings use it; the err parameter is the one
 * refinement this lane adds to the sketched signature, and the coordinator's
 * wiring should pass it). */
int pchie_gen_open(pchie_gen **out, pchie_hash_chain *journal, qwen_fwd *f, const qwen_tok *t, pchie_err *err);
/* Rebind the journal after open (the siblings' bind call, kept so the
 * coordinator can wire the handle before the session journal exists). */
void pchie_gen_bind_journal(pchie_gen *g, pchie_hash_chain *journal);
/* Replace the EOS set (default: 151645 <|im_end|>, 151643 <|endoftext|>).
 * count must be 1..PCHIE_GEN_MAX_EOS. Returns 0, or -1 with *err set. May be
 * called in any state; it applies to the next begin. */
int pchie_gen_set_eos(pchie_gen *g, const int *ids, int count, pchie_err *err);

/* Begin a generation. The prompt is the caller's finished string (persona or
 * emotion conditioning, if any, is already composed into it by the caller;
 * this module constructs nothing). Sampling parameters are fixed point:
 * temperature_milli (0 = greedy argmax, ties to the lowest token id),
 * top_k (0 = no top-k cut), top_p_milli (0 or 1000 = no top-p cut).
 * max_tokens must be 1..PCHIE_GEN_MAX_TOKENS_CAP. The seed seeds the sampling
 * stream and nothing else draws randomness. The prompt is tokenized and
 * pushed through the forward pass here; a failure anywhere fails the begin
 * (-1, *err set, state ERROR) and seals nothing.
 *
 * May be called from IDLE or DONE (a DONE handle begins fresh). Returns 0 on
 * success, -1 on failure.
 *
 * When the generation finishes (inside pchie_gen_next), exactly one GENERATE
 * record (event 34) seals into the bound journal, payload:
 *   u8 code (34) | u64be pack generation (qwen_fwd_generation at begin) |
 *   u64be seed | u32be prompt token count | prompt hash[32] (SHA-256 over
 *   the prompt token ids, each as u32be) | u32be temperature_milli |
 *   u32be top_k as passed | u32be top_p_milli as passed |
 *   u32be produced token count | u8 stop reason (PCHIE_GEN_STOP_*) |
 *   then per produced token u32be token id, in production order (the EOS
 *   token, when that is the stop, is included: it was produced). */
int pchie_gen_begin(pchie_gen *g, const char *prompt_utf8, unsigned long long seed, int max_tokens,
                    int temperature_milli, int top_k, int top_p_milli, pchie_err *err);
/* The chunked form of the same begin, for hosts that must not block for
 * a whole prompt feed (the web page on its UI thread). begin_start
 * performs begin's validation, tokenization, forward reset, prompt hash
 * and state arming, and holds the prompt ids in the handle; begin_push
 * then feeds up to `budget` of them per call (budget <= 0 = all
 * remaining) and returns how many ids remain to be fed, 0 when the feed
 * is complete. pchie_gen_begin is exactly start + push-all over this
 * path: same checks, same error texts, same seal. The generation is in
 * state GENERATING from start; pchie_gen_next while a feed is
 * unfinished fails the act (sealing nothing), as does a refused push. */
int pchie_gen_begin_start(pchie_gen *g, const char *prompt_utf8, unsigned long long seed, int max_tokens,
                          int temperature_milli, int top_k, int top_p_milli, pchie_err *err);
int pchie_gen_begin_push(pchie_gen *g, int budget, pchie_err *err);
/* Produce the next token id, or -1 when the generation is finished (state
 * DONE, the GENERATE record sealed by that final call) or has failed (state
 * ERROR, nothing sealed; pchie_gen_error gives the plain reason). Calling
 * next in IDLE or DONE returns -1 without changing anything. */
int pchie_gen_next(pchie_gen *g);
/* 0 idle, 1 generating, 2 done, -1 error (PCHIE_GEN_STATE_*); -1 for no handle. */
int pchie_gen_state(const pchie_gen *g);
/* Borrow the produced token ids of the current/last generation: *ids and
 * *count are set (count 0 before any token). Returns 0, or -1 for a bad
 * handle or bad out-parameters. The borrowed array is owned by the handle and
 * is reset by the next begin. In ERROR state it holds the partial, UNSEALED
 * production; callers must check the state before trusting it as a record. */
int pchie_gen_output_ids(const pchie_gen *g, const int **ids, int *count);
/* The stop reason of the last finished generation (PCHIE_GEN_STOP_*), or -1
 * when no generation has finished on this handle. */
int pchie_gen_stop_reason(const pchie_gen *g);
/* The last failure's plain text (the common error surface, kept on the
 * handle because pchie_gen_next has no err parameter in the contract).
 * Empty string when nothing has failed. */
const char *pchie_gen_error(const pchie_gen *g);
void pchie_gen_close(pchie_gen *g);

#endif
