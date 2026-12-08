/* tpw math.h - in-house libm subset for the wasm port.
 * Only the functions the ported code references are implemented (tpw_libc.c).
 * They are written to be deterministic across browsers: the same input bits give
 * the same output bits on every engine, which the NTSE hash discipline prefers
 * over host-libm variance (the native build notes record Linux vs Windows libm
 * tanh/exp differing in the last bits). */
#ifndef TPW_MATH_H
#define TPW_MATH_H

#ifdef __cplusplus
extern "C" {
#endif

#define HUGE_VAL (__builtin_huge_val())
#define HUGE_VALF (__builtin_huge_valf())
#define INFINITY (__builtin_inff())
#define NAN (__builtin_nanf(""))
#define M_E 2.7182818284590452354
#define M_LN2 0.69314718055994530942
#define M_PI 3.14159265358979323846
#define M_PI_2 1.57079632679489661923
#define M_SQRT2 1.41421356237309504880

#define isnan(x) (__builtin_isnan(x))
#define isinf(x) (__builtin_isinf_sign(x))
#define isfinite(x) (__builtin_isfinite(x))
#define isnormal(x) (__builtin_isnormal(x))
#define signbit(x) (__builtin_signbit(x))
#define fpclassify(x) (__builtin_fpclassify(0, 1, 2, 3, 4, x))
#define FP_NAN 0
#define FP_INFINITE 1
#define FP_ZERO 2
#define FP_SUBNORMAL 3
#define FP_NORMAL 4

double fabs(double x);
float fabsf(float x);
double floor(double x);
float floorf(float x);
double ceil(double x);
float ceilf(float x);
double trunc(double x);
float truncf(float x);
double rint(double x);
float rintf(float x);
double nearbyint(double x);
float nearbyintf(float x);
long lrint(double x);
long lrintf(float x);
double round(double x);
float roundf(float x);
double fmod(double x, double y);
float fmodf(float x, float y);
double remainder(double x, double y);
double ldexp(double x, int e);
float ldexpf(float x, int e);
double frexp(double x, int *e);
float frexpf(float x, int *e);
double modf(double x, double *ip);
float modff(float x, float *ip);
double scalbn(double x, int e);
float scalbnf(float x, int e);
double sqrt(double x);
float sqrtf(float x);
double exp(double x);
float expf(float x);
double exp2(double x);
float exp2f(float x);
double log(double x);
float logf(float x);
double log2(double x);
float log2f(float x);
double log10(double x);
float log10f(float x);
double pow(double x, double y);
float powf(float x, float y);
double sin(double x);
float sinf(float x);
double cos(double x);
float cosf(float x);
double tan(double x);
float tanf(float x);
double tanh(double x);
float tanhf(float x);
double atan(double x);
float atanf(float x);
double atan2(double y, double x);
float atan2f(float y, float x);
double asin(double x);
float asinf(float x);
double acos(double x);
float acosf(float x);
double fmax(double a, double b);
float fmaxf(float a, float b);
double fmin(double a, double b);
float fminf(float a, float b);
double copysign(double x, double y);
float copysignf(float x, float y);
int ilogb(double x);
float nextafterf(float x, float y);
double nextafter(double x, double y);
double fma(double x, double y, double z);
float fmaf(float x, float y, float z);

#ifdef __cplusplus
}
#endif
#endif
