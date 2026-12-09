/* udec_dtc_lane.h - the UDEC Split DTC lane for the Tensor Beings — Web Edition port.
 *
 * The kernels are Elfie's u_dtc_dec.c table-build and apply jobs (NTSE
 * plusone/), lifted out of their bench harness into a callable lane:
 * pk_parallel row ranges become plain loops (the port is single-threaded;
 * the lane's output never depended on the thread count by design), and the
 * harness's timing/printing stays behind in the tool.
 *
 * Lanes:
 *   TPW_UDTC_FULL  - one table TF[k][c] = x_k * (c - hmax), 2*hmax+1 entries
 *                    per activation (199 / 1999 / 19999 for UDEC 8/12/16).
 *   TPW_UDTC_SPLIT - Split DTC: digit-place tables TP[p][k*10+d] =
 *                    x_k * place_p * d, 10 * nplaces entries per activation
 *                    (20 / 30 / 40). JD's ruling makes this the primary lane.
 *
 * Summation order is the harness's own: per row, per group, the group scale
 * (sd / step) applied once per group after the inner sum. Bit-for-bit the
 * same arithmetic as u_dtc_dec.c at any thread count.
 *
 * SIMD: the table builds are elementwise multiplies by a constant or by an
 * index ramp - with __wasm_simd128__ they run 4-wide (f32x4). IEEE f32
 * multiply is exact per element, so the SIMD and scalar builds agree bit
 * for bit. The apply inner loop is a digit gather and stays scalar (see
 * PORT-INVENTORY.md). */
#ifndef TPW_UDEC_DTC_LANE_H
#define TPW_UDEC_DTC_LANE_H

#include <stdint.h>
#include <stddef.h>
#include "plusone/u_dec.h"

#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif

#define TPW_UDTC_FULL 0
#define TPW_UDTC_SPLIT 1

typedef struct {
    int bits;        /* 8, 12 or 16 */
    int hmax;        /* ud_hmax(bits) */
    int step;        /* ud_step(bits) */
    int NP;          /* digit places: 2, 3 or 4 */
    int NC;          /* code count: 2*hmax + 1 */
    int places[4];   /* decimal places, high to low: {100,10,1} for UDEC12 */
    float *lsg;      /* per-code sign lookup, NC floats (caller-owned) */
    uint8_t *ldg;    /* per-code digit lookup, NC * NP bytes (caller-owned) */
} tpw_udec_dtc;

/* Fill the context and the per-code sign/digit lookups (built once per bits
 * width, shared by every tensor and vector, exactly as in the harness).
 * lsg needs NC floats, ldg NC*NP bytes. Returns 0 or -1 for a bad width. */
static inline int tpw_udec_dtc_init(tpw_udec_dtc *D, int bits, float *lsg, uint8_t *ldg) {
    if (!(bits == 8 || bits == 12 || bits == 16)) return -1;
    D->bits = bits;
    D->hmax = ud_hmax(bits);
    D->step = ud_step(bits);
    D->NP = ud_nplaces(bits);
    D->NC = 2 * D->hmax + 1;
    D->lsg = lsg;
    D->ldg = ldg;
    for (int pl = 0, pw = 1; pl < D->NP; pl++) { D->places[D->NP - 1 - pl] = pw; pw *= 10; }
    for (int c = 0; c < D->NC; c++) {
        int h = c - D->hmax, a = h < 0 ? -h : h;
        lsg[c] = h < 0 ? -1.f : 1.f;
        for (int pl = 0; pl < D->NP; pl++) ldg[(size_t)c * D->NP + pl] = (uint8_t)((a / D->places[pl]) % 10);
    }
    return 0;
}

/* Table build (the harness's tjob, full range): for activation x[0..C),
 * fill TF (C * NC floats, full lane) and/or TP (C * 10 * NP floats, split
 * lane); either may be NULL. */
