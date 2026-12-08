/* tpw_libc.c - in-house libc core for the wasm port: memory/string functions,
 * the heap allocator, numeric conversions, ctype, sort/search, misc.
 * Compiled with -fno-builtin so the implementations are not folded back into
 * calls to themselves. Pure C; the only platform primitive is wasm memory
 * growth for the heap. */
#include <stddef.h>
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <stdlib.h>
#include <ctype.h>
#include <errno.h>
#include <math.h>

int errno;

/* ---------------- memory / string ---------------- */
#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif

void *memcpy(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    if (n >= 32 && ((uintptr_t)d & 15) == ((uintptr_t)s & 15)) {
        while ((uintptr_t)d & 15) { *d++ = *s++; n--; }
#ifdef __wasm_simd128__
        while (n >= 16) { wasm_v128_store(d, wasm_v128_load(s)); d += 16; s += 16; n -= 16; }
#else
        while (n >= 8) { *(uint64_t *)d = *(const uint64_t *)s; d += 8; s += 8; n -= 8; }
#endif
    }
    while (n >= 8) { *(uint64_t *)d = *(const uint64_t *)s; d += 8; s += 8; n -= 8; }
    while (n--) *d++ = *s++;
    return dst;
}

void *memmove(void *dst, const void *src, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    if (d == s || n == 0) return dst;
    if (d < s) return memcpy(dst, src, n);
    d += n; s += n;
    while (n >= 8) { d -= 8; s -= 8; *(uint64_t *)d = *(const uint64_t *)s; n -= 8; }
    while (n--) { --d; --s; *d = *s; }
    return dst;
}

void *memset(void *dst, int c, size_t n) {
    uint8_t *d = (uint8_t *)dst;
    uint8_t v = (uint8_t)c;
    while (n && ((uintptr_t)d & 7)) { *d++ = v; n--; }
#ifdef __wasm_simd128__
    if (n >= 16) {
        v128_t vv = wasm_i8x16_splat((int8_t)v);
        while (n >= 16) { wasm_v128_store(d, vv); d += 16; n -= 16; }
    }
#endif
    if (n >= 8) {
        uint64_t w = 0x0101010101010101ull * v;
        while (n >= 8) { *(uint64_t *)d = w; d += 8; n -= 8; }
    }
    while (n--) *d++ = v;
    return dst;
}

int memcmp(const void *a, const void *b, size_t n) {
    const uint8_t *x = (const uint8_t *)a, *y = (const uint8_t *)b;
    while (n >= 8) {
        uint64_t u = *(const uint64_t *)x, v = *(const uint64_t *)y;
        if (u != v) break;
        x += 8; y += 8; n -= 8;
    }
    while (n--) { if (*x != *y) return (int)*x - (int)*y; x++; y++; }
    return 0;
}

void *memchr(const void *s, int c, size_t n) {
    const uint8_t *p = (const uint8_t *)s;
    while (n--) { if (*p == (uint8_t)c) return (void *)p; p++; }
    return NULL;
}
void *memrchr(const void *s, int c, size_t n) {
    const uint8_t *p = (const uint8_t *)s + n;
    while (n--) { --p; if (*p == (uint8_t)c) return (void *)p; }
    return NULL;
}
void *memmem(const void *h, size_t hn, const void *nd, size_t nn) {
    if (nn == 0) return (void *)h;
    if (hn < nn) return NULL;
    const uint8_t *p = (const uint8_t *)h;
    for (size_t i = 0; i + nn <= hn; i++)
        if (p[i] == *(const uint8_t *)nd && !memcmp(p + i, nd, nn)) return (void *)(p + i);
    return NULL;
}

