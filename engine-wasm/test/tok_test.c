/* tok_test.c - native parity test for the Qwen BPE tokenizer.
 *
 * Usage: tok_test <table.qwt> <vectors.txt>
 *   table.qwt:   built by make_qwen_tok_table.py from tokenizer.json
 *   vectors.txt: built by make_tok_vectors.py (reference ids from the
 *                `tokenizers` library for a fixed corpus)
 *
 * For every case this asserts:
 *   - qwen_tok_encode(text) ids match the reference ids exactly
 *   - qwen_tok_encode_count agrees
 *   - qwen_tok_decode(reference ids) reproduces the text byte for byte
 * Prints a PASS/FAIL summary; exit status is 0 only when all cases pass.
 *
 * Build: cc -std=gnu11 -O2 -Wall -I../src/gen tok_test.c ../src/gen/qwen_tok.c -o tok_test
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "qwen_tok.h"

static char *read_file(const char *path, long *len_out) {
    FILE *f = fopen(path, "rb");
    if (!f) { fprintf(stderr, "cannot open %s\n", path); exit(2); }
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    char *buf = (char *)malloc((size_t)n + 1);
    if (!buf) exit(2);
    if (n > 0 && fread(buf, 1, (size_t)n, f) != (size_t)n) exit(2);
    fclose(f);
    buf[n] = 0;
    *len_out = n;
    return buf;
}

static int hexval(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

int main(int argc, char **argv) {
    if (argc != 3) {
        fprintf(stderr, "usage: tok_test <table.qwt> <vectors.txt>\n");
        return 2;
    }
    long tlen;
    char *tab = read_file(argv[1], &tlen);
    qwen_tok *tok = NULL;
    if (qwen_tok_load(&tok, tab, (unsigned long)tlen) != 0) {
        fprintf(stderr, "FAIL: qwen_tok_load rejected %s\n", argv[1]);
        return 1;
    }
    printf("loaded %s: vocab_size=%d\n", argv[1], qwen_tok_vocab_size(tok));

    long vlen;
    char *vec = read_file(argv[2], &vlen);
    (void)vlen;

    int cases = 0, fails = 0;
    int ids[8192], exp_ids[8192];
    char text[8192], decoded[8192];

    char *p = vec;
    while (*p) {
        /* find next CASE line */
        char *nl = strchr(p, '\n');
        if (!nl) break;
        if (strncmp(p, "CASE", 4) != 0) { p = nl + 1; continue; }
        p = nl + 1;
        /* T line */
        if (p[0] != 'T' || p[1] != ' ') { printf("FAIL: malformed vectors (T)\n"); fails++; break; }
        nl = strchr(p, '\n');
        if (!nl) break;
        int tlen2 = 0;
        for (char *h = p + 2; h + 1 < nl; h += 2) {
            int a = hexval(h[0]), b = hexval(h[1]);
            if (a < 0 || b < 0 || tlen2 >= (int)sizeof(text)) { printf("FAIL: bad hex\n"); fails++; tlen2 = -1; break; }
            text[tlen2++] = (char)(a * 16 + b);
        }
        if (tlen2 < 0) break;
        p = nl + 1;
        /* I line */
        if (p[0] != 'I' || p[1] != ' ') { printf("FAIL: malformed vectors (I)\n"); fails++; break; }
        nl = strchr(p, '\n');
        if (!nl) nl = p + strlen(p);
        int nexp = 0;
        {
            char *s = p + 2;
            while (s < nl) {
                while (s < nl && *s == ' ') s++;
                if (s >= nl) break;
                char *end;
                long v = strtol(s, &end, 10);
                if (end == s || nexp >= 8192) break;
                exp_ids[nexp++] = (int)v;
                s = end;
            }
        }
        p = *nl ? nl + 1 : nl;
        cases++;

        /* encode parity */
        int cnt = qwen_tok_encode_count(tok, text, tlen2);
        int got = qwen_tok_encode(tok, text, tlen2, ids, 8192);
        int ok = (cnt == nexp) && (got == nexp) &&
                 (nexp == 0 || !memcmp(ids, exp_ids, (size_t)nexp * sizeof(int)));
        if (!ok) {
            fails++;
            static char hb[256];
            int hn = tlen2 < 60 ? tlen2 : 60;
            for (int i = 0; i < hn; i++) sprintf(hb + 2 * i, "%02x", (unsigned char)text[i]);
            hb[2 * hn] = 0;
            printf("FAIL case %d: text_hex=%s%s\n  expected %d ids, count=%d encode=%d\n",
                   cases, hb, hn < tlen2 ? "..." : "", nexp, cnt, got);
            printf("  expected:");
            for (int i = 0; i < nexp && i < 40; i++) printf(" %d", exp_ids[i]);
            printf("\n  got:     ");
            for (int i = 0; i < got && i < 40; i++) printf(" %d", ids[i]);
            printf("\n");
            continue;
        }
        /* overflow behavior: cap one short must give -2 (when nexp > 0) */
        if (nexp > 0) {
            int r = qwen_tok_encode(tok, text, tlen2, ids, nexp - 1);
            if (r != -2) { fails++; printf("FAIL case %d: overflow encode returned %d, want -2\n", cases, r); continue; }
        }
        /* decode roundtrip */
        int dl = qwen_tok_decode(tok, exp_ids, nexp, decoded, (int)sizeof(decoded));
        if (dl != tlen2 || (tlen2 && memcmp(decoded, text, (size_t)tlen2))) {
            fails++;
            printf("FAIL case %d: decode roundtrip (got %d bytes, want %d)\n", cases, dl, tlen2);
            continue;
        }
    }

    printf("%s: %d cases, %d passed, %d failed\n",
           fails ? "FAIL" : "PASS", cases, cases - fails, fails);
    qwen_tok_free(tok);
    free(tab);
    free(vec);
    return fails ? 1 : 0;
}
