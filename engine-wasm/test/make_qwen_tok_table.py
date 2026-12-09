#!/usr/bin/env python3
"""make_qwen_tok_table.py - build the compact binary table for qwen_tok.c.

Usage: python3 make_qwen_tok_table.py <tokenizer.json> <out.bin>

Reads a Qwen-family tokenizer.json (byte-level BPE, GPT-2 byte alphabet)
and emits the QWT1 table that qwen_tok_load() consumes at runtime. This is
build-time tooling only; the runtime loader/encoder/decoder is pure C.

The table also carries the Unicode range tables the pretokenizer needs
(letter / number / White_Space codepoint ranges), derived here from
Python's unicodedata so the C side needs no Unicode database of its own.

Table layout (all integers little-endian u32):
  char magic[4] = "QWT1"
  u32 version (=1), n_bpe, n_merges, n_added, vocab_size,
      n_ranges_L, n_ranges_N, n_ranges_WS,
      off_bpe, off_merges, off_added, off_uni   (section byte offsets)
  bpe section:    u32 byte_off[n_bpe+1], then the concatenated token bytes
  merges section: u32 byte_off[n_merges+1], then concatenated pair bytes
                  (pair = bytes(A) followed by bytes(B), in rank order)
  added section:  u32 id[n_added], u32 byte_off[n_added+1], then the
                  concatenated literal contents (raw UTF-8 text)
  uni section:    range pairs (u32 first, u32 last_inclusive) for
                  L (Unicode general category L*), N (category N*),
                  and White_Space, in that order
Sections start at 4-byte aligned offsets; gaps are zero padding.
"""
import json
import struct
import sys
import unicodedata

WHITE_SPACE = (
    list(range(0x0009, 0x000E)) + [0x0020, 0x0085, 0x00A0, 0x1680]
    + list(range(0x2000, 0x200B)) + [0x2028, 0x2029, 0x202F, 0x205F, 0x3000]
)


def bytes_to_unicode():
    """GPT-2 byte alphabet: byte -> codepoint (as used in tokenizer.json)."""
    bs = (list(range(ord("!"), ord("~") + 1))
          + list(range(ord("¡"), ord("¬") + 1))
          + list(range(ord("®"), ord("ÿ") + 1)))
    cs = list(bs)
    n = 0
    for b in range(256):
        if b not in bs:
            bs.append(b)
            cs.append(256 + n)
            n += 1
    return dict(zip(bs, cs))


def token_str_to_bytes(s, uni_to_byte):
    out = bytearray()
    for ch in s:
        cp = ord(ch)
        if cp not in uni_to_byte:
            raise ValueError("char U+%04X not in byte alphabet" % cp)
        out.append(uni_to_byte[cp])
    return bytes(out)


def ranges_for(pred):
    out = []
    start = None
    prev = None
    for cp in range(0x110000):
        if 0xD800 <= cp <= 0xDFFF:
            ok = False
        else:
            ok = pred(cp)
        if ok and start is None:
            start = cp
        if not ok and start is not None:
            out.append((start, prev))
            start = None
        prev = cp
    if start is not None:
        out.append((start, prev))
    return out


def main():
    src, dst = sys.argv[1], sys.argv[2]
    with open(src, "r", encoding="utf-8") as f:
        tj = json.load(f)

    b2u = bytes_to_unicode()
    u2b = {v: k for k, v in b2u.items()}

    model = tj["model"]
    if model["type"] != "BPE":
        raise ValueError("not a BPE tokenizer.json")

    vocab = model["vocab"]
    n_bpe = max(vocab.values()) + 1
    id_bytes = [None] * n_bpe
    for s, i in vocab.items():
        id_bytes[i] = token_str_to_bytes(s, u2b)
    if any(b is None for b in id_bytes):
        raise ValueError("vocab ids are not dense 0..n-1")

    merge_pairs = []
    for m in model["merges"]:
        if isinstance(m, str):
            parts = m.split(" ")
            if len(parts) != 2:
                raise ValueError("merge string not a pair: %r" % m)
            a, b = parts
        else:
            a, b = m
        merge_pairs.append(token_str_to_bytes(a, u2b) + token_str_to_bytes(b, u2b))

    added = sorted(tj.get("added_tokens", []), key=lambda a: a["id"])
    vocab_size = max([n_bpe - 1] + [a["id"] for a in added]) + 1

    r_l = ranges_for(lambda cp: unicodedata.category(chr(cp)).startswith("L"))
    r_n = ranges_for(lambda cp: unicodedata.category(chr(cp)).startswith("N"))
    ws = set(WHITE_SPACE)
    r_ws = ranges_for(lambda cp: cp in ws)

    def blob_section(items):
        offs = []
        blob = bytearray()
        for it in items:
            offs.append(len(blob))
            blob += it
        offs.append(len(blob))
        return offs, bytes(blob)

    bpe_off, bpe_blob = blob_section(id_bytes)
    mer_off, mer_blob = blob_section(merge_pairs)
    add_off, add_blob = blob_section(
        [a["content"].encode("utf-8") for a in added])
    add_ids = [a["id"] for a in added]

    header_size = 4 + 12 * 4
    buf = bytearray()

    def pad4():
        while len(buf) % 4:
            buf.append(0)

    def put_section(payload):
        pad4()
        off = len(buf)
        buf.extend(payload)
        return off

    # reserve header, fill it in last
    buf.extend(b"\0" * header_size)

    sec = struct.pack("<%dI" % len(bpe_off), *bpe_off) + bpe_blob
    off_bpe = put_section(sec)
    sec = struct.pack("<%dI" % len(mer_off), *mer_off) + mer_blob
    off_mer = put_section(sec)
    sec = (struct.pack("<%dI" % len(add_ids), *add_ids)
           + struct.pack("<%dI" % len(add_off), *add_off) + add_blob)
    off_add = put_section(sec)
    uni = bytearray()
    for rr in (r_l, r_n, r_ws):
        for a, b in rr:
            uni += struct.pack("<II", a, b)
    off_uni = put_section(bytes(uni))

    hdr = struct.pack("<4s12I", b"QWT1", 1, n_bpe, len(merge_pairs),
                      len(added), vocab_size, len(r_l), len(r_n), len(r_ws),
                      off_bpe, off_mer, off_add, off_uni)
    buf[0:header_size] = hdr

    with open(dst, "wb") as f:
        f.write(bytes(buf))
    print("wrote %s: %d bytes, vocab_size=%d (bpe=%d merges=%d added=%d), "
          "ranges L=%d N=%d WS=%d"
          % (dst, len(buf), vocab_size, n_bpe, len(merge_pairs),
             len(added), len(r_l), len(r_n), len(r_ws)))


if __name__ == "__main__":
    main()
