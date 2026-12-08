/* emu_rt.c - the freestanding runtime for the wasm build: the handful
 * of memory functions clang may emit calls to, implemented here so the
 * module needs no libc and no Emscripten. Compiled ONLY into the wasm
 * module; native test builds use the host libc instead.
 */
#include <stddef.h>
#include <stdint.h>

void *memcpy(void *dst, const void *src, size_t len) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    for (size_t i = 0; i < len; i++) d[i] = s[i];
    return dst;
}
void *memmove(void *dst, const void *src, size_t len) {
    uint8_t *d = (uint8_t *)dst;
    const uint8_t *s = (const uint8_t *)src;
    if (d < s) { for (size_t i = 0; i < len; i++) d[i] = s[i]; }
    else { for (size_t i = len; i > 0; i--) d[i - 1] = s[i - 1]; }
    return dst;
}
void *memset(void *dst, int v, size_t len) {
    uint8_t *d = (uint8_t *)dst;
    for (size_t i = 0; i < len; i++) d[i] = (uint8_t)v;
    return dst;
}
int memcmp(const void *a, const void *b, size_t len) {
    const uint8_t *x = (const uint8_t *)a, *y = (const uint8_t *)b;
    for (size_t i = 0; i < len; i++) if (x[i] != y[i]) return x[i] - y[i];
    return 0;
}
