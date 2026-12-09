/* phase1_native.c - native reference driver for the Phase 1 live
 * inference measurement (Tensor Beings LIVE MODEL INTEGRATION, Crew A).
 *
 * Drives the REAL generation stack natively: qwen_fwd_open on the real
 * .nq2 pack, qwen_tok_load on the real QWT1 table, and pchie_gen_open /
 * pchie_gen_begin / pchie_gen_next from being_gen.c, the same modules
 * the wasm build links (engine-wasm/build.sh). The journal is NULL, so
 * generations run unsealed here (gen.h's stated convention); sealing is
 * the wasm check's business (gen_wasm_check.mjs), not this driver's.
 *
 * The prompt set comes from a binary file written by the measurement
 * harness (engine-wasm/test/phase1-measure.mjs), so the native run and
 * the wasm run consume byte-identical prompts and sampling parameters:
 *
 *   record := u32le name_len, name bytes,
 *             u32le prompt_len, prompt bytes (UTF-8),
 *             u64le seed, i32le max_tokens, i32le temperature_milli,
 *             i32le top_k, i32le top_p_milli
 *   (records repeat until EOF)
 *
 * Output (stdout, one block per prompt):
 *   PROMPT <name>
 *   IDS <id,id,...>
 *   TEXT <decoded output, backslash-escaped>
 *   BEGIN_MS <prefill wall ms> DECODE_MS <decode wall ms> STOP <reason>
 *
 * Usage: phase1_native PACK.nq2 TABLE.qwt PROMPTS.bin
 * Build (native, from engine-wasm/; stock cc, no Emscripten):
 *   cc -O2 -std=gnu11 -ffp-contract=off -Wall \
 *      -Isrc -Isrc/ntse -Isrc/pchie/include \
 *      test/phase1_native.c src/gen/qwen_fwd.c src/gen/qwen_tok.c \
 *      src/pchie/being_gen.c src/pchie/chain.c src/pchie/common.c \
 *      src/pchie/sha256.c -lm -o /tmp/phase1_native
 * MIT License, (c) 2026 Jaydee Wetwork / Wet Wafer Works. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "pchie_c/gen.h"
#include "gen/qwen_fwd.h"
#include "gen/qwen_tok.h"

static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1.0e6;
}

static int read_exact(FILE *f, void *buf, size_t n) {
    return fread(buf, 1, n, f) == n;
}
static int read_u32(FILE *f, unsigned *out) {
    unsigned char b[4];
    if (!read_exact(f, b, 4)) return -1;
    *out = (unsigned)b[0] | ((unsigned)b[1] << 8) | ((unsigned)b[2] << 16) | ((unsigned)b[3] << 24);
    return 0;
}
static int read_u64(FILE *f, unsigned long long *out) {
    unsigned char b[8];
    if (!read_exact(f, b, 8)) return -1;
    unsigned long long v = 0;
    for (int i = 7; i >= 0; i--) v = (v << 8) | b[i];
    *out = v;
    return 0;
}
static int read_i32(FILE *f, int *out) {
    unsigned u;
    if (read_u32(f, &u) != 0) return -1;
    *out = (int)u;
    return 0;
}

static void print_escaped(const char *s) {
    for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
        if (*p == '\\') fputs("\\\\", stdout);
        else if (*p == '\n') fputs("\\n", stdout);
        else if (*p == '\r') fputs("\\r", stdout);
        else if (*p == '\t') fputs("\\t", stdout);
        else if (*p < 0x20 || *p >= 0x7f) printf("\\x%02x", *p);
        else putchar(*p);
    }
}

int main(int argc, char **argv) {
    if (argc != 4) {
        fprintf(stderr, "usage: phase1_native PACK.nq2 TABLE.qwt PROMPTS.bin\n");
        return 2;
    }
    double t_open0 = now_ms();
    qwen_fwd *fwd = NULL;
    if (qwen_fwd_open(&fwd, argv[1]) != 0) {
        fprintf(stderr, "phase1_native: qwen_fwd_open refused the pack at %s\n", argv[1]);
        return 1;
    }
    FILE *tf = fopen(argv[2], "rb");
    if (!tf) { fprintf(stderr, "phase1_native: cannot open table %s\n", argv[2]); return 1; }
    fseek(tf, 0, SEEK_END);
    long tlen = ftell(tf);
    fseek(tf, 0, SEEK_SET);
    unsigned char *tbuf = malloc((size_t)tlen);
    if (!tbuf || fread(tbuf, 1, (size_t)tlen, tf) != (size_t)tlen) {
        fprintf(stderr, "phase1_native: cannot read table %s\n", argv[2]);
        return 1;
    }
    fclose(tf);
    qwen_tok *tok = NULL;
    if (qwen_tok_load(&tok, tbuf, (unsigned long)tlen) != 0) {
        fprintf(stderr, "phase1_native: tokenizer table malformed\n");
        return 1;
    }
    pchie_err err;
    pchie_err_clear(&err);
    pchie_gen *g = NULL;
    if (pchie_gen_open(&g, NULL, fwd, tok, &err) != 0) {
        fprintf(stderr, "phase1_native: pchie_gen_open failed: %s\n", err.msg);
        return 1;
    }
    printf("OPEN_MS %.3f\n", now_ms() - t_open0);

    FILE *pf = fopen(argv[3], "rb");
    if (!pf) { fprintf(stderr, "phase1_native: cannot open prompts %s\n", argv[3]); return 1; }
    int failures = 0;
    for (;;) {
        unsigned name_len;
        if (read_u32(pf, &name_len) != 0) break; /* EOF: done */
        char *name = malloc(name_len + 1);
        if (!name || !read_exact(pf, name, name_len)) { fprintf(stderr, "phase1_native: bad prompts file\n"); return 1; }
        name[name_len] = '\0';
        unsigned prompt_len;
        if (read_u32(pf, &prompt_len) != 0) { fprintf(stderr, "phase1_native: bad prompts file\n"); return 1; }
        char *prompt = malloc(prompt_len + 1);
        if (!prompt || !read_exact(pf, prompt, prompt_len)) { fprintf(stderr, "phase1_native: bad prompts file\n"); return 1; }
        prompt[prompt_len] = '\0';
        unsigned long long seed;
        int max_tokens, temp_milli, top_k, top_p_milli;
        if (read_u64(pf, &seed) != 0 || read_i32(pf, &max_tokens) != 0 ||
            read_i32(pf, &temp_milli) != 0 || read_i32(pf, &top_k) != 0 ||
            read_i32(pf, &top_p_milli) != 0) {
            fprintf(stderr, "phase1_native: bad prompts file\n");
            return 1;
        }
        printf("PROMPT %s\n", name);
        pchie_err_clear(&err);
        double b0 = now_ms();
        if (pchie_gen_begin(g, prompt, seed, max_tokens, temp_milli, top_k, top_p_milli, &err) != 0) {
            printf("ERROR begin: %s\n", err.msg);
            failures++;
            free(name); free(prompt);
            continue;
        }
        double b1 = now_ms();
        int id;
        while ((id = pchie_gen_next(g)) >= 0) { (void)id; }
        double b2 = now_ms();
        if (pchie_gen_state(g) < 0) {
            printf("ERROR next: %s\n", pchie_gen_error(g));
            failures++;
            free(name); free(prompt);
            continue;
        }
        const int *ids = NULL;
        int count = 0;
        if (pchie_gen_output_ids(g, &ids, &count) != 0) {
            printf("ERROR output ids unavailable\n");
            failures++;
            free(name); free(prompt);
            continue;
        }
        printf("IDS ");
        for (int i = 0; i < count; i++) printf("%s%d", i ? "," : "", ids[i]);
        printf("\n");
        char text[65536];
        int tl = qwen_tok_decode(tok, ids, count, text, (int)sizeof text);
        printf("TEXT ");
        if (tl >= 0) print_escaped(text); else printf("<decode failed>");
        printf("\n");
        printf("BEGIN_MS %.3f DECODE_MS %.3f STOP %d TOKENS %d\n",
               b1 - b0, b2 - b1, pchie_gen_stop_reason(g), count);
        free(name); free(prompt);
    }
    fclose(pf);
    pchie_gen_close(g);
    return failures ? 1 : 0;
}
