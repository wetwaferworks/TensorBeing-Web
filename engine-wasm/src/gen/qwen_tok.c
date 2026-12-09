/* qwen_tok.c - implementation of qwen_tok.h. See the header for the
 * contract, the parity story, and the stated assumptions. Pure C, no
 * dependencies beyond the standard library. */

#include "qwen_tok.h"

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

/* ---------- little-endian u32 read (alignment-safe) ---------- */
static uint32_t rd32(const unsigned char *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) |
           ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

/* ---------- hash map: byte string -> int (keys live in the table) ---- */
typedef struct {
    const unsigned char *key;
    int klen;
    int val;
    int used;
} qmap_ent;

typedef struct {
    qmap_ent *e;
    size_t mask;
} qmap;

static uint64_t qhash(const unsigned char *p, int n) {
    uint64_t h = 1469598103934665603ull;
    for (int i = 0; i < n; i++) { h ^= p[i]; h *= 1099511628211ull; }
    return h;
}

static int qmap_init(qmap *m, size_t pow2) {
    m->e = (qmap_ent *)calloc(pow2, sizeof(qmap_ent));
    if (!m->e) return -1;
    m->mask = pow2 - 1;
    return 0;
}

static int qmap_put(qmap *m, const unsigned char *key, int klen, int val) {
    size_t i = (size_t)qhash(key, klen) & m->mask;
    while (m->e[i].used) {
        if (m->e[i].klen == klen && !memcmp(m->e[i].key, key, (size_t)klen)) {
            m->e[i].val = val;
            return 0;
        }
        i = (i + 1) & m->mask;
    }
    m->e[i].key = key; m->e[i].klen = klen; m->e[i].val = val; m->e[i].used = 1;
    return 0;
}

static int qmap_get(const qmap *m, const unsigned char *key, int klen, int *val) {
    size_t i = (size_t)qhash(key, klen) & m->mask;
    while (m->e[i].used) {
        if (m->e[i].klen == klen && !memcmp(m->e[i].key, key, (size_t)klen)) {
            *val = m->e[i].val;
            return 1;
        }
        i = (i + 1) & m->mask;
    }
    return 0;
}

/* ---------- the tokenizer ---------- */
struct qwen_tok {
    unsigned char *tab;              /* owned copy of the QWT1 table */
    uint32_t n_bpe, n_merges, n_added, vocab_size;
    const uint32_t *bpe_off;
    const unsigned char *bpe_blob;
    const uint32_t *mer_off;
    const unsigned char *mer_blob;
    const uint32_t *add_ids;
    const uint32_t *add_off;
    const unsigned char *add_blob;
    const uint32_t *uni_l, *uni_n, *uni_ws;   /* (first,last) pairs */
    uint32_t n_l, n_n, n_ws;
    unsigned char first_byte[32];    /* bitset of added-token first bytes */
    qmap vocab;                      /* token bytes -> id */
    qmap merges;                     /* pair bytes -> rank */
};

