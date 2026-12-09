/* emu.h - EMU-STANDARD v1 core interface (see EMU-STANDARD.md).
 *
 * Pure C. A core implementing this header compiles the same source for
 * wasm32 (stock clang, no Emscripten) and for native test harnesses.
 * In the wasm build the tpemu_* functions below are the module exports;
 * in a native build they are ordinary functions the harness links to.
 */
#ifndef TPEMU_H
#define TPEMU_H

#include <stdint.h>
#include <stddef.h>

#define TPEMU_ABI_VERSION 1

/* load_rom / state_load status codes */
#define TPEMU_OK              0
#define TPEMU_ERR_BAD_IMAGE   1  /* not a recognizable/valid image        */
#define TPEMU_ERR_UNSUPPORTED 2  /* valid image, unsupported feature      */
#define TPEMU_ERR_NO_INSTANCE 3
#define TPEMU_ERR_STATE       4  /* save-state magic/version/ROM mismatch */

/* button bits (EMU-STANDARD section 3) */
#define TPEMU_BTN_A      (1u << 0)
#define TPEMU_BTN_B      (1u << 1)
#define TPEMU_BTN_SELECT (1u << 2)
#define TPEMU_BTN_START  (1u << 3)
#define TPEMU_BTN_UP     (1u << 4)
#define TPEMU_BTN_DOWN   (1u << 5)
#define TPEMU_BTN_LEFT   (1u << 6)
#define TPEMU_BTN_RIGHT  (1u << 7)
#define TPEMU_BTN_X      (1u << 8)
#define TPEMU_BTN_Y      (1u << 9)
#define TPEMU_BTN_L      (1u << 10)
#define TPEMU_BTN_R      (1u << 11)

/* host imports (wasm only; native builds get stubs from the harness) */
void    tpemu_host_log(const char *ptr, uint32_t len);
double  tpemu_host_now_ms(void);

/* scratch buffer: the host writes ROM/state bytes here before the call
 * that consumes them, and reads save/state bytes back from here. */
uint8_t *tpemu_scratch_ptr(void);
uint32_t tpemu_scratch_capacity(void);

uint32_t tpemu_abi_version(void);
int32_t  tpemu_create(void);
void     tpemu_destroy(int32_t h);
int32_t  tpemu_load_rom(int32_t h, uint32_t len);
void     tpemu_reset(int32_t h);
uint32_t tpemu_run_frame(int32_t h);              /* -> audio sample frames */
const uint8_t *tpemu_framebuffer(int32_t h, uint32_t *w, uint32_t *ht,
                                 uint32_t *pitch);
const int16_t *tpemu_audio_ptr(int32_t h);        /* interleaved stereo s16 */
void     tpemu_set_input(int32_t h, uint32_t port, uint32_t buttons);

uint32_t tpemu_state_size(int32_t h);
int32_t  tpemu_state_save(int32_t h);             /* state -> scratch */
int32_t  tpemu_state_load(int32_t h, uint32_t len);
uint32_t tpemu_sram_size(int32_t h);
void     tpemu_sram_read(int32_t h);              /* sram -> scratch */
int32_t  tpemu_sram_write(int32_t h, uint32_t len);

#endif /* TPEMU_H */
