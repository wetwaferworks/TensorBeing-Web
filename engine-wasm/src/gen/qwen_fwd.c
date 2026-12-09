/* qwen_fwd.c - Qwen2.5 forward pass over a packed U4 .nq2 pack.
 * See qwen_fwd.h for the architecture and the rules. Pure C (gnu11),
 * no vendor headers or macros. The pack reader surface is NTSE's own
 * uniform reader (src/ntse/plusone/u_pack.h: up_open / up_find /
 * up_decode_row / up_get / up_h2f), the same surface tpw_adapter.c uses.
 * Row access is streaming: one tensor's codes are read sequentially from
 * the pack file, one row at a time, and decoded in place; the tensor's
 * scales (small: rows * groups * 2 bytes) are loaded once per matvec.
 * The whole pack is never decoded into RAM.
 *
 * Summation order is fixed and scalar everywhere: matvec dots ascend the
 * input index, attention ascends positions, softmax sums ascend. That is
 * the port's standing doctrine (PORT-INVENTORY.md, SIMD section). */
#define _POSIX_C_SOURCE 200809L
#define _FILE_OFFSET_BITS 64
#include "gen/qwen_fwd.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "plusone/u_pack.h"

#define QF_LAYERS 28
#define QF_HIDDEN 1536
#define QF_HEADS 12
#define QF_KV_HEADS 2
#define QF_HEAD_DIM 128
#define QF_INTER 8960
#define QF_VOCAB 151936
#define QF_MAX_POS 2048
#define QF_GROUP 128
#define QF_BLOCK_ROWS 1024
#define QF_EPS 1e-6f
#define QF_ROPE_THETA 1000000.0

/* Per-layer tensor slots, in pack-name order of construction. */
enum {
    T_IN_NORM = 0,
    T_POST_NORM,
    T_Q_W,
    T_Q_B,
    T_K_W,
    T_K_B,
    T_V_W,
    T_V_B,
    T_O_W,
    T_GATE_W,
    T_UP_W,
    T_DOWN_W,
    T_PER_LAYER
};

struct qwen_fwd {
    up_pack pack;          /* directory only; up_open closes its file */
    FILE *fp;              /* our own streaming handle on the pack */
    const up_tensor *embed;
    const up_tensor *final_norm_t;
    const up_tensor *lt[QF_LAYERS][T_PER_LAYER];
    /* Cached small tensors, decoded once at open. */
    float *norm_w[QF_LAYERS][2]; /* [layer][0]=input, [1]=post-attention */
    float *bias[QF_LAYERS][3];   /* [layer][0]=q 1536, [1]=k 256, [2]=v 256 */
    float *final_norm;           /* 1536 */
    /* KV cache: [layer][pos][kv_dim 256]. */
    float *kv_k, *kv_v;
    int pos;
    /* Scratch. */
    float *x, *xn, *q, *kv, *attn, *gate, *upv, *mid;
    float *logits;
    float *scores;               /* QF_MAX_POS */
    uint8_t *row_codes;          /* one row of codes, max cols */
    uint8_t *block_codes;        /* QF_BLOCK_ROWS rows of codes, streamed in blocks */
    uint16_t *row_scales;        /* one row of scales */
    uint16_t *tensor_scales;     /* scales of the tensor in the current matvec */
    size_t tensor_scales_cap;
    float *row_f;                /* one decoded row (small tensors, norms) */
};

static int seek_to(FILE *fp, uint64_t off) {
#ifdef _WIN32
    return _fseeki64(fp, (long long)off, SEEK_SET) != 0 ? -1 : 0;
#else
    return fseeko(fp, (off_t)off, SEEK_SET) != 0 ? -1 : 0;
#endif
}

/* Load one tensor's scales into the scratch buffer. 0 ok, -1 fail. */
static int load_scales(qwen_fwd *f, const up_tensor *t) {
    size_t n = (size_t)t->rows * t->ngr;
    if (n > f->tensor_scales_cap) {
        uint16_t *ns = (uint16_t *)realloc(f->tensor_scales, n * sizeof(uint16_t));
        if (!ns) return -1;
        f->tensor_scales = ns;
        f->tensor_scales_cap = n;
    }
    if (seek_to(f->fp, t->soff) != 0) return -1;
    if (fread(f->tensor_scales, sizeof(uint16_t), n, f->fp) != n) return -1;
    return 0;
}