size_t strlen(const char *s) { const char *p = s; while (*p) p++; return (size_t)(p - s); }
size_t strnlen(const char *s, size_t max) { size_t n = 0; while (n < max && s[n]) n++; return n; }
char *strcpy(char *dst, const char *src) { char *d = dst; while ((*d++ = *src++)) {} return dst; }
char *strncpy(char *dst, const char *src, size_t n) {
    size_t i = 0; for (; i < n && src[i]; i++) dst[i] = src[i];
    for (; i < n; i++) dst[i] = 0;
    return dst;
}
char *strcat(char *dst, const char *src) { strcpy(dst + strlen(dst), src); return dst; }
char *strncat(char *dst, const char *src, size_t n) {
    char *d = dst + strlen(dst); size_t i = 0;
    for (; i < n && src[i]; i++) d[i] = src[i];
    d[i] = 0; return dst;
}
int strcmp(const char *a, const char *b) {
    while (*a && *a == *b) { a++; b++; }
    return (int)(uint8_t)*a - (int)(uint8_t)*b;
}
int strncmp(const char *a, const char *b, size_t n) {
    while (n && *a && *a == *b) { a++; b++; n--; }
    if (n == 0) return 0;
    return (int)(uint8_t)*a - (int)(uint8_t)*b;
}
static int lc(int c) { return (c >= 'A' && c <= 'Z') ? c + 32 : c; }
int strcasecmp(const char *a, const char *b) {
    while (*a && lc((uint8_t)*a) == lc((uint8_t)*b)) { a++; b++; }
    return lc((uint8_t)*a) - lc((uint8_t)*b);
}
int strncasecmp(const char *a, const char *b, size_t n) {
    while (n && *a && lc((uint8_t)*a) == lc((uint8_t)*b)) { a++; b++; n--; }
    if (n == 0) return 0;
    return lc((uint8_t)*a) - lc((uint8_t)*b);
}
char *strchr(const char *s, int c) {
    for (;; s++) { if (*s == (char)c) return (char *)s; if (!*s) return NULL; }
}
char *strrchr(const char *s, int c) {
    const char *last = NULL;
    for (;; s++) { if (*s == (char)c) last = s; if (!*s) return (char *)last; }
}
char *strstr(const char *h, const char *nd) {
    if (!*nd) return (char *)h;
    return (char *)memmem(h, strlen(h), nd, strlen(nd));
}
char *strcasestr(const char *h, const char *nd) {
    size_t nn = strlen(nd);
    if (!nn) return (char *)h;
    for (; *h; h++) {
        size_t i = 0;
        while (i < nn && h[i] && lc((uint8_t)h[i]) == lc((uint8_t)nd[i])) i++;
        if (i == nn) return (char *)h;
    }
    return NULL;
}
size_t strspn(const char *s, const char *set) {
    size_t n = 0;
    while (s[n] && strchr(set, s[n])) n++;
    return n;
}
size_t strcspn(const char *s, const char *set) {
    size_t n = 0;
    while (s[n] && !strchr(set, s[n])) n++;
    return n;
}
char *strpbrk(const char *s, const char *set) {
    for (; *s; s++) if (strchr(set, *s)) return (char *)s;
    return NULL;
}
static char *g_tok_save;
char *strtok_r(char *s, const char *delim, char **save) {
    char *st = s ? s : *save;
    if (!st) return NULL;
    st += strspn(st, delim);
    if (!*st) { *save = st; return NULL; }
    char *end = st + strcspn(st, delim);
    if (*end) { *end = 0; *save = end + 1; } else *save = end;
    return st;
}
char *strtok(char *s, const char *delim) { return strtok_r(s, delim, &g_tok_save); }
char *strdup(const char *s) { size_t n = strlen(s) + 1; char *p = (char *)malloc(n); if (p) memcpy(p, s, n); return p; }
char *strndup(const char *s, size_t n) {
    size_t m = strnlen(s, n);
    char *p = (char *)malloc(m + 1);
    if (p) { memcpy(p, s, m); p[m] = 0; }
    return p;
}
size_t strlcpy(char *dst, const char *src, size_t n) {
    size_t sl = strlen(src);
    if (n) { size_t c = sl < n - 1 ? sl : n - 1; memcpy(dst, src, c); dst[c] = 0; }
    return sl;
}
size_t strlcat(char *dst, const char *src, size_t n) {
    size_t dl = strnlen(dst, n), sl = strlen(src);
    if (dl < n) { size_t c = sl < n - dl - 1 ? sl : n - dl - 1; memcpy(dst + dl, src, c); dst[dl + c] = 0; }
    return dl + sl;
}
char *strerror(int err) {
    switch (err) {
        case 0: return "success";
        case ENOENT: return "no such file or directory";
        case ENOMEM: return "out of memory";
        case EINVAL: return "invalid argument";
        case EEXIST: return "file exists";
        case EISDIR: return "is a directory";
        case ENOTDIR: return "not a directory";
        case EFBIG: return "file too large";
        case ENOSPC: return "no space left";
        case ERANGE: return "result out of range";
        case ENAMETOOLONG: return "file name too long";
        case ENOSYS: return "function not implemented";
        default: return "unknown error";
    }
}

