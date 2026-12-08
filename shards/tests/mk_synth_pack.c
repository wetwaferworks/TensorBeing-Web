/* mk_synth_pack.c - build small synthetic .nq2 packs for shard tests.
 *
 * Uses NTSE's own quantizers (u_pack.h up_quant_row, u_dec.h ud_quant_row)
 * and the writers' generation recipe, then validates the finished files
 * with NTSE's own readers (up_open + up_deep_check, ud_open + ud_deep_check).
 * If this program prints PASS, the fixture is a real pack by the only
 * definition that matters: the engine's own validator accepts it.
 *
 * Usage: mk_synth_pack <uniform-out.nq2> <udec-out.nq2>
 */
#define _POSIX_C_SOURCE 200809L
#define _FILE_OFFSET_BITS 64
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "u_pack.h"
#include "u_dec.h"

/* deterministic weights (splitmix-style LCG), in [-1, 1) */
static uint64_t rng_state;
static float frand(void) {
    rng_state = rng_state * 6364136223846793005ull + 1442695040888963407ull;
    uint32_t x = (uint32_t)(rng_state >> 33);
    return (float)(x % 2000) / 1000.f - 1.f;
}

typedef struct { const char *name; uint32_t rows, cols; } shape_t;

static void fill_weights(float *w, uint32_t rows, uint32_t cols, uint32_t zero_row) {
    for (uint32_t r = 0; r < rows; r++)
        for (uint32_t c = 0; c < cols; c++)
            w[(size_t)r * cols + c] = (r == zero_row) ? 0.f : frand() * (1.f + (float)(r % 5) * 0.25f);
}

