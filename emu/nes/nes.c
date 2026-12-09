/* nes.c - the console: CPU bus, OAM DMA, controllers, the frame loop,
 * and the EMU-STANDARD v1 API surface (emu.h).
 *
 * Memory map (CPU): $0000-$1FFF RAM (mirrored), $2000-$3FFF PPU
 * registers (mirrored every 8), $4000-$4017 APU, $4016/$4017 pads,
 * $4014 OAM DMA, $4020-$5FFF unmapped here, $6000-$7FFF PRG RAM,
 * $8000-$FFFF cartridge PRG (mapper windows live in cart.c).
 */
#include "nes.h"
#include "../emu.h"

/* ------------------------------------------------------------------ */
/* bus                                                                 */
/* ------------------------------------------------------------------ */

uint8_t nes_read(Nes *n, uint16_t addr) {
    if (addr < 0x2000) return n->ram[addr & 0x07FF];
    if (addr < 0x4000) return ppu_reg_read(n, (uint16_t)(0x2000 + (addr & 7)));
    if (addr == 0x4016 || addr == 0x4017) {
        int port = addr - 0x4016;
        uint8_t r = n->pad_shift[port] & 1;
        if (!n->pad_strobe) n->pad_shift[port] = (uint8_t)((n->pad_shift[port] >> 1) | 0x80);
        if (addr == 0x4017) return r; /* APU frame IRQ bit not surfaced here */
        return r;
    }
    if (addr == 0x4015) return apu_status_read(n);
    if (addr >= 0x6000 && addr < 0x8000) return n->cart.prg_ram[addr - 0x6000];
    if (addr >= 0x8000) return cart_prg_read(n, addr);
    return 0;
}

void nes_write(Nes *n, uint16_t addr, uint8_t val) {
    if (addr < 0x2000) { n->ram[addr & 0x07FF] = val; return; }
    if (addr < 0x4000) { ppu_reg_write(n, (uint16_t)(0x2000 + (addr & 7)), val); return; }
    if (addr == 0x4014) { /* OAM DMA */
        n->dma_page = val;
        n->dma_stall = 513 + (int)(n->cpu.cycles & 1);
        return;
    }
    if (addr == 0x4016) {
        int new_strobe = val & 1;
        if (new_strobe) {
            for (int p = 0; p < 2; p++) {
                /* EMU-STANDARD bit order -> NES serial order A,B,Sel,Start,Up,Down,Left,Right */
                uint8_t b = n->pad_state[p];
                n->pad_shift[p] = b; /* bit0 of pad_state is A: matches serial order */
            }
        }
        n->pad_strobe = new_strobe;
        return;
    }
    if (addr >= 0x4000 && addr <= 0x4017) { apu_write(n, addr, val); return; }
    if (addr >= 0x6000 && addr < 0x8000) { n->cart.prg_ram[addr - 0x6000] = val; return; }
    if (addr >= 0x8000) { cart_prg_write(n, addr, val); return; }
}

/* ------------------------------------------------------------------ */
/* timing                                                              */
/* ------------------------------------------------------------------ */

void nes_tick(Nes *n, int cpu_cycles) {
    for (int i = 0; i < cpu_cycles; i++) {
        ppu_tick(n); ppu_tick(n); ppu_tick(n);
        apu_tick(n);
    }
}

void nes_reset(Nes *n) {
    uint8_t saved_prg_ram[8192];
    int had_battery = n->cart.has_battery;
    if (had_battery) memcpy(saved_prg_ram, n->cart.prg_ram, 8192);
    memset(&n->cpu, 0, sizeof(n->cpu));
    memset(&n->ppu, 0, sizeof(n->ppu));
    memset(&n->apu, 0, sizeof(n->apu));
    memset(n->ram, 0, sizeof(n->ram));
    /* the cartridge's ROM/CHR contents survive a reset; its volatile
     * state (mapper registers, PRG RAM without battery) does not */
    n->cart.mirror_mode = n->cart.mirror_hdr;
    if (had_battery) memcpy(n->cart.prg_ram, saved_prg_ram, 8192);
    else memset(n->cart.prg_ram, 0, 8192);
    /* MMC1 returns to power-on state */
    n->cart.mmc1_shift = 0; n->cart.mmc1_count = 0; n->cart.mmc1_control = 0x0C;
    n->apu.noise_lfsr = 1;
    n->apu.dmc_output = 0;
    n->cpu.p = 0x24;
    n->cpu.sp = 0xFD;
    n->cpu.pc = (uint16_t)(nes_read(n, 0xFFFC) | ((uint16_t)nes_read(n, 0xFFFD) << 8));
    n->cpu.cycles = 7;
    n->pad_strobe = 0;
    n->dma_stall = 0;
}

