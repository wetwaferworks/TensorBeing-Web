/* tpw_libm.c - in-house libm for the wasm port. Deterministic across hosts:
 * every function is a fixed polynomial/bit algorithm over IEEE doubles, so a
 * pack's decode and a journal's hashes do not depend on which browser runs
 * them (the native NTSE build notes record host libm variance in last bits;
 * here there is exactly one libm). Float versions compute in double and
 * round once. Accuracy targets ~1 ulp on the ranges the engine uses; the
 * smoke test checks these against the host's Math.* and reports the worst
 * deviation. */
#include <stdint.h>
#include <string.h>
#include <math.h>

static double bitd(uint64_t u) { double d; memcpy(&d, &u, 8); return d; }
static uint64_t dbits(double d) { uint64_t u; memcpy(&u, &d, 8); return u; }
static float bitf(uint32_t u) { float f; memcpy(&f, &u, 4); return f; }

double fabs(double x) { return bitd(dbits(x) & 0x7fffffffffffffffull); }
float fabsf(float x) { uint32_t u; memcpy(&u, &x, 4); return bitf(u & 0x7fffffffu); }
double copysign(double x, double y) { return bitd((dbits(x) & 0x7fffffffffffffffull) | (dbits(y) & 0x8000000000000000ull)); }
float copysignf(float x, float y) { uint32_t a, b; memcpy(&a, &x, 4); memcpy(&b, &y, 4); return bitf((a & 0x7fffffffu) | (b & 0x80000000u)); }

double sqrt(double x) { return __builtin_sqrt(x); }
float sqrtf(float x) { return __builtin_sqrtf(x); }

double floor(double x) {
    if (!(fabs(x) < 9007199254740992.0)) return x;         /* 2^53: already integral (or inf/nan) */
    double t = (double)(long long)x;                        /* trunc toward zero */
    if (t > x) t -= 1.0;
    return t;
}
float floorf(float x) { return (float)floor((double)x); }
double ceil(double x) {
    if (!(fabs(x) < 9007199254740992.0)) return x;
    double t = (double)(long long)x;
    if (t < x) t += 1.0;
    return t;
}
float ceilf(float x) { return (float)ceil((double)x); }
double trunc(double x) {
    if (!(fabs(x) < 9007199254740992.0)) return x;
    return (double)(long long)x;
}
float truncf(float x) { return (float)trunc((double)x); }
double rint(double x) {
    if (!(fabs(x) < 4503599627370496.0)) return x;          /* 2^52 */
    double m = 4503599627370496.0;
    double y = (x + (x < 0 ? -m : m)) - (x < 0 ? -m : m);   /* magic-number rounding, nearest-even */
    return y == 0 ? copysign(0.0, x) : y;
}
float rintf(float x) { return (float)rint((double)x); }
double nearbyint(double x) { return rint(x); }
float nearbyintf(float x) { return rintf(x); }
long lrint(double x) { return (long)rint(x); }
long lrintf(float x) { return (long)rintf(x); }
double round(double x) {
    double t = trunc(x);
    double d = fabs(x - t);
    if (d >= 0.5) t += (x < 0 ? -1.0 : 1.0);
    return t;
}
float roundf(float x) { return (float)round((double)x); }

double frexp(double x, int *e) {
    if (x == 0 || !isfinite(x)) { *e = 0; return x; }
    uint64_t u = dbits(x);
    int ex = (int)((u >> 52) & 0x7ff);
    if (ex == 0) { /* subnormal: scale up first */
        double y = x * 18014398509481984.0 /* 2^54 */;
        int e2; double m = frexp(y, &e2);
        *e = e2 - 54;
        return m;
    }
    *e = ex - 1022;
    u = (u & 0x800fffffffffffffull) | (1022ull << 52);
    return bitd(u);
}
float frexpf(float x, int *e) {
    double m = frexp((double)x, e);
    return (float)m;
}
double ldexp(double x, int e) {
    if (x == 0 || !isfinite(x)) return x;
    int fe;
    double m = frexp(x, &fe);                 /* x = m * 2^fe, m in [0.5, 1) */
    uint64_t u = dbits(m);
    uint64_t sign = u & 0x8000000000000000ull;
    uint64_t M = (u & 0x000fffffffffffffull) | 0x0010000000000000ull;  /* 53-bit mantissa: x = M * 2^(fe-53) */
    long E = (long)fe - 53 + e;               /* result = M * 2^E */
    if (E >= -1022) {
        long field = E + 52 + 1023;           /* normalized: (M / 2^52) * 2^(E+52) */
        if (field >= 0x7ff) return copysign(INFINITY, x);
        return bitd(sign | ((uint64_t)field << 52) | (M - 0x0010000000000000ull));
    }
    /* Subnormal or zero result: shift M right with round-to-nearest-even. */
    long s = -1022 - E;                       /* bits = M >> s, value = bits * 2^-1074 */
    if (s >= 64) return copysign(0.0, x);
    uint64_t bits = M >> s;
    uint64_t rem = M & ((s == 64) ? ~0ull : ((1ull << s) - 1));
    uint64_t half = 1ull << (s - 1);
    if (rem > half || (rem == half && (bits & 1))) bits++;
    return bitd(sign | bits);
}
float ldexpf(float x, int e) { return (float)ldexp((double)x, e); }
double scalbn(double x, int e) { return ldexp(x, e); }
float scalbnf(float x, int e) { return ldexpf(x, e); }
double modf(double x, double *ip) {
    double t = trunc(x);
    *ip = t;
    return x == t ? copysign(0.0, x) : x - t;
}
float modff(float x, float *ip) { double i2; double r = modf((double)x, &i2); *ip = (float)i2; return (float)r; }
double fmod(double x, double y) {
    if (y == 0 || !isfinite(x)) return NAN;
    if (fabs(x) < fabs(y)) return x;
    /* Scale y up to x's decade, then subtract down: exact at each step. */
    double yy = y;
    while (fabs(yy) * 2 <= fabs(x) && fabs(yy) < 1e308) yy *= 2;
    double r = x;
    while (fabs(r) >= fabs(y)) {
        while (fabs(yy) > fabs(r)) yy *= 0.5;
        double q = trunc(r / yy);
        if (q == 0) q = 1;
        r -= q * yy;
        if (r == 0) return copysign(0.0, x);
    }
    return r;
}
float fmodf(float x, float y) { return (float)fmod((double)x, (double)y); }
double remainder(double x, double y) {
    double r = fmod(x, y);
    double ay = fabs(y);
    if (fabs(r) > ay * 0.5) r += (r > 0 ? -ay : ay);
    return r;
}