/* ---------------- heap allocator ----------------
 * Free-list allocator over wasm linear memory, grown from __heap_base with
 * memory.grow. Address-ordered free list, first fit, split + coalesce.
 * Deterministic: the same allocation sequence always yields the same layout. */
extern char __heap_base;
static uint8_t *g_brk;        /* end of the grown heap region */
static size_t g_pages;        /* pages we have grown to (beyond initial) */

typedef struct blk { size_t size; struct blk *next; } blk; /* size includes header; bit0 = in use */
#define BLK_USED ((size_t)1)
#define BLK_HDR sizeof(blk)
static blk *g_free;

static int heap_grow(size_t need) {
    if (!g_brk) g_brk = (uint8_t *)&__heap_base;
    uintptr_t cur = (uintptr_t)__builtin_wasm_memory_size(0) * 65536u;
    uintptr_t end = (uintptr_t)g_brk + need;
    if (end > cur) {
        size_t pages = (size_t)((end - cur + 65535) / 65536);
        if (__builtin_wasm_memory_grow(0, pages) < 0) return -1;
        g_pages += pages;
    }
    return 0;
}

static void *heap_alloc_raw(size_t n) {
    n = (n + 15) & ~(size_t)15;
    size_t want = n + BLK_HDR;
    blk **pp = &g_free;
    while (*pp) {
        blk *b = *pp;
        size_t bs = b->size & ~BLK_USED;
        if (bs >= want) {
            if (bs >= want + BLK_HDR + 16) {
                blk *rest = (blk *)((uint8_t *)b + want);
                rest->size = bs - want;
                rest->next = b->next;
                *pp = rest;
                b->size = want;
            } else {
                *pp = b->next;
                b->size = bs;
            }
            b->size |= BLK_USED;
            b->next = NULL;
            return (uint8_t *)b + BLK_HDR;
        }
        pp = &b->next;
    }
    /* Grow: take a fresh span at the break and carve from it. */
    size_t span = want > 65536 ? want : 65536;
    if (heap_grow(span) != 0) return NULL;
    blk *b = (blk *)g_brk;
    g_brk += span;
    if (span >= want + BLK_HDR + 16) {
        blk *rest = (blk *)((uint8_t *)b + want);
        rest->size = span - want;
        rest->next = g_free;
        g_free = rest;
        b->size = want;
    } else b->size = span;
    b->size |= BLK_USED;
    b->next = NULL;
    return (uint8_t *)b + BLK_HDR;
}

void free(void *p) {
    if (!p) return;
    blk *b = (blk *)((uint8_t *)p - BLK_HDR);
    b->size &= ~BLK_USED;
    /* Insert address-ordered, coalescing both neighbours. */
    blk **pp = &g_free;
    while (*pp && *pp < b) pp = &(*pp)->next;
    blk *nxt = *pp;
    size_t bs = b->size;
    if (nxt && (uint8_t *)b + bs == (uint8_t *)nxt) { bs += nxt->size; b->next = nxt->next; }
    else b->next = nxt;
    b->size = bs;
    *pp = b;
    /* Coalesce with the previous block if it now abuts us: find it by scan. */
    blk *prev = NULL, *cur = g_free;
    while (cur && cur != b) { prev = cur; cur = cur->next; }
    if (prev && (uint8_t *)prev + prev->size == (uint8_t *)b) {
        prev->size += b->size;
        prev->next = b->next;
    }
}

