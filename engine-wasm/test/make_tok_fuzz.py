#!/usr/bin/env python3
"""make_tok_fuzz.py - randomized parity vectors for qwen_tok.c.

Usage: PYTHONPATH=<tokenizers lib> python3 make_tok_fuzz.py \
           <tokenizer.json> <out.txt> [n_cases] [seed]

Builds random strings from a fragment pool chosen to stress the parts
that usually break BPE parity (contractions, whitespace runs and
newlines, digit runs, punctuation runs, CJK and other scripts, emoji and
ZWJ sequences, special-token lookalikes), encodes them with the real
`tokenizers` library, and writes them in the same format as
make_tok_vectors.py for tok_test.c to consume. Deterministic for a
given seed.
"""
import random
import sys
import unicodedata

from tokenizers import Tokenizer

FRAGMENTS = [
    "hello", "World", "HELLO", "a", "I", "the", "of", " ", "  ", "   ",
    "\t", "\n", "\n\n", "\r\n", "\r", " \n", "\n ", "don't", "can't",
    "'s", "'re", "'ve", "'ll", "'d", "'m", "'t", "'", "''", "123",
    "42", "7", "1234567", "3.14", ",", ".", "...", "!", "?", "!!!",
    "---", "***", "(", ")", "[", "]", "{", "}", "<", ">", "=", "+",
    "-", "_", "/", "\\", "|", "@", "#", "$", "%", "^", "&", "*", ":",
    ";", "\"", "~", "`", "café", "naïve", "Ω", "π", "∑", "Привет",
    "мир", "你好", "世界", "中文", "日本語", "テスト", "한국어", "😀",
    "🚀", "👍🏽", "👨‍👩‍👧‍👦", "🇺🇸", "مرحبا", "שלום", "हिन्दी", "१२३",
    "½", "²", "x", "yz", "ABC", "CamelCase", "e-mail", "0.5", "1e10",
    "<|im_start|>", "<|im_end|>", "<|endoftext|>", "<|im_start",
    "<|fim_prefix|>", "<tool_call>", "</tool_call>", "<|", "|>",
    "def", "return", "int", "foo(bar)", "\n    ", "word", "End.",
]


def main():
    src, dst = sys.argv[1], sys.argv[2]
    n_cases = int(sys.argv[3]) if len(sys.argv) > 3 else 2000
    seed = int(sys.argv[4]) if len(sys.argv) > 4 else 20261208
    rng = random.Random(seed)
    tok = Tokenizer.from_file(src)
    lines = ["# fuzz parity vectors, seed=%d" % seed]
    made = 0
    while made < n_cases:
        k = rng.randrange(0, 25)
        text = "".join(rng.choice(FRAGMENTS) for _ in range(k))
        if not unicodedata.is_normalized("NFC", text):
            continue
        ids = tok.encode(text).ids
        if tok.decode(ids, skip_special_tokens=False) != text:
            raise ValueError("reference roundtrip failed for %r" % text)
        lines.append("CASE")
        lines.append("T " + text.encode("utf-8").hex())
        lines.append("I " + " ".join(str(i) for i in ids))
        made += 1
    with open(dst, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("wrote %s: %d cases" % (dst, made))


if __name__ == "__main__":
    main()
