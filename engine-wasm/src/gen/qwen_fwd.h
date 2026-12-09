/* qwen_fwd.h - Qwen2.5 transformer forward pass over a packed U4 .nq2 pack.
 *
 * Crew 2 (architecture + forward pass lane), Tensor Beings generation campaign,
 * 2026-12-08. The engine learns the Qwen2ForCausalLM architecture here:
 * 28 layers, hidden 1536, 12 query heads, 2 KV heads (GQA, repeat 6),
 * head_dim 128, intermediate 8960, vocab 151936, RMSNorm eps 1e-6,
 * RoPE theta 1000000 (rotate-half form, as in HF Qwen2), SwiGLU MLP,
 * q/k/v projections with bias, o_proj without bias, tied embeddings
 * (logits are the final hidden state times embed_tokens transposed;
 * the pack carries no lm_head tensor).
 *
 * Weights are never expanded wholesale: every matvec streams its tensor's
 * codes row by row from the pack file and decodes each U4 code on the fly
 * against its group-of-128 fp16 scale (DTC discipline, NTSE u_pack.h).
 * Only the small 1-row tensors (norms, biases) and each tensor's scales
 * are cached in RAM while in use.
 *
 * Determinism: fixed scalar summation order everywhere (input index
 * ascending, position ascending), single thread, no clocks, no randomness.
 * Build with -ffp-contract=off like the rest of the port.
 *
 * Context bound: the KV cache holds QWEN_FWD_MAX_POS positions (2048).
 * qwen_fwd_push fails closed (returns -1, state unchanged) beyond it.
 *
 * MIT License, (c) 2026 Jaydee Wetwork / Wet Wafer Works. */
#ifndef QWEN_FWD_H
#define QWEN_FWD_H

#ifdef __cplusplus
extern "C" {
#endif

typedef struct qwen_fwd qwen_fwd;

/* Open a U4 uniform .nq2 pack (flag 8, bits 4, group 128) and validate it
 * carries the Qwen2.5-1.5B tensor set and shapes. pack_path is read through
 * the stdio surface: natively a plain file path; in the wasm engine the
 * in-house stdio shim resolves it over the memfs, the same style the
 * pchie nq2_stream reader uses. Returns 0 on success, -1 on failure
 * (*out is then NULL). */
int qwen_fwd_open(qwen_fwd **out, const char *pack_path);

/* Clear the KV cache and rewind to position 0. Returns 0. */
int qwen_fwd_reset(qwen_fwd *f);

/* Feed one token at the next position and run the full forward pass.
 * After a successful call the logits for the NEXT token are ready via
 * qwen_fwd_logits. Returns 0 on success, -1 if the token id is out of
 * range, the context bound (2048 positions) is reached, or a pack read
 * fails; on failure the state is unchanged. */
int qwen_fwd_push(qwen_fwd *f, int token_id);

/* vocab_size floats, valid until the next push or reset. */
const float *qwen_fwd_logits(const qwen_fwd *f);

int qwen_fwd_vocab_size(const qwen_fwd *f);

/* The pack generation hash (the .nq2 header generation), for sealing. */
unsigned long long qwen_fwd_generation(const qwen_fwd *f);

void qwen_fwd_close(qwen_fwd *f);

#ifdef __cplusplus
}
#endif
#endif
