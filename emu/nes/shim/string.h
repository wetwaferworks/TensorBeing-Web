/* Minimal freestanding string.h for the wasm build: declares exactly
 * the functions emu_rt.c implements. No libc, no Emscripten. */
#ifndef TPEMU_SHIM_STRING_H
#define TPEMU_SHIM_STRING_H
#include <stddef.h>
void *memcpy(void *dst, const void *src, size_t len);
void *memmove(void *dst, const void *src, size_t len);
void *memset(void *dst, int v, size_t len);
int memcmp(const void *a, const void *b, size_t len);
#endif