static inline void tpw_udec_dtc_build(const tpw_udec_dtc *D, const float *x, int C, float *TF, float *TP) {
    const int NC = D->NC, NP = D->NP;
    for (int k = 0; k < C; k++) {
        float xk = x[k];
        if (TF) {
            float *tf = TF + (size_t)k * NC;
            int c = 0;
#ifdef __wasm_simd128__
            v128_t vx = wasm_f32x4_splat(xk);
            v128_t vbase = wasm_f32x4_make((float)(0 - D->hmax), (float)(1 - D->hmax),
                                           (float)(2 - D->hmax), (float)(3 - D->hmax));
            v128_t vstep = wasm_f32x4_splat(4.0f);
            for (; c + 4 <= NC; c += 4) {
                wasm_v128_store(tf + c, wasm_f32x4_mul(vx, vbase));
                vbase = wasm_f32x4_add(vbase, vstep);
            }
#endif
            for (; c < NC; c++) tf[c] = xk * (float)(c - D->hmax);
        }
        if (TP) {
            float *tp = TP + (size_t)k * NP * 10;
            for (int pl = 0; pl < NP; pl++) {
                float base = xk * (float)D->places[pl];
                float *t = tp + (size_t)pl * 10;
                int d = 0;
#ifdef __wasm_simd128__
                v128_t vb = wasm_f32x4_splat(base);
                v128_t vd = wasm_f32x4_make(0.0f, 1.0f, 2.0f, 3.0f);
                v128_t vstep = wasm_f32x4_splat(4.0f);
                for (; d + 4 <= 10; d += 4) {
                    wasm_v128_store(t + d, wasm_f32x4_mul(vb, vd));
                    vd = wasm_f32x4_add(vd, vstep);
                }
#endif
                for (; d < 10; d++) t[d] = base * (float)d;
            }
        }
    }
}

/* Apply (the harness's ajob, full range): Y[v][r] = sum over the row's
 * groups of (sd_g / step) * (lane sum), for rows [0, R) and vectors
 * [0, nb). TFv/TPv point at the per-vector tables built by
 * tpw_udec_dtc_build; only the selected lane's tables are read.
 * cd/sc are the tensor's codes and scales (ud_read_tensor layout). */
static inline void tpw_udec_dtc_run(const tpw_udec_dtc *D, int lane, int R, int C,
                                       const uint8_t *cd, const uint16_t *sc,
                                       const float *const *TFv, const float *const *TPv,
                                       int nb, float *const *Y) {
    const int NP = D->NP, NC = D->NC, GB = ud_gbytes(D->bits);
    const int NG = (C + UP_G - 1) / UP_G;
    for (int r = 0; r < R; r++) {
        float acc[8] = {0, 0, 0, 0, 0, 0, 0, 0};   /* harness NV = 3; 8 covers any nb <= 8 */
        const uint8_t *rowc = cd + (size_t)r * NG * GB;
        for (int g = 0; g < NG; g++) {
            float gm = up_h2f(sc[(size_t)r * NG + g]) / (float)D->step;
            float sb[8] = {0, 0, 0, 0, 0, 0, 0, 0};
            const uint8_t *gp = rowc + (size_t)g * GB;
            int n = g * UP_G + UP_G <= C ? UP_G : C - g * UP_G;
            for (int kk = 0; kk < n; kk++) {
                unsigned c = ud_get(D->bits, gp, kk);
                size_t k = (size_t)g * UP_G + kk;
                if (lane == TPW_UDTC_SPLIT) {
                    const uint8_t *dp = D->ldg + (size_t)c * NP;
                    float sg = D->lsg[c];
                    for (int v = 0; v < nb; v++) {
                        const float *tp = TPv[v];
                        float s = 0;
                        for (int pl = 0; pl < NP; pl++) s += tp[(k * NP + pl) * 10 + dp[pl]];
                        sb[v] += sg * s;
                    }
                } else {
                    for (int v = 0; v < nb; v++) sb[v] += TFv[v][k * NC + c];
                }
            }
            for (int v = 0; v < nb; v++) acc[v] += gm * sb[v];
        }
        for (int v = 0; v < nb; v++) Y[v][r] = acc[v];
    }
}

#endif
