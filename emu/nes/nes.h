/* nes.h - internal state for the clean-room NES core.
 *
 * Written from public hardware documentation (NESdev wiki and the primary
 * references it links). No existing emulator's code was consulted.
 * One Nes struct is one console. The bus functions in nes.c are the only
 * way the CPU, PPU, APU and cartridge talk to each other.
 */
#ifndef TP_NES_H
#define TP_NES_H

#include <stdint.h>
#include <stddef.h>
#include <string.h>

#define NES_CPU_HZ   1789773u
#define NES_FB_W     256
#define NES_FB_H     240
#define NES_AUDIO_RATE 44100u
#define NES_MAX_PRG  (512u * 1024u)
#define NES_MAX_CHR  (512u * 1024u)

typedef struct Nes Nes;

/* ---- CPU (Ricoh 2A03: 6502 core, decimal mode disabled in silicon) ---- */
typedef struct {
    uint8_t  a, x, y, sp, p;
    uint16_t pc;
    uint64_t cycles;      /* total CPU cycles since reset */
    int      nmi_pending; /* set by PPU at vblank, edge-consumed */
    int      irq_pending; /* level: APU frame IRQ (no mapper IRQ on 0/1) */
    int      halted;      /* KIL opcode encountered */
} Cpu;

/* ---- Cartridge + mappers 0 (NROM) and 1 (MMC1) ---- */
typedef struct {
    uint8_t  prg[NES_MAX_PRG];
    uint32_t prg_size;
    uint8_t  chr[NES_MAX_CHR];
    uint32_t chr_size;
    int      chr_is_ram;
    uint8_t  prg_ram[8192];
    int      has_battery;
    int      mapper;
    int      mirror_mode; /* 0 horizontal, 1 vertical (cart or MMC1-set) */
    int      mirror_hdr;  /* mirroring from the header, restored on reset */
    uint64_t rom_hash;    /* FNV-1a 64 of the whole image, for states */
    /* MMC1 */
    uint8_t  mmc1_shift, mmc1_count;
    uint8_t  mmc1_control, mmc1_chr0, mmc1_chr1, mmc1_prg;
} Cart;

/* ---- PPU (2C02, NTSC) ---- */
typedef struct {
    uint8_t  ctrl, mask, status, oam_addr;
    uint8_t  oam[256];
    uint8_t  nt_ram[2048];
    uint8_t  palette[32];
    uint16_t v, t;        /* loopy registers */
    uint8_t  x;           /* fine X */
    int      w;           /* write toggle */
    uint8_t  read_buf;    /* $2007 buffered read */
    int      scanline;    /* 0..261 */
    int      dot;         /* 0..340 */
    int      frame_done;
    uint64_t frame_count;
    int      nmi_occurred;/* vblank edge latch for this frame */
} Ppu;

/* ---- APU (2A03) ---- */
typedef struct {
    /* per pulse channel (x2), simplified register mirrors */
    uint8_t  pulse_duty[2], pulse_vol[2];
    int      pulse_const[2], pulse_halt[2];
    uint16_t pulse_timer[2], pulse_cnt[2];
    uint8_t  pulse_len[2];
    uint8_t  pulse_env_div[2], pulse_decay[2];
    int      pulse_sweep_en[2], pulse_sweep_neg[2];
    uint8_t  pulse_sweep_per[2], pulse_sweep_shift[2], pulse_sweep_div[2];
    int      pulse_enabled[2];
    uint16_t pulse_seq[2]; /* phase position in timer counts */
    /* triangle */
    uint8_t  tri_ctrl, tri_linear_reload;
    uint16_t tri_timer, tri_cnt;
    uint8_t  tri_len, tri_linear;
    int      tri_enabled, tri_reload_flag;
    uint8_t  tri_step;
    /* noise */
    uint8_t  noise_vol;
    int      noise_const, noise_halt;
    uint16_t noise_period_sel;
    uint8_t  noise_len;
    uint8_t  noise_env_div, noise_decay;
    uint16_t noise_lfsr;
    uint16_t noise_cnt;     /* countdown to the next LFSR step */
    int      noise_enabled, noise_mode;
    /* DMC (deliberately minimal: sample playback, no IRQ) */
    uint8_t  dmc_rate_sel, dmc_load;
    uint16_t dmc_addr, dmc_len, dmc_cur_addr, dmc_bytes_left;
    uint8_t  dmc_shift, dmc_bits_left, dmc_output;
    int      dmc_enabled, dmc_silence;
    uint16_t dmc_sample_buf;
    int      dmc_buf_full;
    /* frame counter */
    uint32_t frame_cnt;
    int      frame_mode5, frame_irq_inhibit, frame_irq;
    int      ch_enabled[4]; /* $4015 write enables: p1 p2 tri noise */
    /* output */
    double   sample_phase;
    int16_t  audio_buf[4096 * 2];
    uint32_t audio_count;   /* stereo frames produced this video frame */
} Apu;

struct Nes {
    Cpu  cpu;
    Ppu  ppu;
    Apu  apu;
    Cart cart;
    uint8_t ram[2048];
    uint8_t fb[NES_FB_W * NES_FB_H * 4];
    uint8_t pad_state[2];   /* host button bitmask (EMU-STANDARD layout) */
    uint8_t pad_shift[2];
    int     pad_strobe;
    int     rom_loaded;
    int     dma_stall;      /* cycles of OAM DMA stall to burn */
    uint8_t dma_page;
};

/* bus (nes.c) */
uint8_t  nes_read(Nes *n, uint16_t addr);
void     nes_write(Nes *n, uint16_t addr, uint8_t val);
uint8_t  nes_ppu_read(Nes *n, uint16_t addr);   /* addr already & 0x3FFF */
void     nes_ppu_write(Nes *n, uint16_t addr, uint8_t val);
void     nes_tick(Nes *n, int cpu_cycles);      /* advance PPU+APU */
void     nes_reset(Nes *n);

/* cpu.c */
int      cpu_step(Nes *n);                      /* returns cycles used */
/* ppu.c */
void     ppu_tick(Nes *n);                      /* one PPU dot */
uint8_t  ppu_reg_read(Nes *n, uint16_t addr);
void     ppu_reg_write(Nes *n, uint16_t addr, uint8_t val);
/* apu.c */
void     apu_tick(Nes *n);                      /* one CPU cycle */
void     apu_write(Nes *n, uint16_t addr, uint8_t val);
uint8_t  apu_status_read(Nes *n);
/* cart.c */
int      cart_load(Nes *n, const uint8_t *rom, uint32_t len);
uint8_t  cart_prg_read(Nes *n, uint16_t addr);
void     cart_prg_write(Nes *n, uint16_t addr, uint8_t val);
uint8_t  cart_chr_read(Nes *n, uint16_t addr);
void     cart_chr_write(Nes *n, uint16_t addr, uint8_t val);

#endif /* TP_NES_H */