/* run until the PPU completes a frame; returns audio frames produced */
static uint32_t nes_run_frame(Nes *n) {
    n->apu.audio_count = 0;
    n->ppu.frame_done = 0;
    while (!n->ppu.frame_done) {
        if (n->dma_stall > 0) {
            /* burn the DMA: copy runs on the bus while the CPU waits */
            uint8_t page = n->dma_page;
            for (int i = 0; i < 256; i++)
                n->ppu.oam[i] = nes_read(n, (uint16_t)((page << 8) | i));
            int stall = n->dma_stall;
            n->dma_stall = 0;
            n->cpu.cycles += (uint64_t)stall;
            nes_tick(n, stall);
            continue;
        }
        cpu_step(n);
    }
    return n->apu.audio_count;
}

/* ------------------------------------------------------------------ */
/* EMU-STANDARD v1 API                                                 */
/* ------------------------------------------------------------------ */

#define TPEMU_MAX_INSTANCES 2
#define TPEMU_SCRATCH_CAP (8u * 1024u * 1024u)

static Nes      g_inst[TPEMU_MAX_INSTANCES];
static int      g_inst_used[TPEMU_MAX_INSTANCES];
static uint8_t  g_scratch[TPEMU_SCRATCH_CAP];

uint8_t *tpemu_scratch_ptr(void) { return g_scratch; }
uint32_t tpemu_scratch_capacity(void) { return TPEMU_SCRATCH_CAP; }
uint32_t tpemu_abi_version(void) { return TPEMU_ABI_VERSION; }

static Nes *inst(int32_t h) {
    if (h < 0 || h >= TPEMU_MAX_INSTANCES || !g_inst_used[h]) return NULL;
    return &g_inst[h];
}

int32_t tpemu_create(void) {
    for (int i = 0; i < TPEMU_MAX_INSTANCES; i++) {
        if (!g_inst_used[i]) {
            memset(&g_inst[i], 0, sizeof(Nes));
            g_inst_used[i] = 1;
            return i;
        }
    }
    return -1;
}

void tpemu_destroy(int32_t h) {
    if (h >= 0 && h < TPEMU_MAX_INSTANCES) g_inst_used[h] = 0;
}

int32_t tpemu_load_rom(int32_t h, uint32_t len) {
    Nes *n = inst(h);
    if (!n) return TPEMU_ERR_NO_INSTANCE;
    if (len > TPEMU_SCRATCH_CAP) return TPEMU_ERR_BAD_IMAGE;
    int rc = cart_load(n, g_scratch, len);
    if (rc == 1) return TPEMU_ERR_BAD_IMAGE;
    if (rc == 2) return TPEMU_ERR_UNSUPPORTED;
    n->rom_loaded = 1;
    nes_reset(n);
    return TPEMU_OK;
}

void tpemu_reset(int32_t h) {
    Nes *n = inst(h);
    if (n && n->rom_loaded) nes_reset(n);
}

uint32_t tpemu_run_frame(int32_t h) {
    Nes *n = inst(h);
    if (!n || !n->rom_loaded) return 0;
    return nes_run_frame(n);
}

const uint8_t *tpemu_framebuffer(int32_t h, uint32_t *w, uint32_t *ht,
                                 uint32_t *pitch) {
    Nes *n = inst(h);
    if (!n) return NULL;
    if (w) *w = NES_FB_W;
    if (ht) *ht = NES_FB_H;
    if (pitch) *pitch = NES_FB_W * 4;
    return n->fb;
}

const int16_t *tpemu_audio_ptr(int32_t h) {
    Nes *n = inst(h);
    if (!n) return NULL;
    return n->apu.audio_buf;
}