int qwen_tok_load(qwen_tok **out, const void *table, unsigned long table_len) {
    if (!out || !table) return -1;
    *out = NULL;
    const unsigned char *t = (const unsigned char *)table;
    if (table_len < 52) return -1;
    if (memcmp(t, "QWT1", 4) != 0) return -1;
    if (rd32(t + 4) != 1) return -1;

    qwen_tok *T = (qwen_tok *)calloc(1, sizeof(qwen_tok));
    if (!T) return -1;
    T->tab = (unsigned char *)malloc(table_len ? table_len : 1);
    if (!T->tab) { free(T); return -1; }
    memcpy(T->tab, table, table_len);
    t = T->tab;

    T->n_bpe = rd32(t + 8);
    T->n_merges = rd32(t + 12);
    T->n_added = rd32(t + 16);
    T->vocab_size = rd32(t + 20);
    T->n_l = rd32(t + 24);
    T->n_n = rd32(t + 28);
    T->n_ws = rd32(t + 32);
    uint32_t off_bpe = rd32(t + 36), off_mer = rd32(t + 40);
    uint32_t off_add = rd32(t + 44), off_uni = rd32(t + 48);
    if (!T->n_bpe || T->vocab_size < T->n_bpe) goto bad;

    /* bpe section: u32 off[n_bpe+1] then blob */
    if ((uint64_t)off_bpe + 4ull * (T->n_bpe + 1) > table_len) goto bad;
    T->bpe_off = (const uint32_t *)(t + off_bpe);
    T->bpe_blob = t + off_bpe + 4ull * (T->n_bpe + 1);
    if (T->bpe_off[0] != 0) goto bad;
    for (uint32_t i = 1; i <= T->n_bpe; i++)
        if (T->bpe_off[i] < T->bpe_off[i - 1]) goto bad;
    if (T->bpe_blob + T->bpe_off[T->n_bpe] > t + table_len) goto bad;

    /* merges section */
    if ((uint64_t)off_mer + 4ull * (T->n_merges + 1) > table_len) goto bad;
    T->mer_off = (const uint32_t *)(t + off_mer);
    T->mer_blob = t + off_mer + 4ull * (T->n_merges + 1);
    if (T->mer_off[0] != 0) goto bad;
    for (uint32_t i = 1; i <= T->n_merges; i++)
        if (T->mer_off[i] < T->mer_off[i - 1]) goto bad;
    if (T->mer_blob + T->mer_off[T->n_merges] > t + table_len) goto bad;

    /* added section: u32 ids[n_added], u32 off[n_added+1], blob */
    if ((uint64_t)off_add + 4ull * T->n_added + 4ull * (T->n_added + 1) > table_len) goto bad;
    T->add_ids = (const uint32_t *)(t + off_add);
    T->add_off = (const uint32_t *)(t + off_add + 4ull * T->n_added);
    T->add_blob = t + off_add + 4ull * T->n_added + 4ull * (T->n_added + 1);
    if (T->n_added && T->add_off[0] != 0) goto bad;
    for (uint32_t i = 1; i <= T->n_added; i++)
        if (T->add_off[i] < T->add_off[i - 1]) goto bad;
    if (T->add_blob + (T->n_added ? T->add_off[T->n_added] : 0) > t + table_len) goto bad;

    /* unicode range section */
    if ((uint64_t)off_uni + 8ull * (T->n_l + T->n_n + T->n_ws) > table_len) goto bad;
    T->uni_l = (const uint32_t *)(t + off_uni);
    T->uni_n = T->uni_l + 2 * T->n_l;
    T->uni_ws = T->uni_n + 2 * T->n_n;

    if (qmap_init(&T->vocab, 1u << 19) || qmap_init(&T->merges, 1u << 19)) goto bad;
    for (uint32_t i = 0; i < T->n_bpe; i++) {
        const unsigned char *k = T->bpe_blob + T->bpe_off[i];
        int kl = (int)(T->bpe_off[i + 1] - T->bpe_off[i]);
        if (qmap_put(&T->vocab, k, kl, (int)i)) goto bad;
    }
    for (uint32_t i = 0; i < T->n_merges; i++) {
        const unsigned char *k = T->mer_blob + T->mer_off[i];
        int kl = (int)(T->mer_off[i + 1] - T->mer_off[i]);
        if (qmap_put(&T->merges, k, kl, (int)i)) goto bad;
    }
    for (uint32_t i = 0; i < T->n_added; i++) {
        uint32_t len = T->add_off[i + 1] - T->add_off[i];
        if (len) {
            unsigned char fb = T->add_blob[T->add_off[i]];
            T->first_byte[fb >> 3] |= (unsigned char)(1u << (fb & 7));
        }
    }
    *out = T;
    return 0;
bad:
    qwen_tok_free(T);
    return -1;
}

void qwen_tok_free(qwen_tok *t) {
    if (!t) return;
    free(t->vocab.e);
    free(t->merges.e);
    free(t->tab);
    free(t);
}

int qwen_tok_vocab_size(const qwen_tok *t) {
    return t ? (int)t->vocab_size : -1;
}

