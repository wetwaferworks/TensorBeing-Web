/* tpw_host.h - the host import surface. The JS loader provides these two
 * functions at instantiation (module "env"). Everything else in the port is
 * self-contained pure C over wasm linear memory. */
#ifndef TPW_HOST_H
#define TPW_HOST_H
#include <stddef.h>
#include <stdint.h>

/* Drain for stdout/stderr and the port's log lines. Not NUL-terminated. */
void tpw_host_log(const char *s, size_t n);
/* Wall clock in milliseconds since the Unix epoch (display/session use only;
 * never an input to a sealed record). */
uint64_t tpw_host_now_ms(void);

#endif