/* Decode row r of tensor t into out (t->cols floats). Codes and scales for
 * just this row are read from the file. 0 ok, -1 fail. */
static int decode_row_at(qwen_fwd *f, const up_tensor *t, uint32_t r, float *out) {
    size_t cbytes_row = (size_t)t->ngr * (size_t)up_gbytes(f->pack.bits);
    if (seek_to(f->fp, t->coff + (uint64_t)r * cbytes_row) != 0) return -1;
    if (fread(f->row_codes, 1, cbytes_row, f->fp) != cbytes_row) return -1;
    if (seek_to(f->fp, t->soff + (uint64_t)r * t->ngr * 2u) != 0) return -1;
    if (fread(f->row_scales, sizeof(uint16_t), t->ngr, f->fp) != t->ngr) return -1;
    up_decode_row(f->row_codes, f->row_scales, (int)t->cols, f->pack.bits, out);
    return 0;
}

/* out[rows] = W * in, W a packed tensor, streamed row by row in ascending
 * row order; each dot ascends the input index. bias may be NULL.
 * Returns 0 ok, -1 on a read failure. */
static int matvec(qwen_fwd *f, const up_tensor *t, const float *in, const float *bias, float *out) {
    const int cols = (int)t->cols, ngr = (int)t->ngr;
    const int gb = up_gbytes(f->pack.bits), off = f->pack.off;
    if (load_scales(f, t) != 0) return -1;
    if (seek_to(f->fp, t->coff) != 0) return -1;
    const size_t row_bytes = (size_t)ngr * (size_t)gb;
    for (uint32_t r = 0; r < t->rows; r++) {
        /* Codes stream in blocks of QF_BLOCK_ROWS rows: one large fread per
         * block keeps the pack reader sequential and readahead-friendly
         * (row-at-a-time reads measurably starved on the bench disk). */
        if (r % QF_BLOCK_ROWS == 0) {
            uint32_t chunk = t->rows - r;
            if (chunk > QF_BLOCK_ROWS) chunk = QF_BLOCK_ROWS;
            if (fread(f->block_codes, 1, (size_t)chunk * row_bytes, f->fp) != (size_t)chunk * row_bytes)
                return -1;
        }
        const uint8_t *rowp = f->block_codes + (size_t)(r % QF_BLOCK_ROWS) * row_bytes;
        const uint16_t *sc = f->tensor_scales + (size_t)r * ngr;
        float acc = bias ? bias[r] : 0.0f;
        for (int gi = 0; gi < ngr; gi++) {
            const float sd = up_h2f(sc[gi]);
            const uint8_t *gp = rowp + (size_t)gi * gb;
            const float *iv = in + (size_t)gi * QF_GROUP;
            const int n = (gi + 1) * QF_GROUP <= cols ? QF_GROUP : cols - gi * QF_GROUP;
            if (sd == 0.0f) continue; /* zero-scale group decodes to all zeros */
            for (int k = 0; k < n; k++) {
                int qv = (int)up_get(f->pack.bits, gp, k) - off;
                acc += (float)qv * sd * iv[k];
            }
        }
        out[r] = acc;
    }
    return 0;
}

/* y = rmsnorm(x) * w, in place-safe (y may alias x only via separate buffer use). */
static void rmsnorm(const float *x, const float *w, float *y, int n) {
    float ss = 0.0f;
    for (int i = 0; i < n; i++) ss += x[i] * x[i];
    float inv = 1.0f / sqrtf(ss / (float)n + QF_EPS);
    for (int i = 0; i < n; i++) y[i] = x[i] * inv * w[i];
}

static float silu(float v) { return v / (1.0f + expf(-v)); }

/* Rotate-half RoPE for one head vector of QF_HEAD_DIM at position pos. */
static void rope(float *v, int pos) {
    for (int i = 0; i < QF_HEAD_DIM / 2; i++) {
        double inv_freq = pow(QF_ROPE_THETA, -(double)i / (double)(QF_HEAD_DIM / 2));
        double ang = (double)pos * inv_freq;
        float c = (float)cos(ang), s = (float)sin(ang);
        float x1 = v[i], x2 = v[i + QF_HEAD_DIM / 2];
        v[i] = x1 * c - x2 * s;
        v[i + QF_HEAD_DIM / 2] = x2 * c + x1 * s;
    }
}

