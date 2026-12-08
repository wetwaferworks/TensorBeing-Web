/* tpw_rt.c - the compiler-rt builtins the wasm32 codegen can call that the
 * LLVM tarball does not ship for this target: the 64-bit division family.
 * (i64 multiply/shift/convert are native wasm instructions; memcpy and
 * friends live in tpw_libc.c.) Binary long division: shifts and compares
 * only, so the C here cannot recurse into itself. */
#include <stdint.h>

uint64_t __udivmoddi4(uint64_t n, uint64_t d, uint64_t *rem) {
    if (d == 0) { if (rem) *rem = n; return 0; }  /* wasm would trap natively; callers never divide by zero */
    if (n < d) { if (rem) *rem = n; return 0; }
    uint64_t q = 0, r = 0;
    for (int i = 63; i >= 0; i--) {
        r = (r << 1) | ((n >> i) & 1ull);
        if (r >= d) { r -= d; q |= 1ull << i; }
    }
    if (rem) *rem = r;
    return q;
}
uint64_t __udivdi3(uint64_t n, uint64_t d) { return __udivmoddi4(n, d, (uint64_t *)0); }
uint64_t __umoddi3(uint64_t n, uint64_t d) { uint64_t r; (void)__udivmoddi4(n, d, &r); return r; }
int64_t __divdi3(int64_t n, int64_t d) {
    int neg = 0;
    uint64_t un = n < 0 ? (neg ^= 1, (uint64_t)(-(n + 1)) + 1) : (uint64_t)n;
    uint64_t ud = d < 0 ? (neg ^= 1, (uint64_t)(-(d + 1)) + 1) : (uint64_t)d;
    uint64_t q = __udivmoddi4(un, ud, (uint64_t *)0);
    return neg ? -(int64_t)q : (int64_t)q;
}
int64_t __moddi3(int64_t n, int64_t d) {
    uint64_t un = n < 0 ? (uint64_t)(-(n + 1)) + 1 : (uint64_t)n;
    uint64_t ud = d < 0 ? (uint64_t)(-(d + 1)) + 1 : (uint64_t)d;
    uint64_t r;
    (void)__udivmoddi4(un, ud, &r);
    return n < 0 ? -(int64_t)r : (int64_t)r;
}
