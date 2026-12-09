/* fwd_test.c - native end-to-end test for the Qwen2.5 forward pass.
 *
 * Loads the real U4 pack, greedy-decodes a fixed chat-template prompt,
 * then repeats the whole decode from a reset and requires the generated
 * token ids to be byte-identical (determinism check). Prints the prompt
 * ids, the generated ids, and the per-token wall time. Detokenization is
 * left to the caller's tokenizer (the ids are the ground truth here);
 * the run that produced the campaign report decoded them with the
 * checkpoint's own tokenizer.json.
 *
 * Prompt: the Qwen2.5 chat template for "What is the capital of France?",
 * tokenized with the reference tokenizer (tokenizer.json in ckpt25,
 * tokenizers 0.23.3): Crew 1's qwen_tok.h had not landed when this test
 * was written, so the ids are hardcoded from that reference tokenization
 * and printed for cross-checking.
 *
 * Usage: fwd_test PACK.nq2 [n_generate]
 * Host-only: this file is not part of the wasm module.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "gen/qwen_fwd.h"

/* <|im_start|> user \n What is the capital of France? <|im_end|> \n
 * <|im_start|> assistant \n */
static const int PROMPT[] = {151644, 872, 198, 3838, 374, 279, 6722, 315,
                             9625, 30, 151645, 198, 151644, 77091, 198};
#define N_PROMPT (int)(sizeof PROMPT / sizeof PROMPT[0])
#define EOS1 151645 /* <|im_end|> */
#define EOS2 151643 /* <|endoftext|> */

static int argmax(const float *v, int n) {
    int best = 0;
    for (int i = 1; i < n; i++)
        if (v[i] > v[best]) best = i;
    return best;
}

static int run_decode(qwen_fwd *f, int ngen, int *out_ids, double *sec_per_tok) {
    if (qwen_fwd_reset(f) != 0) return -1;
    clock_t t0 = clock();
    int n = 0;
    for (int i = 0; i < N_PROMPT; i++) {
        if (qwen_fwd_push(f, PROMPT[i]) != 0) return -1;
    }
    clock_t t1 = clock();
    for (int g = 0; g < ngen; g++) {
        int id = argmax(qwen_fwd_logits(f), qwen_fwd_vocab_size(f));
        out_ids[n++] = id;
        if (id == EOS1 || id == EOS2) break;
        if (g + 1 < ngen && qwen_fwd_push(f, id) != 0) return -1;
    }
    clock_t t2 = clock();
    int total = N_PROMPT + (n > 0 ? n - 1 : 0);
    *sec_per_tok = total > 0 ? (double)(t2 - t0) / (double)CLOCKS_PER_SEC / (double)total : 0.0;
    (void)t1;
    return n;
}

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: fwd_test PACK.nq2 [n_generate]\n");
        return 2;
    }
    int ngen = argc > 2 ? atoi(argv[2]) : 24;
    if (ngen < 1 || ngen > 256) ngen = 24;

    qwen_fwd *f = NULL;
    if (qwen_fwd_open(&f, argv[1]) != 0) {
        fprintf(stderr, "fwd_test: qwen_fwd_open failed for %s\n", argv[1]);
        return 1;
    }
    printf("pack generation: %llx\n", qwen_fwd_generation(f));
    printf("vocab: %d\n", qwen_fwd_vocab_size(f));
    printf("prompt ids:");
    for (int i = 0; i < N_PROMPT; i++) printf(" %d", PROMPT[i]);
    printf("\n");

    int *ids1 = (int *)malloc((size_t)ngen * sizeof(int));
    int *ids2 = (int *)malloc((size_t)ngen * sizeof(int));
    double spt1 = 0.0, spt2 = 0.0;
    int n1 = run_decode(f, ngen, ids1, &spt1);
    int n2 = run_decode(f, ngen, ids2, &spt2);
    if (n1 < 0 || n2 < 0) {
        fprintf(stderr, "fwd_test: push failed during decode\n");
        return 1;
    }
    printf("generated ids:");
    for (int i = 0; i < n1; i++) printf(" %d", ids1[i]);
    printf("\n");
    printf("seconds per token (run 1): %.3f\n", spt1);
    printf("seconds per token (run 2): %.3f\n", spt2);
    int det = (n1 == n2 && memcmp(ids1, ids2, (size_t)n1 * sizeof(int)) == 0) ? 1 : 0;
    printf("determinism: %s (two greedy decodes, %d vs %d tokens)\n", det ? "IDENTICAL" : "MISMATCH", n1, n2);
    free(ids1);
    free(ids2);
    qwen_fwd_close(f);
    return det ? 0 : 1;
}
