/* split_nq2.c - reference .nq2 shard splitter for Tensor Beings — Web Edition.
 *
 * Reads an NTSE .nq2 pack (uniform family flag 8, UDEC family flag 32; both
 * share one container skeleton, see SHARD-SPEC.md), validates the container
 * with the same discipline as NTSE's own readers (u_pack.h up_open,
 * u_dec.h ud_open), cuts the pack into shards at tensor boundaries (row
 * subdivision only inside a single region that exceeds the max shard size),
 * and writes the shards plus a JSON manifest with per-shard SHA-256.
 *
 * Pure C, libc only. Streams the pack through a 1 MiB buffer: memory use is
 * constant in the pack size (the tensor table is the only per-pack state).
 *
 * Usage: split_nq2 <pack.nq2> <outdir> [--target BYTES] [--max BYTES]
 * Defaults: target 33554432 (32 MiB), max 50331648 (48 MiB).
 * Exit: 0 ok, 2 usage, 3 pack invalid, 4 io error.
 */
#define _POSIX_C_SOURCE 200809L
#define _FILE_OFFSET_BITS 64
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "sha256.h"

#define ALIGN 256ull
#define COPYBUF (1u << 20)

static uint64_t target_bytes = 33554432ull, max_bytes = 50331648ull;

static void die_io(const char *what, const char *path) {
    fprintf(stderr, "split_nq2: io error: %s %s\n", what, path); exit(4);
}
static void die_pack(const char *fmt, const char *a, unsigned long long b) {
    fprintf(stderr, "split_nq2: invalid pack: ");
    fprintf(stderr, fmt, a, b);
    fprintf(stderr, "\n"); exit(3);
}

/* ---- little-endian field readers (the container is little-endian) ---- */
static uint16_t le16(const uint8_t *p) { return (uint16_t)(p[0] | (p[1] << 8)); }
static uint32_t le32(const uint8_t *p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }
static uint64_t le64(const uint8_t *p) { return (uint64_t)le32(p) | ((uint64_t)le32(p + 4) << 32); }

/* ---- pack model ---- */
typedef struct {
    char *name;
    uint32_t rows, cols, ngr;
    uint64_t coff, cbytes, soff, sbytes;
} tensor_t;

static FILE *pf;
static uint64_t hdr_pos;   /* bytes of header consumed so far */

static void rd(void *buf, size_t n, const char *path) {
    if (n && fread(buf, 1, n, pf) != n) die_pack("%s: header truncated", path, 0);
    hdr_pos += n;
}
static uint32_t rd32(const char *path) { uint8_t b[4]; rd(b, 4, path); return le32(b); }
static uint64_t rd64(const char *path) { uint8_t b[8]; rd(b, 8, path); return le64(b); }

static uint64_t align_up(uint64_t x) { return (x + ALIGN - 1) / ALIGN * ALIGN; }

static int hmax_of(int bits) { return bits == 8 ? 99 : bits == 12 ? 999 : 9999; }

/* ---- pieces and shards ---- */
typedef struct { uint64_t start, len; } range_t;   /* a shard is one range */

static void push_u64(uint64_t **arr, size_t *n, size_t *cap, uint64_t v) {
    if (*n == *cap) { *cap = *cap ? *cap * 2 : 256; *arr = realloc(*arr, *cap * sizeof **arr); if (!*arr) die_io("out of memory", ""); }
    (*arr)[(*n)++] = v;
}
static int cmp_u64(const void *a, const void *b) { uint64_t x = *(const uint64_t *)a, y = *(const uint64_t *)b; return (x > y) - (x < y); }

static void json_escape(FILE *f, const char *s) {
    for (const uint8_t *p = (const uint8_t *)s; *p; p++) {
        if (*p == '"' || *p == '\\') fprintf(f, "\\%c", *p);
        else if (*p < 0x20) fprintf(f, "\\u%04x", *p);
        else fputc(*p, f);
    }
}