/* ---------- unicode classes ---------- */
static int in_ranges(const uint32_t *r, uint32_t n, uint32_t cp) {
    uint32_t lo = 0, hi = n;
    while (lo < hi) {
        uint32_t mid = lo + (hi - lo) / 2;
        uint32_t a = r[2 * mid], b = r[2 * mid + 1];
        if (cp < a) hi = mid;
        else if (cp > b) lo = mid + 1;
        else return 1;
    }
    return 0;
}
static int is_letter(const qwen_tok *t, uint32_t cp) { return in_ranges(t->uni_l, t->n_l, cp); }
static int is_number(const qwen_tok *t, uint32_t cp) { return in_ranges(t->uni_n, t->n_n, cp); }
static int is_space(const qwen_tok *t, uint32_t cp) { return in_ranges(t->uni_ws, t->n_ws, cp); }

/* ---------- UTF-8 decode of one segment ---------- */
/* Decodes s[0..len) into cp[] and boff[] (byte offset of each codepoint
 * within the segment). Capacity: len entries each (codepoints <= bytes).
 * Returns codepoint count, or -1 on invalid UTF-8. */
static int utf8_decode(const unsigned char *s, int len, uint32_t *cp, int *boff) {
    int n = 0, i = 0;
    while (i < len) {
        unsigned char c = s[i];
        uint32_t v;
        int extra;
        if (c < 0x80) { v = c; extra = 0; }
        else if ((c & 0xE0) == 0xC0) { v = c & 0x1F; extra = 1; if (v == 0) return -1; }
        else if ((c & 0xF0) == 0xE0) { v = c & 0x0F; extra = 2; }
        else if ((c & 0xF8) == 0xF0) { v = c & 0x07; extra = 3; if (v > 4) return -1; }
        else return -1;
        if (extra && i + extra >= len) return -1;   /* truncated sequence */
        for (int k = 1; k <= extra; k++) {
            unsigned char cc = s[i + k];
            if ((cc & 0xC0) != 0x80) return -1;
            v = (v << 6) | (cc & 0x3F);
        }
        if (extra == 1 && v < 0x80) return -1;              /* overlong */
        if (extra == 2) {
            if (v < 0x800) return -1;                       /* overlong */
            if (v >= 0xD800 && v <= 0xDFFF) return -1;      /* surrogate */
        }
        if (extra == 3 && (v < 0x10000 || v > 0x10FFFF)) return -1;
        cp[n] = v;
        boff[n] = i;
        n++;
        i += extra + 1;
    }
    return n;
}

/* ---------- pretokenizer: the Qwen Split pattern over codepoints ---- */
/* Pattern (from tokenizer.json), alternatives tried in order:
 *   (?i:'s|'t|'re|'ve|'m|'ll|'d)
 *   [^\r\n\p{L}\p{N}]?\p{L}+
 *   \p{N}
 *   ' '?[^\s\p{L}\p{N}]+[\r\n]*
 *   \s*[\r\n]+
 *   \s+(?!\S)
 *   \s+
 * Returns the length in codepoints of the match at position i (> 0). */