#define LN2 0.693147180559945309417232106458176568
#define INV_LN2 1.44269504088896340735992468100189214

double exp(double x) {
    if (isnan(x)) return x;
    if (x > 709.782712893384) return INFINITY;
    if (x < -745.133219101941) return 0.0;
    double k = rint(x * INV_LN2);
    double r = x - k * 0.69314718036912381649;   /* ln2 hi */
    r = r - k * 1.90821492927058770002e-10;      /* ln2 lo: r = x - k*(hi + lo) = x - k*ln2 */
    /* Taylor on |r| <= ln2/2 ~ 0.3466: 16 terms reach ~1e-17. */
    double s = 1.0, term = 1.0;
    for (int i = 1; i <= 16; i++) { term *= r / i; s += term; }
    return ldexp(s, (int)k);
}
float expf(float x) { return (float)exp((double)x); }
double exp2(double x) { return exp(x * LN2); }
float exp2f(float x) { return (float)exp2((double)x); }

double log(double x) {
    if (isnan(x) || x < 0) return NAN;
    if (x == 0) return -INFINITY;
    if (isinf(x)) return INFINITY;
    int e;
    double m = frexp(x, &e);          /* x = m * 2^e, m in [0.5, 1) */
    if (m < 0.70710678118654752440) { m *= 2.0; e -= 1; }   /* m in [sqrt(1/2), sqrt(2)) */
    double z = (m - 1.0) / (m + 1.0);
    double z2 = z * z;
    double s = 0.0, term = z;
    for (int i = 1; i <= 25; i += 2) { s += term / i; term *= z2; }
    return e * LN2 + 2.0 * s;
}
float logf(float x) { return (float)log((double)x); }
double log2(double x) { return log(x) * INV_LN2; }
float log2f(float x) { return (float)log2((double)x); }
double log10(double x) { return log(x) * 0.434294481903251827651128918916605082; }
float log10f(float x) { return (float)log10((double)x); }

double pow(double x, double y) {
    if (y == 0) return 1.0;
    if (x == 1.0) return 1.0;
    if (isnan(x) || isnan(y)) return NAN;
    if (x == 0) return y > 0 ? 0.0 : INFINITY;
    if (x < 0) {
        double iy = rint(y);
        if (y != iy) return NAN;
        double r = exp(y * log(-x));
        return ((long long)iy & 1) ? -r : r;
    }
    return exp(y * log(x));
}
float powf(float x, float y) { return (float)pow((double)x, (double)y); }

double tanh(double x) {
    if (x > 19.0) return 1.0;
    if (x < -19.0) return -1.0;
    double e = exp(2.0 * x);
    return (e - 1.0) / (e + 1.0);
}
float tanhf(float x) { return (float)tanh((double)x); }

#define PIO2_HI 1.57079632679489655800e+00
#define PIO2_LO 6.12323399573676603587e-17
#define INV_PIO2 0.63661977236758134308