void *malloc(size_t n) {
    if (n == 0) n = 1;
    void *p = heap_alloc_raw(n);
    if (!p) errno = ENOMEM;
    return p;
}

void *calloc(size_t n, size_t sz) {
    if (sz && n > (size_t)-1 / sz) { errno = ENOMEM; return NULL; }
    size_t total = n * sz;
    void *p = malloc(total);
    if (p) memset(p, 0, total);
    return p;
}

void *realloc(void *p, size_t n) {
    if (!p) return malloc(n);
    if (n == 0) { free(p); return NULL; }
    blk *b = (blk *)((uint8_t *)p - BLK_HDR);
    size_t cur = (b->size & ~BLK_USED) - BLK_HDR;
    if (cur >= ((n + 15) & ~(size_t)15)) return p;
    void *np = malloc(n);
    if (!np) return NULL;
    memcpy(np, p, cur < n ? cur : n);
    free(p);
    return np;
}

void *aligned_alloc(size_t alignment, size_t n) {
    if (alignment <= 16) return malloc(n);
    /* Over-allocate and align up, storing the base just before the result in
     * a way free() cannot see: use a dedicated marker block layout. Simple
     * approach: allocate n + alignment and return the aligned address with
     * the original pointer stored in the 16 bytes before it; free() is NOT
     * safe on these - callers in the port use malloc for anything freed.
     * (No vendored code path frees aligned_alloc results.) */
    void *raw = malloc(n + alignment + 16);
    if (!raw) return NULL;
    uintptr_t a = ((uintptr_t)raw + 16 + alignment - 1) & ~(uintptr_t)(alignment - 1);
    *(void **)(a - 16) = raw;
    return (void *)a;
}
int posix_memalign(void **out, size_t alignment, size_t n) {
    void *p = aligned_alloc(alignment, n);
    if (!p) return ENOMEM;
    *out = p;
    return 0;
}

/* ---------------- abort / exit ---------------- */
void tpw_host_log(const char *s, size_t n); /* host import, declared in tpw_host.h */
__attribute__((noreturn)) static void trap_msg(const char *m) {
    tpw_host_log(m, strlen(m));
    __builtin_trap();
    __builtin_unreachable();
}
void abort(void) { trap_msg("abort()\n"); }
void exit(int code) {
    (void)code;
    trap_msg("exit() called in wasm module\n");
}
static void (*g_atexit[16])(void);
static int g_atexit_n;
int atexit(void (*fn)(void)) {
    if (g_atexit_n >= 16) return -1;
    g_atexit[g_atexit_n++] = fn;
    return 0;
}

/* ---------------- conversions ---------------- */
int atoi(const char *s) { return (int)strtol(s, NULL, 10); }
long atol(const char *s) { return strtol(s, NULL, 10); }
long long atoll(const char *s) { return strtoll(s, NULL, 10); }
double atof(const char *s) { return strtod(s, NULL); }

