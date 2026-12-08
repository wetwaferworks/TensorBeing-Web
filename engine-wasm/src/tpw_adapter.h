/* tpw_adapter.h - the in-process engine adapter for the wasm port.
 *
 * Native PCHIE drives the NTSE engine as a child process (glimmer_process.c:
 * fork/exec on POSIX, CreateProcess on Windows). A browser tab has no child
 * processes, so the port replaces that one backend with an in-process
 * interpreter behind the same pchie_rec_interp_ops interface:
 *
 *  - load_pack: verify-then-bind. The pack is fully opened and validated with
 *    the family's own reader (ud_open for UDEC flag 32, up_open for uniform
 *    flag 8) BEFORE the current binding is touched, honouring the ops
 *    contract's failure duty: on any failure the interpreter still holds the
 *    pack it had. (The Dec 7, 2026 review's lesson, applied on purpose.)
 *  - swap: resets the (future) context state; today it only records the reset.
 *  - interpret / the forward pass: NOT ported yet. interpret refuses with a
 *    plain-words error rather than inventing a reading. The decode and DTC
 *    layers it will stand on are in this module (see tpw_api.c); the
 *    transformer forward is the next milestone (PORT-INVENTORY.md).
 *
 * The metacognate compose op is a deterministic concatenating placeholder:
 * it joins the two readings so the session machinery (journal, pillars,
 * turns) is fully exercisable end to end. It is labelled as such wherever it
 * answers; the real main-model composer replaces it behind the same ops
 * table. */
#ifndef TPW_ADAPTER_H
#define TPW_ADAPTER_H

#include "pchie_c/metacognate.h"

#ifdef __cplusplus
extern "C" {
#endif

/* A fresh interpreter (self owned by the caller; pass to the system, which
 * takes ownership). side is PCHIE_IV_LEFT / PCHIE_IV_RIGHT, for naming. */
pchie_rec_interpreter tpw_interpreter_new(int side);
/* The placeholder metacognate (compose = join the readings). */
pchie_metacognate tpw_metacognate_new(void);

/* What an interpreter currently holds (for the API layer / seat path). */
typedef struct {
    int bound;          /* 0 = nothing bound */
    int family;         /* 8 = uniform, 32 = UDEC */
    int bits;
    uint64_t gen;
    char pack[1024];
} tpw_binding;
bool tpw_interpreter_binding(const pchie_rec_interpreter *it, tpw_binding *out);

#ifdef __cplusplus
}
#endif
#endif