static int write_uniform(const char *path) {
    static const shape_t S[] = {
        { "token_embd.weight",    97, 512  },
        { "blk.0.attn_q.weight",  33, 640  },
        { "blk.0.ffn_down.weight",128, 200 },   /* short last group */
        { "blk.1.attn_k.weight",   5, 64  },    /* single short group */
        { "big.mlp.weight",       48, 4096 },   /* oversize codes region: exercises row subdivision */
        { "output.weight",        17, 384  },
    };
    const uint32_t n = sizeof S / sizeof *S, bits = 8;
    up_tensor *T = calloc(n, sizeof *T);
    uint8_t **codes = calloc(n, sizeof *codes); uint16_t **scales = calloc(n, sizeof *scales);
    uint64_t tw = 0, tg = 0;
    for (uint32_t i = 0; i < n; i++) {
        snprintf(T[i].name, sizeof T[i].name, "%s", S[i].name);
        T[i].rows = S[i].rows; T[i].cols = S[i].cols; T[i].ngr = (S[i].cols + UP_G - 1) / UP_G;
        uint64_t ng = (uint64_t)T[i].rows * T[i].ngr;
        codes[i] = malloc((size_t)ng * up_gbytes(bits)); scales[i] = malloc((size_t)ng * 2);
        float *w = malloc((size_t)T[i].rows * T[i].cols * sizeof *w);
        fill_weights(w, T[i].rows, T[i].cols, i == 1 ? 2 : 0xffffffffu);
        for (uint32_t r = 0; r < T[i].rows; r++)
            up_quant_row(w + (size_t)r * T[i].cols, T[i].cols, bits,
                         codes[i] + (size_t)r * T[i].ngr * up_gbytes(bits),
                         scales[i] + (size_t)r * T[i].ngr);
        free(w);
        T[i].cbytes = ng * up_gbytes(bits); T[i].sbytes = ng * 2;
        tw += (uint64_t)T[i].rows * T[i].cols; tg += ng;
    }
    uint64_t hdr = up_header_size(n, T), body = up_body_al(hdr), cur = body;
    for (uint32_t i = 0; i < n; i++) {
        T[i].coff = cur; cur = up_body_al(T[i].coff + T[i].cbytes);
        T[i].soff = cur; cur = T[i].soff + T[i].sbytes; cur = up_body_al(cur);
    }
    uint64_t fsize = T[n - 1].soff + T[n - 1].sbytes;
    uint64_t g = up_fnv(UP_FNV0, "NQ2U", 4); uint32_t bb = bits, nn = n;
    g = up_fnv(g, &bb, 4); g = up_fnv(g, &nn, 4);
    for (uint32_t i = 0; i < n; i++) { g = up_fnv(g, T[i].name, strlen(T[i].name)); g = up_fnv(g, &T[i].rows, 4); g = up_fnv(g, &T[i].cols, 4); }
    for (uint32_t i = 0; i < n; i++) { g = up_fnv(g, codes[i], (size_t)T[i].cbytes); g = up_fnv(g, scales[i], (size_t)T[i].sbytes); }

    FILE *f = fopen(path, "wb"); if (!f) { perror(path); return -1; }
#define W(p, s) if (fwrite(p, s, 1, f) != 1) { fclose(f); return -1; }
    W("NQ2\0", 4);
    uint32_t v3 = 3, blk = UP_G, ent = 1u << bits; W(&v3, 4); W(&blk, 4); W(&ent, 4);
    W(&tw, 8); W(&tg, 8); W(&n, 4);
    for (uint32_t i = 0; i < n; i++) { uint64_t gci = (uint64_t)T[i].rows * T[i].ngr; W(&gci, 8); }
    W(&g, 8);
    uint32_t flags = UP_FLAG_UNIFORM; W(&flags, 4);
    uint32_t qm = up_qmax(bits), off = up_off(bits), one = 1, al = UP_ALIGN, zero = 0;
    W(&bb, 4); W(&qm, 4); W(&off, 4); W(&one, 4); W(&al, 4); W(&zero, 4);
    W(&body, 8);
    for (uint32_t i = 0; i < n; i++) {
        uint16_t L = (uint16_t)strlen(T[i].name); W(&L, 2); W(T[i].name, L);
        W(&T[i].rows, 4); W(&T[i].cols, 4); W(&T[i].ngr, 4);
        W(&T[i].coff, 8); W(&T[i].cbytes, 8); W(&T[i].soff, 8); W(&T[i].sbytes, 8);
    }
    if (ftello(f) != (long)hdr) { fclose(f); fprintf(stderr, "uniform: header size drift\n"); return -1; }
    for (uint32_t i = 0; i < n; i++) {
        if (fseeko(f, (off_t)T[i].coff, SEEK_SET)) { fclose(f); return -1; }
        if (fwrite(codes[i], 1, (size_t)T[i].cbytes, f) != (size_t)T[i].cbytes) { fclose(f); return -1; }
        if (fseeko(f, (off_t)T[i].soff, SEEK_SET)) { fclose(f); return -1; }
        if (fwrite(scales[i], 1, (size_t)T[i].sbytes, f) != (size_t)T[i].sbytes) { fclose(f); return -1; }
    }
    if (ftello(f) != (long)fsize) { fclose(f); fprintf(stderr, "uniform: size drift\n"); return -1; }
    fclose(f);
#undef W
    up_pack P; char why[512];
    if (up_open(&P, path, why, sizeof why)) { fprintf(stderr, "uniform up_open: %s\n", why); return -1; }
    if (up_deep_check(&P, why, sizeof why)) { fprintf(stderr, "uniform up_deep_check: %s\n", why); return -1; }
    printf("SYNTH uniform U8 PASS gen %016llx, %u tensors, %llu bytes -> %s\n",
           (unsigned long long)P.gen, P.n, (unsigned long long)P.fsize, path);
    return 0;
}