static const char *skip_ws_sign(const char *s, int *neg) {
    while (*s == ' ' || (*s >= '\t' && *s <= '\r')) s++;
    *neg = 0;
    if (*s == '-') { *neg = 1; s++; } else if (*s == '+') s++;
    return s;
}
static int digval(int c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'z') return c - 'a' + 10;
    if (c >= 'A' && c <= 'Z') return c - 'A' + 10;
    return -1;
}
static unsigned long long strtoull_impl(const char *s, char **end, int base, int neg, int *any) {
    const char *p = skip_ws_sign(s, &neg);
    if ((base == 0 || base == 16) && p[0] == '0' && (p[1] == 'x' || p[1] == 'X')) { p += 2; base = 16; }
    if (base == 0) base = (p[0] == '0') ? 8 : 10;
    unsigned long long v = 0;
    int overflow = 0;
    *any = 0;
    for (;;) {
        int d = digval((uint8_t)*p);
        if (d < 0 || d >= base) break;
        *any = 1;
        if (v > (~0ull - (unsigned)d) / (unsigned)base) overflow = 1;
        else v = v * (unsigned)base + (unsigned)d;
        p++;
    }
    if (overflow) { errno = ERANGE; v = ~0ull; }
    if (end) *end = (char *)(*any ? p : s);
    if (neg) v = (unsigned long long)(-(long long)v);
    return v;
}
long strtol(const char *s, char **end, int base) {
    int neg, any;
    unsigned long long v = strtoull_impl(s, end, base, 0, &any);
    (void)neg;
    const char *q = s;
    while (*q == ' ' || (*q >= '\t' && *q <= '\r')) q++;
    int isneg = (*q == '-');
    if (!any) return 0;
    if (isneg) {
        if (v >= 0x80000000ull) return (-2147483647L - 1);
        return -(long)v;
    }
    if (v > 0x7fffffffull) return 0x7fffffffL;
    return (long)v;
}
long long strtoll(const char *s, char **end, int base) {
    int any;
    const char *q = s;
    while (*q == ' ' || (*q >= '\t' && *q <= '\r')) q++;
    int isneg = (*q == '-');
    unsigned long long v = strtoull_impl(s, end, base, 0, &any);
    if (!any) return 0;
    if (isneg) {
        if (v >= 0x8000000000000000ull) return (-9223372036854775807LL - 1);
        return -(long long)v;
    }
    if (v > 0x7fffffffffffffffull) return 0x7fffffffffffffffLL;
    return (long long)v;
}
unsigned long strtoul(const char *s, char **end, int base) {
    int any; unsigned long long v = strtoull_impl(s, end, base, 0, &any);
    return (unsigned long)(uint32_t)v;
}
unsigned long long strtoull(const char *s, char **end, int base) {
    int any; return strtoull_impl(s, end, base, 0, &any);
}

/* Decimal float parse: mantissa in u64 + decimal exponent, scaled by exact
 * powers of ten (binary exponentiation on the f64 side). Correct to within
 * ~1 ulp for the magnitudes config/tokenizer text carries; documented as
 * parse-grade in PORT-INVENTORY.md. */
static double pow10i(int e) {
    double r = 1.0, b = 10.0;
    int a = e < 0 ? -e : e;
    while (a) { if (a & 1) r *= b; b *= b; a >>= 1; }
    return e < 0 ? 1.0 / r : r;
}
double strtod(const char *s, char **end) {
    const char *p = s;
    while (*p == ' ' || (*p >= '\t' && *p <= '\r')) p++;
    int neg = 0;
    if (*p == '-') { neg = 1; p++; } else if (*p == '+') p++;
    if (!strncmp(p, "inf", 3) || !strncmp(p, "INF", 3)) {
        if (end) *end = (char *)p + 3;
        return neg ? -INFINITY : INFINITY;
    }
    if (!strncmp(p, "nan", 3) || !strncmp(p, "NAN", 3)) {
        if (end) *end = (char *)p + 3;
        return NAN;
    }
    unsigned long long mant = 0;
    int ndig = 0, exp10 = 0, any = 0;
    while (*p >= '0' && *p <= '9') {
        any = 1;
        if (ndig < 19) { mant = mant * 10 + (unsigned)(*p - '0'); ndig++; }
        else exp10++;
        p++;
    }
    if (*p == '.') {
        p++;
        while (*p >= '0' && *p <= '9') {
            any = 1;
            if (ndig < 19) { mant = mant * 10 + (unsigned)(*p - '0'); ndig++; exp10--; }
            p++;
        }
    }
    if (!any) { if (end) *end = (char *)s; return 0.0; }
    if (*p == 'e' || *p == 'E') {
        const char *save = p;
        p++;
        int eneg = 0;
        if (*p == '-') { eneg = 1; p++; } else if (*p == '+') p++;
        if (*p >= '0' && *p <= '9') {
            int e = 0;
            while (*p >= '0' && *p <= '9') { e = e * 10 + (*p - '0'); p++; }
            exp10 += eneg ? -e : e;
        } else p = save;
    }
    if (end) *end = (char *)p;
    double v = (double)mant * pow10i(exp10);
    return neg ? -v : v;
}
float strtof(const char *s, char **end) { return (float)strtod(s, end); }