void tpemu_set_input(int32_t h, uint32_t port, uint32_t buttons) {
    Nes *n = inst(h);
    if (!n || port >= 2) return;
    n->pad_state[port] = (uint8_t)(buttons & 0xFF);
}

/* ---- save states ----
 * Layout: magic "TPN1", u16 version=1, u64 rom_hash, then RAM, CPU,
 * PPU (regs, NT RAM, palette, OAM), APU register mirrors, MMC1 state,
 * PRG RAM, and CHR RAM when present. Opaque to the host per the
 * standard; the hash enforces the per-ROM rule. */
#define STATE_MAGIC 0x314E5054u /* "TPN1" little-endian */
#define STATE_VERSION 1

static uint32_t state_body_size(const Nes *n) {
    uint32_t sz = 4 + 2 + 2 + 8; /* magic, version, reserved, rom hash */
    sz += 2048;                 /* RAM */
    sz += 16;                   /* CPU */
    sz += 2048 + 32 + 256 + 32; /* PPU: NT, palette, OAM, regs slack */
    sz += 128;                  /* APU mirrors slack */
    sz += 16;                   /* mapper */
    sz += 8192;                 /* PRG RAM */
    if (n->cart.chr_is_ram) sz += n->cart.chr_size;
    return sz;
}

uint32_t tpemu_state_size(int32_t h) {
    Nes *n = inst(h);
    if (!n || !n->rom_loaded) return 0;
    return state_body_size(n);
}

static void put_u16(uint8_t **p, uint16_t v) { (*p)[0] = v & 0xFF; (*p)[1] = v >> 8; *p += 2; }
static void put_u32(uint8_t **p, uint32_t v) { for (int i = 0; i < 4; i++) (*p)[i] = (v >> (8 * i)) & 0xFF; *p += 4; }
static void put_u64(uint8_t **p, uint64_t v) { for (int i = 0; i < 8; i++) (*p)[i] = (uint8_t)(v >> (8 * i)); *p += 8; }
static uint16_t get_u16(const uint8_t **p) { uint16_t v = (*p)[0] | ((uint16_t)(*p)[1] << 8); *p += 2; return v; }
static uint32_t get_u32(const uint8_t **p) { uint32_t v = 0; for (int i = 0; i < 4; i++) v |= (uint32_t)(*p)[i] << (8 * i); *p += 4; return v; }
static uint64_t get_u64(const uint8_t **p) { uint64_t v = 0; for (int i = 0; i < 8; i++) v |= (uint64_t)(*p)[i] << (8 * i); *p += 8; return v; }

int32_t tpemu_state_save(int32_t h) {
    Nes *n = inst(h);
    if (!n || !n->rom_loaded) return TPEMU_ERR_NO_INSTANCE;
    uint8_t *p = g_scratch;
    put_u32(&p, STATE_MAGIC);
    put_u16(&p, STATE_VERSION);
    put_u16(&p, 0);
    put_u64(&p, n->cart.rom_hash);
    memcpy(p, n->ram, 2048); p += 2048;
    *p++ = n->cpu.a; *p++ = n->cpu.x; *p++ = n->cpu.y; *p++ = n->cpu.sp; *p++ = n->cpu.p;
    put_u16(&p, n->cpu.pc);
    put_u32(&p, (uint32_t)n->cpu.cycles);
    *p++ = (uint8_t)n->cpu.halted; p += 4; /* pad to the 16-byte CPU block */
    *p++ = n->ppu.ctrl; *p++ = n->ppu.mask; *p++ = n->ppu.status; *p++ = n->ppu.oam_addr;
    put_u16(&p, n->ppu.v); put_u16(&p, n->ppu.t);
    *p++ = n->ppu.x; *p++ = (uint8_t)n->ppu.w; *p++ = n->ppu.read_buf; *p++ = 0;
    put_u16(&p, (uint16_t)n->ppu.scanline); put_u16(&p, (uint16_t)n->ppu.dot);
    p += 32 - 16; /* rest of the PPU regs block */
    memcpy(p, n->ppu.nt_ram, 2048); p += 2048;
    memcpy(p, n->ppu.palette, 32); p += 32;
    memcpy(p, n->ppu.oam, 256); p += 256;
    /* APU mirrors: lengths/enables/lfsr suffice to resume audibly */
    *p++ = n->apu.pulse_len[0]; *p++ = n->apu.pulse_len[1];
    *p++ = n->apu.tri_len; *p++ = n->apu.noise_len;
    put_u16(&p, n->apu.noise_lfsr);
    *p++ = n->apu.dmc_output; *p++ = 0; p += 128 - 8;
    /* mapper */
    *p++ = n->cart.mmc1_control; *p++ = n->cart.mmc1_chr0;
    *p++ = n->cart.mmc1_chr1; *p++ = n->cart.mmc1_prg;
    *p++ = n->cart.mmc1_shift; *p++ = n->cart.mmc1_count;
    *p++ = (uint8_t)n->cart.mirror_mode; p += 16 - 7;
    memcpy(p, n->cart.prg_ram, 8192); p += 8192;
    if (n->cart.chr_is_ram) { memcpy(p, n->cart.chr, n->cart.chr_size); p += n->cart.chr_size; }
    return TPEMU_OK;
}