static int pt_match(const qwen_tok *t, const uint32_t *cp, int n, int i) {
    uint32_t c = cp[i];

    /* 1: contraction */
    if (c == '\'' && i + 1 < n) {
        uint32_t a = cp[i + 1];
        if (a >= 'A' && a <= 'Z') a += 32;
        if (i + 2 < n) {
            uint32_t b = cp[i + 2];
            if (b >= 'A' && b <= 'Z') b += 32;
            if ((a == 'r' && b == 'e') || (a == 'v' && b == 'e') ||
                (a == 'l' && b == 'l'))
                return 3;
        }
        if (a == 's' || a == 't' || a == 'm' || a == 'd') return 2;
    }

    /* 2: optional single prefix char (not CR, LF, letter, digit) + letters */
    if (is_letter(t, c)) {
        int k = i;
        while (k < n && is_letter(t, cp[k])) k++;
        return k - i;
    }
    if (c != '\r' && c != '\n' && !is_number(t, c) &&
        i + 1 < n && is_letter(t, cp[i + 1])) {
        int k = i + 1;
        while (k < n && is_letter(t, cp[k])) k++;
        return k - i;
    }

    /* 3: a single number codepoint */
    if (is_number(t, c)) return 1;

    /* 4: optional literal space + run of (not space, letter, number),
     *    then any trailing CR/LF run */
    {
        int j = i;
        if (c == ' ') j = i + 1;
        int k = j;
        while (k < n && !is_space(t, cp[k]) && !is_letter(t, cp[k]) &&
               !is_number(t, cp[k]))
            k++;
        if (k > j) {
            while (k < n && (cp[k] == '\r' || cp[k] == '\n')) k++;
            return k - i;
        }
    }

    /* 5-7: whitespace branches */
    if (is_space(t, c)) {
        int k = i;
        while (k < n && is_space(t, cp[k])) k++;
        /* 5: \s*[\r\n]+ ... the greedy \s* backtracks to the last CR or
         * LF inside the run, and [\r\n]+ extends to the end of the
         * CR/LF block containing it */
        int m = -1;
        for (int j = i; j < k; j++)
            if (cp[j] == '\r' || cp[j] == '\n') m = j;
        if (m >= 0) {
            int e = m;
            while (e < k && (cp[e] == '\r' || cp[e] == '\n')) e++;
            return e - i;
        }
        /* 6: \s+(?!\S): whole run at end of text, else all but the last
         * whitespace char (which prefixes the next piece) */
        if (k == n) return k - i;
        if (k - i >= 2) return k - i - 1;
        /* 7: \s+ */
        return k - i;
    }

    return 1; /* unreachable: every codepoint falls in some class above */
}

/* ---------- growable int buffer ---------- */
typedef struct { int *v; int n, cap; } ibuf;
static int ibuf_push(ibuf *b, int x) {
    if (b->n == b->cap) {
        int nc = b->cap ? b->cap * 2 : 64;
        int *nv = (int *)realloc(b->v, (size_t)nc * sizeof(int));
        if (!nv) return -1;
        b->v = nv; b->cap = nc;
    }
    b->v[b->n++] = x;
    return 0;
}

/* ---------- BPE over one pretokenized piece (raw bytes) ---------- */
static int bpe_piece(const qwen_tok *t, const unsigned char *pb, int plen, ibuf *out) {
    if (plen == 0) return 0;
    int *offs = (int *)malloc((size_t)plen * sizeof(int));
    int *lens = (int *)malloc((size_t)plen * sizeof(int));
    if (!offs || !lens) { free(offs); free(lens); return -1; }
    int ns = 0;
    for (int i = 0; i < plen; i++) { offs[ns] = i; lens[ns] = 1; ns++; }
    for (;;) {
        int bestrank = 0x7fffffff;
        for (int i = 0; i + 1 < ns; i++) {
            int r;
            if (qmap_get(&t->merges, pb + offs[i], lens[i] + lens[i + 1], &r) &&
                r < bestrank)
                bestrank = r;
        }
        if (bestrank == 0x7fffffff) break;
        /* merge every occurrence of the best pair, left to right */
        int w = 0;
        for (int i = 0; i < ns; i++) {
            if (i + 1 < ns) {
                int r;
                if (qmap_get(&t->merges, pb + offs[i], lens[i] + lens[i + 1], &r) &&
                    r == bestrank) {
                    offs[w] = offs[i];
                    lens[w] = lens[i] + lens[i + 1];
                    w++;
                    i++; /* consume the second symbol */
                    continue;
                }
            }
            offs[w] = offs[i];
            lens[w] = lens[i];
            w++;
        }
        ns = w;
    }
    int rc = 0;
    for (int i = 0; i < ns; i++) {
        int id;
        if (!qmap_get(&t->vocab, pb + offs[i], lens[i], &id) ||
            ibuf_push(out, id)) { rc = -1; break; }
    }
    free(offs);
    free(lens);
    return rc;
}

/* ---------- encode one plain segment (no added tokens inside) ------- */
static int encode_segment(const qwen_tok *t, const unsigned char *s, int len, ibuf *out) {
    if (len == 0) return 0;
    uint32_t *cp = (uint32_t *)malloc((size_t)len * sizeof(uint32_t));
    int *boff = (int *)malloc((size_t)len * sizeof(int));
    if (!cp || !boff) { free(cp); free(boff); return -1; }
    int n = utf8_decode(s, len, cp, boff);
    if (n < 0) { free(cp); free(boff); return -1; }
    int rc = 0;
    int i = 0;
    while (i < n) {
        int plen_cp = pt_match(t, cp, n, i);
        int b0 = boff[i];
        int b1 = (i + plen_cp < n) ? boff[i + plen_cp] : len;
        if (bpe_piece(t, s + b0, b1 - b0, out)) { rc = -1; break; }
        i += plen_cp;
    }
    free(cp);
    free(boff);
    return rc;
}