static int write_udec(const char *path) {
    static const shape_t S[] = {
        { "embd.weight",      41, 512 },
        { "blk.0.mix.weight", 21, 320 },
        { "head.weight",       9, 128 },
    };
    const uint32_t n = sizeof S / sizeof *S, bits = 12;
    ud_tensor *T = calloc(n, sizeof *T);
    uint8_t **codes = calloc(n, sizeof *codes); uint16_t **scales = calloc(n, sizeof *scales);
    uint64_t tw = 0, tg = 0;
    for (uint32_t i = 0; i < n; i++) {
        snprintf(T[i].name, sizeof T[i].name, "%s", S[i].name);
        T[i].rows = S[i].rows; T[i].cols = S[i].cols; T[i].ngr = (S[i].cols + UP_G - 1) / UP_G;
        uint64_t ng = (uint64_t)T[i].rows * T[i].ngr;
        codes[i] = malloc((size_t)ng * ud_gbytes(bits)); scales[i] = malloc((size_t)ng * 2);
        float *w = malloc((size_t)T[i].rows * T[i].cols * sizeof *w);
        fill_weights(w, T[i].rows, T[i].cols, 0xffffffffu);
        for (uint32_t r = 0; r < T[i].rows; r++)
            ud_quant_row(w + (size_t)r * T[i].cols, T[i].cols, bits,
                         codes[i] + (size_t)r * T[i].ngr * ud_gbytes(bits),
                         scales[i] + (size_t)r * T[i].ngr);
        free(w);
        T[i].cbytes = ng * ud_gbytes(bits); T[i].sbytes = ng * 2;
        tw += (uint64_t)T[i].rows * T[i].cols; tg += ng;
    }
    uint64_t hdr = ud_hdr_size(n, T), body = ud_al(hdr), cur = body;
    for (uint32_t i = 0; i < n; i++) {
        T[i].coff = cur; cur = ud_al(T[i].coff + T[i].cbytes);
        T[i].soff = cur; cur = ud_al(T[i].soff + T[i].sbytes);
    }
    uint64_t fsize = T[n - 1].soff + T[n - 1].sbytes;
    uint64_t g = ud_gen_prefix(bits, n, T);
    for (uint32_t i = 0; i < n; i++) { g = up_fnv(g, codes[i], (size_t)T[i].cbytes); g = up_fnv(g, scales[i], (size_t)T[i].sbytes); }

    FILE *f = fopen(path, "wb"); if (!f) { perror(path); return -1; }
#define W(p, s) if (fwrite(p, s, 1, f) != 1) { fclose(f); return -1; }
    W("NQ2\0", 4);
    uint32_t v3 = 3, blk = UP_G, ent = 1u << bits; W(&v3, 4); W(&blk, 4); W(&ent, 4);
    W(&tw, 8); W(&tg, 8); W(&n, 4);
    for (uint32_t i = 0; i < n; i++) { uint64_t gci = (uint64_t)T[i].rows * T[i].ngr; W(&gci, 8); }
    W(&g, 8);
    uint32_t flags = UD_FLAG_DECIMAL; W(&flags, 4);
    uint32_t hm = (uint32_t)ud_hmax(bits), one = 1, al = UP_ALIGN, zero = 0, bb = bits;
    W(&bb, 4); W(&hm, 4); W(&hm, 4); W(&one, 4); W(&al, 4); W(&zero, 4);
    W(&body, 8);
    for (uint32_t i = 0; i < n; i++) {
        uint16_t L = (uint16_t)strlen(T[i].name); W(&L, 2); W(T[i].name, L);
        W(&T[i].rows, 4); W(&T[i].cols, 4); W(&T[i].ngr, 4);
        W(&T[i].coff, 8); W(&T[i].cbytes, 8); W(&T[i].soff, 8); W(&T[i].sbytes, 8);
    }
    if (ftello(f) != (long)hdr) { fclose(f); fprintf(stderr, "udec: header size drift\n"); return -1; }
    for (uint32_t i = 0; i < n; i++) {
        if (fseeko(f, (off_t)T[i].coff, SEEK_SET)) { fclose(f); return -1; }
        if (fwrite(codes[i], 1, (size_t)T[i].cbytes, f) != (size_t)T[i].cbytes) { fclose(f); return -1; }
        if (fseeko(f, (off_t)T[i].soff, SEEK_SET)) { fclose(f); return -1; }
        if (fwrite(scales[i], 1, (size_t)T[i].sbytes, f) != (size_t)T[i].sbytes) { fclose(f); return -1; }
    }
    if (ftello(f) != (long)fsize) { fclose(f); fprintf(stderr, "udec: size drift\n"); return -1; }
    fclose(f);
#undef W
    ud_pack P; char why[512];
    if (ud_open(&P, path, why, sizeof why)) { fprintf(stderr, "udec ud_open: %s\n", why); return -1; }
    if (ud_deep_check(&P, why, sizeof why)) { fprintf(stderr, "udec ud_deep_check: %s\n", why); return -1; }
    printf("SYNTH udec UDEC12 PASS gen %016llx, %u tensors, %llu bytes -> %s\n",
           (unsigned long long)P.gen, P.n, (unsigned long long)P.fsize, path);
    return 0;
}

int main(int argc, char **argv) {
    if (argc != 3) { fprintf(stderr, "usage: mk_synth_pack <uniform-out.nq2> <udec-out.nq2>\n"); return 2; }
    rng_state = 0x123456789abcdef0ull;
    if (write_uniform(argv[1])) return 1;
    if (write_udec(argv[2])) return 1;
    return 0;
}