int32_t tpemu_state_load(int32_t h, uint32_t len) {
    Nes *n = inst(h);
    if (!n || !n->rom_loaded) return TPEMU_ERR_NO_INSTANCE;
    if (len < state_body_size(n)) return TPEMU_ERR_STATE;
    const uint8_t *p = g_scratch;
    if (get_u32(&p) != STATE_MAGIC) return TPEMU_ERR_STATE;
    if (get_u16(&p) != STATE_VERSION) return TPEMU_ERR_STATE;
    p += 2;
    if (get_u64(&p) != n->cart.rom_hash) return TPEMU_ERR_STATE;
    memcpy(n->ram, p, 2048); p += 2048;
    n->cpu.a = *p++; n->cpu.x = *p++; n->cpu.y = *p++; n->cpu.sp = *p++; n->cpu.p = *p++;
    n->cpu.pc = get_u16(&p);
    n->cpu.cycles = get_u32(&p);
    n->cpu.halted = *p++; p += 4;
    n->cpu.nmi_pending = 0; n->cpu.irq_pending = 0;
    n->ppu.ctrl = *p++; n->ppu.mask = *p++; n->ppu.status = *p++; n->ppu.oam_addr = *p++;
    n->ppu.v = get_u16(&p); n->ppu.t = get_u16(&p);
    n->ppu.x = *p++; n->ppu.w = *p++; n->ppu.read_buf = *p++; p++;
    n->ppu.scanline = get_u16(&p); n->ppu.dot = get_u16(&p);
    p += 32 - 16;
    memcpy(n->ppu.nt_ram, p, 2048); p += 2048;
    memcpy(n->ppu.palette, p, 32); p += 32;
    memcpy(n->ppu.oam, p, 256); p += 256;
    n->apu.pulse_len[0] = *p++; n->apu.pulse_len[1] = *p++;
    n->apu.tri_len = *p++; n->apu.noise_len = *p++;
    n->apu.noise_lfsr = get_u16(&p);
    n->apu.dmc_output = *p++; p++; p += 128 - 8;
    n->cart.mmc1_control = *p++; n->cart.mmc1_chr0 = *p++;
    n->cart.mmc1_chr1 = *p++; n->cart.mmc1_prg = *p++;
    n->cart.mmc1_shift = *p++; n->cart.mmc1_count = *p++;
    n->cart.mirror_mode = *p++; p += 16 - 7;
    memcpy(n->cart.prg_ram, p, 8192); p += 8192;
    if (n->cart.chr_is_ram) { memcpy(n->cart.chr, p, n->cart.chr_size); p += n->cart.chr_size; }
    (void)p;
    return TPEMU_OK;
}

uint32_t tpemu_sram_size(int32_t h) {
    Nes *n = inst(h);
    if (!n || !n->rom_loaded || !n->cart.has_battery) return 0;
    return 8192;
}
void tpemu_sram_read(int32_t h) {
    Nes *n = inst(h);
    if (n) memcpy(g_scratch, n->cart.prg_ram, 8192);
}
int32_t tpemu_sram_write(int32_t h, uint32_t len) {
    Nes *n = inst(h);
    if (!n) return TPEMU_ERR_NO_INSTANCE;
    if (len > 8192) len = 8192;
    memcpy(n->cart.prg_ram, g_scratch, len);
    return TPEMU_OK;
}