/* Longest added-token content matching at byte position pos, or 0. */
static int added_at(const qwen_tok *t, const unsigned char *s, int len, int pos, int *id_out) {
    if (!(t->first_byte[s[pos] >> 3] & (1u << (s[pos] & 7)))) return 0;
    int best = 0;
    for (uint32_t i = 0; i < t->n_added; i++) {
        uint32_t alen = t->add_off[i + 1] - t->add_off[i];
        if ((int)alen > best && pos + (int)alen <= len &&
            !memcmp(s + pos, t->add_blob + t->add_off[i], alen)) {
            best = (int)alen;
            *id_out = (int)t->add_ids[i];
        }
    }
    return best;
}

static int encode_all(const qwen_tok *t, const unsigned char *s, int len, ibuf *out) {
    int seg = 0, pos = 0;
    while (pos < len) {
        int id;
        int m = added_at(t, s, len, pos, &id);
        if (m > 0) {
            if (encode_segment(t, s + seg, pos - seg, out)) return -1;
            if (ibuf_push(out, id)) return -1;
            pos += m;
            seg = pos;
        } else {
            pos++;
        }
    }
    return encode_segment(t, s + seg, len - seg, out);
}

int qwen_tok_encode(const qwen_tok *t, const char *text, int text_len,
                    int *ids_out, int ids_cap) {
    if (!t || !text || text_len < -1 || ids_cap < 0) return -1;
    if (text_len < 0) text_len = (int)strlen(text);
    if (ids_out && ids_cap < 0) return -1;
    ibuf b = { NULL, 0, 0 };
    if (encode_all(t, (const unsigned char *)text, text_len, &b)) {
        free(b.v);
        return -1;
    }
    int count = b.n;
    if (ids_out) {
        if (ids_cap < count) {
            memcpy(ids_out, b.v, (size_t)ids_cap * sizeof(int));
            free(b.v);
            return -2;
        }
        memcpy(ids_out, b.v, (size_t)count * sizeof(int));
    }
    free(b.v);
    return count;
}

int qwen_tok_encode_count(const qwen_tok *t, const char *text, int text_len) {
    return qwen_tok_encode(t, text, text_len, NULL, 0);
}

/* ---------- decode ---------- */
static const unsigned char *id_bytes(const qwen_tok *t, int id, int *len_out) {
    if (id < 0) return NULL;
    for (uint32_t i = 0; i < t->n_added; i++) {
        if ((int)t->add_ids[i] == id) {
            *len_out = (int)(t->add_off[i + 1] - t->add_off[i]);
            return t->add_blob + t->add_off[i];
        }
    }
    if (id < (int)t->n_bpe) {
        *len_out = (int)(t->bpe_off[id + 1] - t->bpe_off[id]);
        return t->bpe_blob + t->bpe_off[id];
    }
    return NULL;
}

int qwen_tok_decode(const qwen_tok *t, const int *ids, int n, char *out, int out_cap) {
    if (!t || n < 0 || out_cap < 0 || (n > 0 && !ids) || (out_cap > 0 && !out))
        return -1;
    long total = 0;
    for (int i = 0; i < n; i++) {
        int l;
        if (!id_bytes(t, ids[i], &l)) return -1;
        total += l;
    }
    int room = out_cap > 0 ? out_cap - 1 : 0;
    long w = 0;
    for (int i = 0; i < n && w < room; i++) {
        int l;
        const unsigned char *b = id_bytes(t, ids[i], &l);
        long take = l;
        if (w + take > room) take = room - w;
        memcpy(out + w, b, (size_t)take);
        w += take;
    }
    if (out_cap > 0) out[w] = 0;
    if (total > room) return -2;
    return (int)total;
}