static double sin_poly(double r) {   /* |r| <= pi/4 */
    double r2 = r * r;
    double s = r, term = r;
    for (int i = 1; i <= 7; i++) { term *= -r2 / ((2 * i) * (2 * i + 1)); s += term; }
    return s;
}
static double cos_poly(double r) {
    double r2 = r * r;
    double s = 1.0, term = 1.0;
    for (int i = 1; i <= 7; i++) { term *= -r2 / ((2 * i - 1) * (2 * i)); s += term; }
    return s;
}
static void sincos_red(double x, double *sn, double *cs) {
    double k = rint(x * INV_PIO2);
    double r = x - k * PIO2_HI;
    r = r - k * PIO2_LO;
    long long q = (long long)k;
    int quad = (int)((q % 4 + 4) % 4);
    double s = sin_poly(r), c = cos_poly(r);
    switch (quad) {
        case 0: *sn = s; *cs = c; break;
        case 1: *sn = c; *cs = -s; break;
        case 2: *sn = -s; *cs = -c; break;
        default: *sn = -c; *cs = s; break;
    }
}
double sin(double x) { double s, c; if (!isfinite(x)) return NAN; sincos_red(x, &s, &c); return s; }
double cos(double x) { double s, c; if (!isfinite(x)) return NAN; sincos_red(x, &s, &c); return c; }
float sinf(float x) { return (float)sin((double)x); }
float cosf(float x) { return (float)cos((double)x); }
double tan(double x) { double s, c; if (!isfinite(x)) return NAN; sincos_red(x, &s, &c); return s / c; }
float tanf(float x) { return (float)tan((double)x); }

double atan(double x) {
    if (isnan(x)) return x;
    if (isinf(x)) return copysign(1.57079632679489661923, x);
    int neg = 0, inv = 0;
    if (x < 0) { neg = 1; x = -x; }
    if (x > 1.0) { inv = 1; x = 1.0 / x; }
    /* Two half-angle reductions bring |x| <= ~0.13, then Taylor flies. */
    x = x / (1.0 + sqrt(1.0 + x * x));
    x = x / (1.0 + sqrt(1.0 + x * x));
    double x2 = x * x;
    double s = 0.0, term = x;
    for (int i = 0; i <= 11; i++) { s += ((i & 1) ? -term : term) / (2 * i + 1); term *= x2; }
    double r = 4.0 * s;
    if (inv) r = 1.57079632679489661923 - r;
    return neg ? -r : r;
}
float atanf(float x) { return (float)atan((double)x); }
double atan2(double y, double x) {
    if (isnan(y) || isnan(x)) return NAN;
    if (x == 0) {
        if (y == 0) return copysign(0.0, x) == 0 && signbit(x) ? 3.14159265358979323846 : 0.0;
        return copysign(1.57079632679489661923, y);
    }
    if (y == 0) return signbit(x) ? 3.14159265358979323846 : 0.0;
    double a = atan(fabs(y / x));
    if (x > 0) return copysign(a, y);
    return copysign(3.14159265358979323846 - a, y);
}
float atan2f(float y, float x) { return (float)atan2((double)y, (double)x); }
double asin(double x) {
    if (x > 1 || x < -1) return NAN;
    if (x == 1) return 1.57079632679489661923;
    if (x == -1) return -1.57079632679489661923;
    return atan(x / sqrt(1.0 - x * x));
}
float asinf(float x) { return (float)asin((double)x); }
double acos(double x) {
    if (x > 1 || x < -1) return NAN;
    return 1.57079632679489661923 - asin(x);
}
float acosf(float x) { return (float)acos((double)x); }

double fmax(double a, double b) { if (isnan(a)) return b; if (isnan(b)) return a; return a > b ? a : b; }
float fmaxf(float a, float b) { if (isnan(a)) return b; if (isnan(b)) return a; return a > b ? a : b; }
double fmin(double a, double b) { if (isnan(a)) return b; if (isnan(b)) return a; return a < b ? a : b; }
float fminf(float a, float b) { if (isnan(a)) return b; if (isnan(b)) return a; return a < b ? a : b; }
int ilogb(double x) {
    if (x == 0) return -2147483647 - 1;
    if (!isfinite(x)) return 2147483647;
    int e; frexp(x, &e); return e - 1;
}
double nextafter(double x, double y) {
    if (isnan(x) || isnan(y)) return NAN;
    if (x == y) return y;
    uint64_t u = dbits(x);
    if (x == 0) return bitd((dbits(y) & 0x8000000000000000ull) | 1);
    if ((y > x) == (x > 0)) u += 1; else u -= 1;
    return bitd(u);
}
float nextafterf(float x, float y) { return (float)nextafter((double)x, (double)y); }

/* fmaf: the product of two f32 is exact in f64 (24x24 -> 48 bits), so this
 * is the exact product plus z, rounded at f64 then at f32. The double
 * rounding can differ from a hardware fmaf only when the exact sum sits
 * within half an f64 ulp of an f32 tie; it is the same on every machine
 * because it is this code, which is what the port's determinism needs.
 * (wasm32 has no scalar fma instruction in the base spec.) */
float fmaf(float x, float y, float z) { return (float)((double)x * (double)y + (double)z); }
double fma(double x, double y, double z) { return x * y + z; }   /* compiled -ffp-contract=off: no fusion */
