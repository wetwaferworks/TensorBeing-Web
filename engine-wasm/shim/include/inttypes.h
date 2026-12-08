/* tpw inttypes.h - the printf format macros the ported code may use.
 * wasm32: long is 32-bit, long long is 64-bit, size_t is 32-bit. */
#ifndef TPW_INTTYPES_H
#define TPW_INTTYPES_H
#include <stdint.h>
#define PRId64 "lld"
#define PRIu64 "llu"
#define PRIx64 "llx"
#define PRIX64 "llX"
#define PRIo64 "llo"
#define PRId32 "d"
#define PRIu32 "u"
#define PRIx32 "x"
#define PRIX32 "X"
#define PRId16 "d"
#define PRIu16 "u"
#define PRIx16 "x"
#define PRId8 "d"
#define PRIu8 "u"
#define PRIx8 "x"
#define PRIdMAX "lld"
#define PRIuMAX "llu"
#define PRIxMAX "llx"
#define SCNd64 "lld"
#define SCNu64 "llu"
#define SCNx64 "llx"
typedef struct { intmax_t quot, rem; } imaxdiv_t;
intmax_t imaxabs(intmax_t x);
imaxdiv_t imaxdiv(intmax_t n, intmax_t d);
#endif