int main(int argc, char **argv) {
    const char *path = NULL, *outdir = NULL;
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--target") && i + 1 < argc) target_bytes = strtoull(argv[++i], NULL, 0);
        else if (!strcmp(argv[i], "--max") && i + 1 < argc) max_bytes = strtoull(argv[++i], NULL, 0);
        else if (!path) path = argv[i];
        else if (!outdir) outdir = argv[i];
        else { fprintf(stderr, "usage: split_nq2 <pack.nq2> <outdir> [--target BYTES] [--max BYTES]\n"); return 2; }
    }
    if (!path || !outdir || target_bytes == 0 || max_bytes < target_bytes) {
        fprintf(stderr, "usage: split_nq2 <pack.nq2> <outdir> [--target BYTES] [--max BYTES]\n"); return 2;
    }

    pf = fopen(path, "rb");
    if (!pf) die_io("cannot open", path);
    if (fseeko(pf, 0, SEEK_END) != 0) die_io("cannot seek", path);
    uint64_t fsize = (uint64_t)ftello(pf);
    if (fseeko(pf, 0, SEEK_SET) != 0) die_io("cannot seek", path);

    /* ---- header parse + validation (mirrors up_open / ud_open) ---- */
    uint8_t magic[4]; hdr_pos = 0; rd(magic, 4, path);
    if (memcmp(magic, "NQ2\0", 4)) die_pack("%s: not an NQ2 stream", path, 0);
    uint32_t ver = rd32(path), blk = rd32(path), ent = rd32(path);
    uint64_t tw = rd64(path), tg = rd64(path);
    uint32_t n = rd32(path);
    if (ver != 3 || blk != 128) die_pack("%s: need container version 3, block 128", path, 0);
    if (n == 0 || n > 100000u) die_pack("%s: tensor count out of range", path, 0);
    if ((uint64_t)n * 8 > fsize) die_pack("%s: tensor count larger than the file", path, 0);
    uint64_t *gc = malloc((size_t)n * 8); if (!gc) die_io("out of memory", "");
    for (uint32_t i = 0; i < n; i++) gc[i] = rd64(path);
    uint64_t gen = rd64(path);
    uint32_t flags = rd32(path);
    uint32_t prm[6]; for (int i = 0; i < 6; i++) prm[i] = rd32(path);
    uint64_t body = rd64(path);
    int bits = (int)prm[0];
    const char *family;
    if (flags == 8) {
        family = "uniform";
        if (!(bits == 4 || bits == 6 || bits == 8 || bits == 12)) die_pack("%s: uniform bits not 4, 6, 8 or 12", path, 0);
        if ((int)prm[1] != (1 << (bits - 1)) - 1 || (int)prm[2] != (1 << (bits - 1))) die_pack("%s: inconsistent uniform header", path, 0);
    } else if (flags == 32) {
        family = "udec";
        if (!(bits == 8 || bits == 12 || bits == 16)) die_pack("%s: UDEC bits not 8, 12 or 16", path, 0);
        if ((int)prm[1] != hmax_of(bits) || (int)prm[2] != hmax_of(bits)) die_pack("%s: inconsistent UDEC header", path, 0);
    } else die_pack("%s: flags not 8 (uniform) or 32 (UDEC)", path, (unsigned long long)flags);
    if (prm[3] != 1 || prm[4] != 256 || prm[5] != 0) die_pack("%s: bad scale-format, alignment or reserved field", path, 0);
    if (ent != (1u << (unsigned)bits)) die_pack("%s: entries field disagrees with bits", path, 0);
    uint64_t gbytes = 16ull * (uint64_t)bits;

    tensor_t *T = calloc(n, sizeof *T); if (!T) die_io("out of memory", "");
    uint64_t sw = 0, sg = 0, hdr_size = 80ull + 8ull * n;
    for (uint32_t i = 0; i < n; i++) {
        uint8_t lb[2]; rd(lb, 2, path); uint32_t L = le16(lb);
        if (L == 0 || L >= 160) die_pack("%s: tensor name length out of range", path, 0);
        char *nm = malloc(L + 1); if (!nm) die_io("out of memory", "");
        rd(nm, L, path); nm[L] = 0;
        if (strlen(nm) != L) { free(nm); die_pack("%s: tensor name holds a zero byte", path, 0); }
        T[i].name = nm;
        T[i].rows = rd32(path); T[i].cols = rd32(path); T[i].ngr = rd32(path);
        T[i].coff = rd64(path); T[i].cbytes = rd64(path); T[i].soff = rd64(path); T[i].sbytes = rd64(path);
        hdr_size += 46ull + L;
        if (T[i].rows == 0 || T[i].cols == 0 || T[i].ngr != (T[i].cols + 127) / 128) die_pack("%s: bad shape or group count", T[i].name, 0);
        if ((uint64_t)T[i].rows * T[i].ngr != gc[i]) die_pack("%s: group count disagrees with the group table", T[i].name, 0);
        if (T[i].cbytes != (uint64_t)T[i].rows * T[i].ngr * gbytes || T[i].sbytes != (uint64_t)T[i].rows * T[i].ngr * 2)
            die_pack("%s: byte counts do not match its shape", T[i].name, 0);
        if (T[i].coff % ALIGN || T[i].soff % ALIGN) die_pack("%s: offset not 256-byte aligned", T[i].name, 0);
        if (T[i].coff < body || T[i].soff < T[i].coff + T[i].cbytes || T[i].soff + T[i].sbytes > fsize)
            die_pack("%s: data lies outside the body or past the end of the file", T[i].name, 0);
        if (i > 0 && T[i].coff < T[i - 1].soff + T[i - 1].sbytes) die_pack("%s: overlaps the previous tensor", T[i].name, 0);
        for (uint32_t k = 0; k < i; k++) if (!strcmp(T[k].name, T[i].name)) die_pack("tensor name %s appears twice", T[i].name, 0);
        sw += (uint64_t)T[i].rows * T[i].cols; sg += gc[i];
    }
    if (hdr_pos != hdr_size) die_pack("%s: header size mismatch", path, 0);
    if (body != align_up(hdr_size)) die_pack("%s: body offset is wrong", path, 0);
    if (T[n - 1].soff + T[n - 1].sbytes != fsize) die_pack("%s: file does not end at the last tensor", path, 0);
    if (sw != tw || sg != tg) die_pack("%s: total weight or group count disagrees with the tensor table", path, 0);
    free(gc);

    /* ---- cut planning: boundaries -> intervals -> pieces -> shards ---- */
    uint64_t *bnd = NULL; size_t nb = 0, cb = 0;
    push_u64(&bnd, &nb, &cb, 0); push_u64(&bnd, &nb, &cb, body); push_u64(&bnd, &nb, &cb, fsize);
    for (uint32_t i = 0; i < n; i++) {
        push_u64(&bnd, &nb, &cb, T[i].coff); push_u64(&bnd, &nb, &cb, T[i].coff + T[i].cbytes);
        push_u64(&bnd, &nb, &cb, T[i].soff); push_u64(&bnd, &nb, &cb, T[i].soff + T[i].sbytes);
    }
    qsort(bnd, nb, sizeof *bnd, cmp_u64);
    size_t w = 0; for (size_t i = 0; i < nb; i++) if (i == 0 || bnd[i] != bnd[w - 1]) bnd[w++] = bnd[i];
    nb = w;

    /* pieces: intervals, with oversize regions subdivided at row boundaries */
    range_t *pc = NULL; size_t npc = 0, cpc = 0;
    for (size_t i = 0; i + 1 < nb; i++) {
        uint64_t a = bnd[i], len = bnd[i + 1] - bnd[i];
        /* is this interval exactly one tensor region? */
        uint64_t stride = 0;
        for (uint32_t t = 0; t < n && !stride; t++) {
            if (a == T[t].coff && len == T[t].cbytes) stride = (uint64_t)T[t].ngr * gbytes;
            else if (a == T[t].soff && len == T[t].sbytes) stride = (uint64_t)T[t].ngr * 2;
        }
        if (stride && len > max_bytes) {
            uint64_t rows_per = max_bytes / stride; if (rows_per == 0) rows_per = 1;
            for (uint64_t off = 0; off < len; ) {
                uint64_t take = rows_per * stride; if (take > len - off) take = len - off;
                if (npc == cpc) { cpc = cpc ? cpc * 2 : 256; pc = realloc(pc, cpc * sizeof *pc); if (!pc) die_io("out of memory", ""); }
                pc[npc].start = a + off; pc[npc].len = take; npc++; off += take;
            }
        } else {
            if (npc == cpc) { cpc = cpc ? cpc * 2 : 256; pc = realloc(pc, cpc * sizeof *pc); if (!pc) die_io("out of memory", ""); }
            pc[npc].start = a; pc[npc].len = len; npc++;
        }
    }
    free(bnd);

    /* greedy packing of pieces into shards */
    range_t *sh = NULL; size_t nsh = 0, csh = 0;
    for (size_t i = 0; i < npc; i++) {
        if (nsh && sh[nsh - 1].len &&
            (sh[nsh - 1].len + pc[i].len > target_bytes || sh[nsh - 1].len + pc[i].len > max_bytes)) {
            if (nsh == csh) { csh = csh ? csh * 2 : 64; sh = realloc(sh, csh * sizeof *sh); if (!sh) die_io("out of memory", ""); }
            sh[nsh].start = pc[i].start; sh[nsh].len = 0; nsh++;
        }
        if (!nsh) {
            if (nsh == csh) { csh = csh ? csh * 2 : 64; sh = realloc(sh, csh * sizeof *sh); if (!sh) die_io("out of memory", ""); }
            sh[nsh].start = pc[i].start; sh[nsh].len = 0; nsh++;
        }
        sh[nsh - 1].len += pc[i].len;
    }
    free(pc);
    /* tiling invariant */
    if (!nsh || sh[0].start != 0) die_pack("%s: internal tiling failure", path, 0);
    for (size_t i = 1; i < nsh; i++) if (sh[i].start != sh[i - 1].start + sh[i - 1].len) die_pack("%s: internal tiling failure", path, 0);
    if (sh[nsh - 1].start + sh[nsh - 1].len != fsize) die_pack("%s: internal tiling failure", path, 0);

    /* ---- copy pass: write shards, hash shards and the whole pack ---- */
    char (*shard_sha)[65] = malloc(nsh * sizeof *shard_sha); if (!shard_sha) die_io("out of memory", "");
    char (*shard_name)[96] = malloc(nsh * sizeof *shard_name); if (!shard_name) die_io("out of memory", "");
    uint8_t *buf = malloc(COPYBUF); if (!buf) die_io("out of memory", "");
    sha256_ctx pack_hash; sha256_init(&pack_hash);
    for (size_t s = 0; s < nsh; s++) {
        snprintf(shard_name[s], sizeof shard_name[s], "%016llx-s%04zu.nq2s", (unsigned long long)gen, s);
        char outpath[4096];
        if (snprintf(outpath, sizeof outpath, "%s/%s", outdir, shard_name[s]) >= (int)sizeof outpath) die_io("path too long", outdir);
        FILE *o = fopen(outpath, "wb"); if (!o) die_io("cannot create", outpath);
        if (fseeko(pf, (off_t)sh[s].start, SEEK_SET) != 0) die_io("cannot seek", path);
        sha256_ctx h; sha256_init(&h);
        uint64_t left = sh[s].len;
        while (left) {
            size_t want = left > COPYBUF ? COPYBUF : (size_t)left;
            size_t got = fread(buf, 1, want, pf);
            if (got != want) { fclose(o); die_io("short read on", path); }
            if (fwrite(buf, 1, got, o) != got) { fclose(o); die_io("short write on", outpath); }
            sha256_update(&h, buf, got); sha256_update(&pack_hash, buf, got);
            left -= got;
        }
        if (fclose(o) != 0) die_io("cannot close", outpath);
        uint8_t dig[32]; sha256_final(&h, dig); sha256_hex(dig, shard_sha[s]);
    }
    uint8_t pdig[32]; sha256_final(&pack_hash, pdig); char pack_sha[65]; sha256_hex(pdig, pack_sha);
    fclose(pf);

    /* ---- manifest ---- */
    char mpath[4096];
    if (snprintf(mpath, sizeof mpath, "%s/%016llx.manifest.json", outdir, (unsigned long long)gen) >= (int)sizeof mpath) die_io("path too long", outdir);
    FILE *mf = fopen(mpath, "wb"); if (!mf) die_io("cannot create", mpath);
    fprintf(mf, "{\n  \"format\": \"nq2-shard-manifest\",\n  \"version\": 1,\n  \"created_by\": \"split_nq2 1.0\",\n");
    fprintf(mf, "  \"pack\": {\n    \"family\": \"%s\",\n    \"flags\": %u,\n    \"bits\": %d,\n    \"container_version\": 3,\n    \"block\": 128,\n",
            family, flags, bits);
    fprintf(mf, "    \"generation\": \"%016llx\",\n    \"pack_bytes\": %llu,\n    \"pack_sha256\": \"%s\",\n    \"body_offset\": %llu,\n",
            (unsigned long long)gen, (unsigned long long)fsize, pack_sha, (unsigned long long)body);
    fprintf(mf, "    \"tensor_count\": %u,\n    \"total_weights\": %llu,\n    \"total_groups\": %llu\n  },\n",
            n, (unsigned long long)tw, (unsigned long long)tg);
    fprintf(mf, "  \"policy\": { \"target_bytes\": %llu, \"max_bytes\": %llu },\n",
            (unsigned long long)target_bytes, (unsigned long long)max_bytes);
    fprintf(mf, "  \"shards\": [\n");
    for (size_t s = 0; s < nsh; s++)
        fprintf(mf, "    { \"id\": %zu, \"file\": \"%s\", \"pack_offset\": %llu, \"bytes\": %llu, \"sha256\": \"%s\" }%s\n",
                s, shard_name[s], (unsigned long long)sh[s].start, (unsigned long long)sh[s].len, shard_sha[s], s + 1 < nsh ? "," : "");
    fprintf(mf, "  ],\n  \"tensors\": [\n");
    for (uint32_t i = 0; i < n; i++) {
        fprintf(mf, "    { \"index\": %u, \"name\": \"", i); json_escape(mf, T[i].name);
        fprintf(mf, "\", \"rows\": %u, \"cols\": %u, \"groups_per_row\": %u,\n", T[i].rows, T[i].cols, T[i].ngr);
        const char *lbl[2] = { "codes", "scales" };
        for (int r = 0; r < 2; r++) {
            uint64_t rs = r ? T[i].soff : T[i].coff, rl = r ? T[i].sbytes : T[i].cbytes;
            fprintf(mf, "      \"%s\": { \"pack_offset\": %llu, \"bytes\": %llu, \"fragments\": [",
                    lbl[r], (unsigned long long)rs, (unsigned long long)rl);
            int first = 1;
            for (size_t s = 0; s < nsh; s++) {
                uint64_t ss = sh[s].start, se = sh[s].start + sh[s].len;
                if (se <= rs || ss >= rs + rl) continue;
                uint64_t fs = rs > ss ? rs : ss, fe = rs + rl < se ? rs + rl : se;
                fprintf(mf, "%s{ \"shard\": %zu, \"shard_offset\": %llu, \"bytes\": %llu }",
                        first ? " " : ", ", s, (unsigned long long)(fs - ss), (unsigned long long)(fe - fs));
                first = 0;
            }
            fprintf(mf, " ] }%s\n", r ? "" : ",");
        }
        fprintf(mf, "    }%s\n", i + 1 < n ? "," : "");
    }
    fprintf(mf, "  ],\n  \"signature\": null\n}\n");
    if (fclose(mf) != 0) die_io("cannot close", mpath);

    printf("split_nq2: %s pack, bits %d, gen %016llx, %u tensors, %llu bytes -> %zu shards in %s\n",
           family, bits, (unsigned long long)gen, n, (unsigned long long)fsize, nsh, outdir);
    printf("split_nq2: manifest %s\n", mpath);
    return 0;
}