/* ---------------- abs / div ---------------- */
int abs(int x) { return x < 0 ? -x : x; }
long labs(long x) { return x < 0 ? -x : x; }
long long llabs(long long x) { return x < 0 ? -x : x; }
div_t div(int n, int d) { div_t r = { n / d, n % d }; return r; }
ldiv_t ldiv(long n, long d) { ldiv_t r = { n / d, n % d }; return r; }
lldiv_t lldiv(long long n, long long d) { lldiv_t r = { n / d, n % d }; return r; }

/* ---------------- ctype ---------------- */
static int cls(int c) {
    /* bit flags: 1 upper, 2 lower, 4 digit, 8 space, 16 punct, 32 cntrl, 64 xdigit-extra */
    if (c >= 'A' && c <= 'Z') return 1 | ((c <= 'F') ? 64 : 0);
    if (c >= 'a' && c <= 'z') return 2 | ((c <= 'f') ? 64 : 0);
    if (c >= '0' && c <= '9') return 4 | 64;
    if (c == ' ' || c == '\t' || c == '\n' || c == '\v' || c == '\f' || c == '\r') return 8 | (c != ' ' ? 32 : 0);
    if (c >= 0 && c < 32) return 32;
    if (c == 127) return 32;
    if (c > 32 && c < 127) return 16;
    return 0;
}
int isupper(int c) { return (cls(c) & 1) != 0; }
int islower(int c) { return (cls(c) & 2) != 0; }
int isdigit(int c) { return (cls(c) & 4) != 0; }
int isspace(int c) { return (cls(c) & 8) != 0; }
int isalpha(int c) { return (cls(c) & 3) != 0; }
int isalnum(int c) { return (cls(c) & 7) != 0; }
int isxdigit(int c) { return (cls(c) & (4 | 64)) != 0; }
int ispunct(int c) { return (cls(c) & 16) != 0; }
int iscntrl(int c) { return (cls(c) & 32) != 0; }
int isblank(int c) { return c == ' ' || c == '\t'; }
int isgraph(int c) { return c > 32 && c < 127; }
int isprint(int c) { return c >= 32 && c < 127; }
int tolower(int c) { return isupper(c) ? c + 32 : c; }
int toupper(int c) { return islower(c) ? c - 32 : c; }

/* ---------------- misc ---------------- */
char *getenv(const char *name) { (void)name; return NULL; }
int system(const char *cmd) { (void)cmd; errno = ENOSYS; return -1; }
static uint64_t g_rng = 0x9e3779b97f4a7c15ull;
void srand(unsigned seed) { g_rng = seed ? seed : 1; }
int rand(void) {
    uint64_t z = (g_rng += 0x9e3779b97f4a7c15ull);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
    z ^= z >> 31;
    return (int)(z >> 33) & RAND_MAX;
}
void qsort(void *base, size_t n, size_t sz, int (*cmp)(const void *, const void *)) {
    /* insertion sort: small, deterministic, no stack growth worries; the
     * ported code sorts small tables (tensor name lookups are linear anyway). */
    uint8_t *b = (uint8_t *)base;
    uint8_t tmp[256];
    if (sz > sizeof tmp) return; /* vendored sorts never exceed this */
    for (size_t i = 1; i < n; i++) {
        memcpy(tmp, b + i * sz, sz);
        size_t j = i;
        while (j > 0 && cmp(b + (j - 1) * sz, tmp) > 0) {
            memcpy(b + j * sz, b + (j - 1) * sz, sz);
            j--;
        }
        memcpy(b + j * sz, tmp, sz);
    }
}
void *bsearch(const void *key, const void *base, size_t n, size_t sz, int (*cmp)(const void *, const void *)) {
    const uint8_t *b = (const uint8_t *)base;
    while (n) {
        size_t mid = n / 2;
        int c = cmp(key, b + mid * sz);
        if (c == 0) return (void *)(b + mid * sz);
        if (c < 0) n = mid;
        else { b += (mid + 1) * sz; n -= mid + 1; }
    }
    return NULL;
}