static const char *layer_name(int layer, int slot, char *buf, size_t cap) {
    const char *fmt = NULL;
    switch (slot) {
        case T_IN_NORM: fmt = "model.layers.%d.input_layernorm.weight"; break;
        case T_POST_NORM: fmt = "model.layers.%d.post_attention_layernorm.weight"; break;
        case T_Q_W: fmt = "model.layers.%d.self_attn.q_proj.weight"; break;
        case T_Q_B: fmt = "model.layers.%d.self_attn.q_proj.bias"; break;
        case T_K_W: fmt = "model.layers.%d.self_attn.k_proj.weight"; break;
        case T_K_B: fmt = "model.layers.%d.self_attn.k_proj.bias"; break;
        case T_V_W: fmt = "model.layers.%d.self_attn.v_proj.weight"; break;
        case T_V_B: fmt = "model.layers.%d.self_attn.v_proj.bias"; break;
        case T_O_W: fmt = "model.layers.%d.self_attn.o_proj.weight"; break;
        case T_GATE_W: fmt = "model.layers.%d.mlp.gate_proj.weight"; break;
        case T_UP_W: fmt = "model.layers.%d.mlp.up_proj.weight"; break;
        case T_DOWN_W: fmt = "model.layers.%d.mlp.down_proj.weight"; break;
        default: return NULL;
    }
    snprintf(buf, cap, fmt, layer);
    return buf;
}

static int expect_shape(const up_tensor *t, uint32_t rows, uint32_t cols) {
    return t && t->rows == rows && t->cols == cols ? 0 : -1;
}

/* Decode a whole small tensor (rows*cols floats) into a fresh buffer. */
static float *decode_small(qwen_fwd *f, const up_tensor *t) {
    float *buf = (float *)malloc((size_t)t->rows * t->cols * sizeof(float));
    if (!buf) return NULL;
    for (uint32_t r = 0; r < t->rows; r++) {
        if (decode_row_at(f, t, r, buf + (size_t)r * t->cols) != 0) {
            free(buf);
            return NULL;
        }
    }
    return buf;
}

