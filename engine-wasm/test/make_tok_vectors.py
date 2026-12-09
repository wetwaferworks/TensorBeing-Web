#!/usr/bin/env python3
"""make_tok_vectors.py - generate parity vectors for qwen_tok.c.

Usage: PYTHONPATH=<tokenizers lib> python3 make_tok_vectors.py \
           <tokenizer.json> <out.txt>

Encodes a fixed corpus with the real `tokenizers` library (the reference
implementation of the checkpoint's tokenizer.json) and writes the
expected ids next to each text. The corpus must stay NFC: the reference
applies NFC normalization, qwen_tok.c documents NFC input as a
precondition, and this script asserts it so the comparison is honest.

Vector file format (plain text, one case after another):
  CASE
  T <hex of the UTF-8 text bytes, empty for the empty string>
  I <space-separated expected token ids>
"""
import sys
import unicodedata

from tokenizers import Tokenizer

CORPUS = [
    "",
    "Hello, world!",
    "Hello",
    "hello world",
    "The quick brown fox jumps over the lazy dog.",
    "The quick brown fox jumps over the lazy dog. " * 3,
    "don't can't I'm we've they'll he'd it's DON'T It'S 's 't 're 've 'm 'll 'd",
    "rock 'n' roll, 'cause that's o'clock y'all",
    "'quoted' \"double quoted\" 'single'",
    "1234567890",
    "3.14159 and 1,000,000 and 42 and 007",
    "In 2026 there were 365 days, 12 months, and 1000000 stars.",
    "def f(x):\n    return x * 2 + 1  # comment\n\nclass A(B):\n\tpass",
    "int main(void) { printf(\"%d\\n\", a[i] + b->c); return 0; }",
    "a...b!!!c???d---e***f===g&&&h|||i",
    "...",
    "!!!",
    " leading space",
    "trailing space ",
    "  double  spaces  everywhere  ",
    "a  b",
    "a   b",
    "tab\there\t\tthere",
    "line one\nline two\n\nline four",
    "windows\r\nline\r\nendings\r",
    "mixed \n \n whitespace \t \r\n runs  ",
    " \n",
    "\n\n\n",
    " ",
    "  ",
    "\t",
    "word ",
    "word  \n",
    "end with newline\n",
    "\nstart with newline",
    "cafe naive resume... wait, plain ASCII here",
    "café naïve résumé piñata über señor",
    "Привет мир, как дела?",
    "Ελληνικά αβγ ΑΒΓ ω",
    "你好世界，这是中文测试。机器学习很有趣。",
    "こんにちは世界、カタカナとひらがなと漢字。",
    "안녕하세요 세계 한국어 시험",
    "مرحبا بالعالم، هذا نص عربي للاختبار.",
    "שלום עולם, זה טקסט בעברית.",
    "हिन्दी देवनागरी पाठ १२३४५",
    "∑ ∫ π ≠ ≤ ≥ ∞ √x dx/dy αβγ λ",
    "😀🚀👍🏽🎉",
    "👨‍👩‍👧‍👦 family zwj sequence",
    "🇺🇸🇬🇧 flags",
    "emoji 😀 in the middle of text 🚀 end",
    "Ångström œuvre façade cœlacanthe",
    "İstanbul ısparta Œuvre",
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "supercalifragilisticexpialidocious antidisestablishmentarianism",
    "Hello世界 mixed scripts テスト test 123",
    "<|endoftext|>",
    "<|im_start|>user\nHello there!<|im_end|>\n<|im_start|>assistant\n",
    "<|im_start|>",
    "before <|im_end|> after",
    "<|fim_prefix|>code<|fim_suffix|>more<|fim_middle|>",
    "<tool_call>{\"name\": \"f\"}</tool_call>",
    "<|im_start",          # partial special: must NOT become a special id
    "<|not_a_token|>",
    "<|endoftext|><|endoftext|>",
    "text<|vision_start|>mid<|vision_end|>text",
    "CamelCase UPPER lower MiXeD aBcDeF",
    "e-mail address@example.com and https://example.com/path?q=1&r=2",
    "price is $12.50, 50% off, (was $25.00) [save!] {now}",
    "under_score dash-dash dot.dot slash/back\\slash",
    "line1\n    indented code block\n        deeper\n    back",
    "trailing punctuation!!!...,,,;;;:::",
    "123 4567 89012 345678 9012345",
    "0.5 .5 5. 5..5 1e10 0xFF",
    "naïveté façade déjà vu jalapeño",
    "Ｆｕｌｌｗｉｄｔｈ ｔｅｘｔ １２３",
    "①②③ ½ ¼ ²³ ⅓ Ⅻ",
]


def main():
    src, dst = sys.argv[1], sys.argv[2]
    tok = Tokenizer.from_file(src)
    lines = ["# parity vectors from %s via the tokenizers library" % src]
    for text in CORPUS:
        if not unicodedata.is_normalized("NFC", text):
            raise ValueError("corpus entry is not NFC: %r" % text)
        ids = tok.encode(text).ids
        back = tok.decode(ids, skip_special_tokens=False)
        if back != text:
            raise ValueError("reference roundtrip failed for %r" % text)
        lines.append("CASE")
        lines.append("T " + text.encode("utf-8").hex())
        lines.append("I " + " ".join(str(i) for i in ids))
    with open(dst, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("wrote %s: %d cases" % (dst, len(CORPUS)))


if __name__ == "__main__":
    main()
