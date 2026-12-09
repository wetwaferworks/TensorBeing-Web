/* qwen_tok.h - Qwen-family byte-level BPE tokenizer, pure C (gnu11).
 *
 * Byte-exact against the reference tokenizer (the `tokenizers` library
 * reading the checkpoint's tokenizer.json), proven by the parity vectors
 * in engine-wasm/test/tok-vectors/ (see engine-wasm/test/tok_test.c).
 *
 * The tokenizer definition is NOT compiled in. qwen_tok_load() consumes a
 * compact binary table (magic "QWT1") generated from tokenizer.json by
 * engine-wasm/test/make_qwen_tok_table.py. The same loader serves both
 * Qwen2.5 and Qwen3 tokenizer.json files: they share vocab, merges and
 * pretokenizer pattern, and differ only in the added-token set, which is
 * part of the table.
 *
 * What is implemented, matching tokenizer.json:
 *   - added tokens: text is first split on the literal contents of every
 *     added token in the table (special and non-special alike, longest
 *     match wins at each position); each added token becomes its id.
 *   - pretokenization: the Split pattern from tokenizer.json,
 *       (?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}
 *       | ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+
 *     evaluated over Unicode codepoints, alternatives in order, greedy,
 *     with the backtracking behavior the reference regex engine shows for
 *     the \s*[\r\n]+ and \s+(?!\S) branches. Letter / number / whitespace
 *     classes come from range tables inside the QWT1 table.
 *   - byte-level BPE over each pretokenized piece: GPT-2 byte alphabet,
 *     merges applied lowest-rank-first per merges.txt / tokenizer.json.
 *   - decode: BPE ids map back to their raw bytes; added ids map back to
 *     their literal content, so decode(encode(x)) == x.
 *
 * Assumptions and limits (stated plainly, not hidden):
 *   - Input must be valid UTF-8; invalid sequences make encode fail (-1).
 *   - tokenizer.json declares an NFC normalizer. This implementation does
 *     NOT renormalize: input is expected to already be in NFC (ordinary
 *     text, and everything the parity corpus contains, is). Non-NFC input
 *     may tokenize differently from the reference.
 *   - No BOS/EOS is added: the Qwen post_processor adds nothing, and
 *     neither does this encoder.
 *
 * Overflow behavior (exact):
 *   - qwen_tok_encode: if ids_out is NULL, nothing is written and the
 *     return value is the token count (use this to size a buffer).
 *     If ids_out is non-NULL but ids_cap is smaller than the count, the
 *     first ids_cap ids ARE written and the return value is -2.
 *     -1 means a real error (bad arguments, invalid UTF-8, OOM).
 *   - qwen_tok_decode: the output is always NUL-terminated when
 *     out_cap > 0. If the decoded bytes do not fit in out_cap - 1, the
 *     output is truncated and the return value is -2. -1 means a real
 *     error (unknown id, bad arguments).
 */
#ifndef QWEN_TOK_H
#define QWEN_TOK_H

#ifdef __cplusplus
extern "C" {
#endif

typedef struct qwen_tok qwen_tok;

/* Load a QWT1 table (see make_qwen_tok_table.py). The table bytes are
 * copied, so the caller's buffer may be freed after this returns.
 * Returns 0 on success, -1 on a malformed table or OOM. */
int qwen_tok_load(qwen_tok **out, const void *table, unsigned long table_len);

/* Encode text[0..text_len) (text_len in bytes; text need not be
 * NUL-terminated; a negative text_len means "use strlen"). Returns the
 * token count, -1 on error, or -2 on output overflow (see header notes).
 * ids_out may be NULL to only count. */
int qwen_tok_encode(const qwen_tok *t, const char *text, int text_len,
                    int *ids_out, int ids_cap);

/* Convenience: exactly qwen_tok_encode(t, text, text_len, NULL, 0). */
int qwen_tok_encode_count(const qwen_tok *t, const char *text, int text_len);

/* Decode n ids into out (capacity out_cap bytes including the NUL).
 * Returns the number of bytes written excluding the NUL, -1 on error,
 * or -2 on output overflow (truncated, still NUL-terminated). */
int qwen_tok_decode(const qwen_tok *t, const int *ids, int n,
                    char *out, int out_cap);

/* Total vocabulary size: highest token id + 1, added tokens included
 * (151665 for Qwen2.5-1.5B-Instruct, 151669 for Qwen3). */
int qwen_tok_vocab_size(const qwen_tok *t);

void qwen_tok_free(qwen_tok *t);

#ifdef __cplusplus
}
#endif

#endif /* QWEN_TOK_H */