int qwen_fwd_open(qwen_fwd **out, const char *pack_path) {
    if (!out || !pack_path) return -1;
    *out = NULL;
    qwen_fwd *f = (qwen_fwd *)calloc(1, sizeof *f);
    if (!f) return -1;
    char why[512];
    why[0] = '\0';
    if (up_open(&f->pack, pack_path, why, sizeof why) != 0) goto fail;
    if (f->pack.bits != 4 || f->pack.n != 338) goto fail;
    f->fp = fopen(pack_path, "rb");
    if (!f->fp) goto fail;

    f->embed = up_find(&f->pack, "model.embed_tokens.weight");
    f->final_norm_t = up_find(&f->pack, "model.norm.weight");
    if (expect_shape(f->embed, QF_VOCAB, QF_HIDDEN) != 0) goto fail;
    if (expect_shape(f->final_norm_t, 1, QF_HIDDEN) != 0) goto fail;

    {
        static const uint32_t shapes[T_PER_LAYER][2] = {
            {1, QF_HIDDEN}, {1, QF_HIDDEN}, {QF_HIDDEN, QF_HIDDEN}, {1, QF_HIDDEN},
            {QF_KV_HEADS * QF_HEAD_DIM, QF_HIDDEN}, {1, QF_KV_HEADS * QF_HEAD_DIM},
            {QF_KV_HEADS * QF_HEAD_DIM, QF_HIDDEN}, {1, QF_KV_HEADS * QF_HEAD_DIM},
            {QF_HIDDEN, QF_HIDDEN}, {QF_INTER, QF_HIDDEN}, {QF_INTER, QF_HIDDEN},
            {QF_HIDDEN, QF_INTER}};
        char name[128];
        for (int l = 0; l < QF_LAYERS; l++) {
            for (int s = 0; s < T_PER_LAYER; s++) {
                layer_name(l, s, name, sizeof name);
                f->lt[l][s] = up_find(&f->pack, name);
                if (expect_shape(f->lt[l][s], shapes[s][0], shapes[s][1]) != 0) goto fail;
            }
        }
    }

    /* Row scratch first: decode_small below uses it. */
    f->row_codes = (uint8_t *)malloc((size_t)(QF_INTER / QF_GROUP) * (size_t)up_gbytes(4));
    f->block_codes = (uint8_t *)malloc((size_t)QF_BLOCK_ROWS * (QF_INTER / QF_GROUP) * (size_t)up_gbytes(4));
    f->row_scales = (uint16_t *)malloc((QF_INTER / QF_GROUP) * sizeof(uint16_t));
    f->row_f = (float *)malloc(QF_INTER * sizeof(float));
    if (!f->row_codes || !f->block_codes || !f->row_scales || !f->row_f) goto fail;

    /* Cache the small tensors. */
    f->final_norm = decode_small(f, f->final_norm_t);
    if (!f->final_norm) goto fail;
    for (int l = 0; l < QF_LAYERS; l++) {
        f->norm_w[l][0] = decode_small(f, f->lt[l][T_IN_NORM]);
        f->norm_w[l][1] = decode_small(f, f->lt[l][T_POST_NORM]);
        f->bias[l][0] = decode_small(f, f->lt[l][T_Q_B]);
        f->bias[l][1] = decode_small(f, f->lt[l][T_K_B]);
        f->bias[l][2] = decode_small(f, f->lt[l][T_V_B]);
        if (!f->norm_w[l][0] || !f->norm_w[l][1] || !f->bias[l][0] || !f->bias[l][1] || !f->bias[l][2])
            goto fail;
    }

    /* Scratch and KV cache. */
    f->kv_k = (float *)malloc((size_t)QF_LAYERS * QF_MAX_POS * QF_KV_HEADS * QF_HEAD_DIM * sizeof(float));
    f->kv_v = (float *)malloc((size_t)QF_LAYERS * QF_MAX_POS * QF_KV_HEADS * QF_HEAD_DIM * sizeof(float));
    f->x = (float *)malloc(QF_HIDDEN * sizeof(float));
    f->xn = (float *)malloc(QF_HIDDEN * sizeof(float));
    f->q = (float *)malloc(QF_HIDDEN * sizeof(float));
    f->kv = (float *)malloc(QF_KV_HEADS * QF_HEAD_DIM * sizeof(float));
    f->attn = (float *)malloc(QF_HIDDEN * sizeof(float));
    f->gate = (float *)malloc(QF_INTER * sizeof(float));
    f->upv = (float *)malloc(QF_INTER * sizeof(float));
    f->mid = (float *)malloc(QF_INTER * sizeof(float));
    f->logits = (float *)malloc(QF_VOCAB * sizeof(float));
    f->scores = (float *)malloc(QF_MAX_POS * sizeof(float));
    if (!f->kv_k || !f->kv_v || !f->x || !f->xn || !f->q || !f->kv || !f->attn || !f->gate ||
        !f->upv || !f->mid || !f->logits || !f->scores)
        goto fail;

    f->pos = 0;
    *out = f;
    return 0;
fail:
    qwen_fwd_close(f);
    return -1;
}

int qwen_fwd_reset(qwen_fwd *f) {
    if (!f) return -1;
    f->pos = 0;
    return 0;
}

int qwen_fwd_push(qwen_fwd *f, int token_id) {
    if (!f || token_id < 0 || token_id >= QF_VOCAB) return -1;
    if (f->pos >= QF_MAX_POS) return -1;
    const int pos = f->pos;

    /* Embedding lookup (tied embedding table, row = token). */
    if (decode_row_at(f, f->embed, (uint32_t)token_id, f->x) != 0) return -1;

    for (int l = 0; l < QF_LAYERS; l++) {
        /* Attention block. */
        rmsnorm(f->x, f->norm_w[l][0], f->xn, QF_HIDDEN);
        if (matvec(f, f->lt[l][T_Q_W], f->xn, f->bias[l][0], f->q) != 0) return -1;
        if (matvec(f, f->lt[l][T_K_W], f->xn, f->bias[l][1], f->kv) != 0) return -1;
        float *kdst = f->kv_k + ((size_t)l * QF_MAX_POS + pos) * (QF_KV_HEADS * QF_HEAD_DIM);
        memcpy(kdst, f->kv, QF_KV_HEADS * QF_HEAD_DIM * sizeof(float));
        if (matvec(f, f->lt[l][T_V_W], f->xn, f->bias[l][2], f->kv) != 0) return -1;
        float *vdst = f->kv_v + ((size_t)l * QF_MAX_POS + pos) * (QF_KV_HEADS * QF_HEAD_DIM);
        memcpy(vdst, f->kv, QF_KV_HEADS * QF_HEAD_DIM * sizeof(float));

        for (int h = 0; h < QF_HEADS; h++) rope(f->q + (size_t)h * QF_HEAD_DIM, pos);
        for (int h = 0; h < QF_KV_HEADS; h++) rope(kdst + (size_t)h * QF_HEAD_DIM, pos);

        const float scale = 1.0f / sqrtf((float)QF_HEAD_DIM);
        for (int h = 0; h < QF_HEADS; h++) {
            const int kvh = h / (QF_HEADS / QF_KV_HEADS);
            const float *qh = f->q + (size_t)h * QF_HEAD_DIM;
            float mx = 0.0f;
            for (int t = 0; t <= pos; t++) {
                const float *kh = f->kv_k + ((size_t)l * QF_MAX_POS + t) * (QF_KV_HEADS * QF_HEAD_DIM) +
                                  (size_t)kvh * QF_HEAD_DIM;
                float acc = 0.0f;
                for (int d = 0; d < QF_HEAD_DIM; d++) acc += qh[d] * kh[d];
                f->scores[t] = acc * scale;
                if (t == 0 || f->scores[t] > mx) mx = f->scores[t];
            }
            float sum = 0.0f;
            for (int t = 0; t <= pos; t++) {
                f->scores[t] = expf(f->scores[t] - mx);
                sum += f->scores[t];
            }
            float *oh = f->attn + (size_t)h * QF_HEAD_DIM;
            for (int d = 0; d < QF_HEAD_DIM; d++) oh[d] = 0.0f;
            for (int t = 0; t <= pos; t++) {
                const float p = f->scores[t] / sum;
                const float *vh = f->kv_v + ((size_t)l * QF_MAX_POS + t) * (QF_KV_HEADS * QF_HEAD_DIM) +
                                  (size_t)kvh * QF_HEAD_DIM;
                for (int d = 0; d < QF_HEAD_DIM; d++) oh[d] += p * vh[d];
            }
        }
        if (matvec(f, f->lt[l][T_O_W], f->attn, NULL, f->xn) != 0) return -1;
        for (int i = 0; i < QF_HIDDEN; i++) f->x[i] += f->xn[i];

        /* MLP block: SwiGLU. */
        rmsnorm(f->x, f->norm_w[l][1], f->xn, QF_HIDDEN);
        if (matvec(f, f->lt[l][T_GATE_W], f->xn, NULL, f->gate) != 0) return -1;
        if (matvec(f, f->lt[l][T_UP_W], f->xn, NULL, f->upv) != 0) return -1;
        for (int i = 0; i < QF_INTER; i++) f->mid[i] = silu(f->gate[i]) * f->upv[i];
        if (matvec(f, f->lt[l][T_DOWN_W], f->mid, NULL, f->xn) != 0) return -1;
        for (int i = 0; i < QF_HIDDEN; i++) f->x[i] += f->xn[i];
    }

    /* Final norm and tied-embedding logits. */
    rmsnorm(f->x, f->final_norm, f->xn, QF_HIDDEN);
    if (matvec(f, f->embed, f->xn, NULL, f->logits) != 0) return -1;

    f->pos = pos + 1;
    return 0;
}

const float *qwen_fwd_logits(const qwen_fwd *f) { return f ? f->logits : NULL; }
int qwen_fwd_vocab_size(const qwen_fwd *f) { return f ? QF_VOCAB : 0; }
unsigned long long qwen_fwd_generation(const qwen_fwd *f) {
    return f ? (unsigned long long)f->pack.gen : 0ull;
}

void qwen_fwd_close(qwen_fwd *f) {
    if (!f) return;
    if (f->fp) fclose(f->fp);
    free(f->pack.t);
    free(f->final_norm);
    for (int l = 0; l < QF_LAYERS; l++) {
        free(f->norm_w[l][0]);
        free(f->norm_w[l][1]);
        free(f->bias[l][0]);
        free(f->bias[l][1]);
        free(f->bias[l][2]);
    }
    free(f->kv_k);
    free(f->kv_v);
    free(f->x);
    free(f->xn);
    free(f->q);
    free(f->kv);
    free(f->attn);
    free(f->gate);
    free(f->upv);
    free(f->mid);
    free(f->logits);
    free(f->scores);
    free(f->row_codes);
    free(f->block_codes);
    free(f->row_scales);
    free(f->tensor_scales);
    free(f->row_f);
    free(f);
}
