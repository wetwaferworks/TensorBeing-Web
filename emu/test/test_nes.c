/* test_nes.c - headless verification for the clean-room NES core.
 *
 * Three batteries:
 *  1. A CPU battery of hand-assembled programs. Expected outcomes are
 *     the documented 6502 behaviors, written out in this file
 *     independently of the core's implementation.
 *  2. nestest, IF the freely-distributed ROM is present at
 *     roms/nestest.nes (automation mode: start at $C000, run to the
 *     documented end PC $C66E, read the result bytes at $02/$03).
 *     The ROM is not bundled with this repository; drop it in to run.
 *  3. A frame battery: a synthetic NROM that draws tiles through the
 *     PPU registers, checked for exact pixels, framebuffer-hash
 *     determinism across resets, save-state round-trip fidelity, and
 *     an MMC1 bank-switch program checked end to end.
 *
 * Exit status 0 = everything that ran, passed. The report line for each
 * battery says what actually ran; a skipped nestest says SKIPPED.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include "../nes/nes.h"
#include "../emu.h"

/* host imports (native stubs) */
void tpemu_host_log(const char *ptr, uint32_t len) { fwrite(ptr, 1, len, stdout); }
double tpemu_host_now_ms(void) { return 0.0; }

static int g_fail = 0;
static int g_pass = 0;
#define CHECK(cond, name) do { \
    if (cond) { g_pass++; printf("  PASS %s\n", name); } \
    else { g_fail++; printf("  FAIL %s\n", name); } \
} while (0)

/* ---------- ROM construction ---------- */

/* Build an iNES image: prg (16K units), chr bytes (may be NULL -> CHR RAM),
 * mapper, flags6 low nibble extras (bit0 vertical, bit1 battery, bit3 4scr). */
static uint8_t *build_ines(uint8_t *out, const uint8_t *prg, uint32_t prg_units,
                           const uint8_t *chr, uint32_t chr_units,
                           int mapper, int flags6) {
    memset(out, 0, 16);
    out[0] = 'N'; out[1] = 'E'; out[2] = 'S'; out[3] = 0x1A;
    out[4] = (uint8_t)prg_units;
    out[5] = (uint8_t)chr_units;
    out[6] = (uint8_t)(((mapper & 0x0F) << 4) | (flags6 & 0x0F));
    out[7] = (uint8_t)(mapper & 0xF0);
    uint8_t *p = out + 16;
    memcpy(p, prg, prg_units * 16384u); p += prg_units * 16384u;
    if (chr && chr_units) { memcpy(p, chr, chr_units * 8192u); p += chr_units * 8192u; }
    return p;
}

/* Fresh Nes with the given image loaded and reset. */
static Nes *nes_with_image(const uint8_t *img, uint32_t len) {
    Nes *n = (Nes *)calloc(1, sizeof(Nes));
    if (cart_load(n, img, len) != 0) { free(n); return NULL; }
    n->rom_loaded = 1;
    nes_reset(n);
    return n;
}

/* NROM-256 image whose PRG starts with `code` at $8000; vectors point
 * NMI/IRQ at an RTI stub placed at $9000, RESET at $8000. */
static Nes *nes_with_code(const uint8_t *code, uint32_t code_len) {
    static uint8_t prg[32768];
    static uint8_t img[16 + 32768 + 8192];
    memset(prg, 0, sizeof(prg));
    memcpy(prg, code, code_len);
    prg[0x1000] = 0x40; /* RTI at $9000 */
    prg[0x7FFA - 0x0000] = 0x00; prg[0x7FFB] = 0x90; /* NMI -> $9000 */
    prg[0x7FFC] = 0x00; prg[0x7FFD] = 0x80;          /* RESET -> $8000 */
    prg[0x7FFE] = 0x00; prg[0x7FFF] = 0x90;          /* IRQ -> $9000 */
    uint8_t *end = build_ines(img, prg, 2, NULL, 1, 0, 0);
    /* CHR: one blank 8K bank so CHR reads are defined */
    memset(end, 0, 8192);
    return nes_with_image(img, (uint32_t)(end - img) + 8192);
}

static void run_steps(Nes *n, int steps) {
    for (int i = 0; i < steps; i++) cpu_step(n);
}

/* ---------- battery 1: CPU ---------- */

static void test_cpu(void) {
    printf("[cpu battery]\n");
    Nes *n;

    /* LDA #$FF; ADC #$01 -> A=0 Z=1 C=1 ; STA $0200 */
    { static const uint8_t code[] = { 0xA9,0xFF, 0x69,0x01, 0x8D,0x00,0x02, 0x4C,0x07,0x80 };
      n = nes_with_code(code, sizeof(code)); run_steps(n, 4);
      CHECK(n->cpu.a == 0 && (n->cpu.p & 0x02) && (n->cpu.p & 0x01), "ADC carry+zero");
      CHECK(nes_read(n, 0x0200) == 0, "STA absolute wrote result");
      free(n); }

    /* SEC; LDA #$00; SBC #$01 -> A=$FF, C=0, N=1 */
    { static const uint8_t code[] = { 0x38, 0xA9,0x00, 0xE9,0x01, 0x4C,0x06,0x80 };
      n = nes_with_code(code, sizeof(code)); run_steps(n, 4);
      CHECK(n->cpu.a == 0xFF && !(n->cpu.p & 0x01) && (n->cpu.p & 0x80), "SBC borrow");
      free(n); }

    /* ADC overflow: LDA #$50; ADC #$50 -> A=$A0, V=1, C=0 */
    { static const uint8_t code[] = { 0xA9,0x50, 0x69,0x50, 0x4C,0x04,0x80 };
      n = nes_with_code(code, sizeof(code)); run_steps(n, 3);
      CHECK(n->cpu.a == 0xA0 && (n->cpu.p & 0x40) && !(n->cpu.p & 0x01), "ADC signed overflow");
      free(n); }

    /* decimal flag must NOT affect ADC on the 2A03: SED; LDA #$09; ADC #$01 -> $0A (not $10) */
    { static const uint8_t code[] = { 0xF8, 0xA9,0x09, 0x69,0x01, 0x4C,0x05,0x80 };
      n = nes_with_code(code, sizeof(code)); run_steps(n, 4);
      CHECK(n->cpu.a == 0x0A, "2A03 decimal disabled");
      free(n); }

    /* zero-page indexed wrap: LDX #$02; LDA $FF,X reads $0001 */
    { static const uint8_t code[] = { 0xA9,0x77, 0x85,0x01, 0xA2,0x02, 0xB5,0xFF, 0x4C,0x08,0x80 };
      n = nes_with_code(code, sizeof(code)); run_steps(n, 5);
      CHECK(n->cpu.a == 0x77, "zero-page,X wraps inside page 0");
      free(n); }

    /* (zp),Y with page cross: pointer at $10 -> $07FF; Y=$02 reads
     * $0801, the RAM mirror of $0001 (addresses >= $8000 are cartridge
     * space and cannot be written, so the target lives in RAM) */
    { static const uint8_t code[] = {
        0xA9,0xFF, 0x85,0x10, 0xA9,0x07, 0x85,0x11,      /* ptr = $07FF */
        0xA9,0x42, 0x8D,0x01,0x08,                        /* STA $0801 */
        0xA9,0x00, 0xA0,0x02, 0xB1,0x10,                  /* LDA ($10),Y */
        0x4C,0x13,0x80 };
      n = nes_with_code(code, sizeof(code)); run_steps(n, 9);
      CHECK(n->cpu.a == 0x42, "(zp),Y indexed indirect read");
      free(n); }

    /* JMP indirect page bug: pointer at $C0FF; low from $C0FF, high must
     * come from $C000 (wrap), not $C100. PRG layout: code at $8000;
     * we place the pointer bytes by writing a second segment: use a
     * full custom image below instead. */
    { static uint8_t prg[32768]; static uint8_t img[16 + 32768 + 8192];
      memset(prg, 0, sizeof(prg));
      /* code: JMP ($C0FF) at $8000; landing pads set A */
      uint8_t code[] = { 0x6C, 0xFF, 0xC0 };
      memcpy(prg, code, sizeof(code));
      prg[0x1000] = 0x40; /* RTI $9000 */
      /* target A (wrapped): $C034 -> LDA #$A1; JMP self */
      uint32_t wrapped = 0x4034; /* $C034 - $8000 */
      prg[wrapped] = 0xA9; prg[wrapped + 1] = 0xA1;
      prg[wrapped + 2] = 0x4C; prg[wrapped + 3] = 0x34; prg[wrapped + 4] = 0xC0;
      /* target B (unwrapped): $C134 -> LDA #$B2 */
      uint32_t unwrapped = 0x4134;
      prg[unwrapped] = 0xA9; prg[unwrapped + 1] = 0xB2;
      prg[unwrapped + 2] = 0x4C; prg[unwrapped + 3] = 0x34; prg[unwrapped + 4] = 0xC1;
      /* pointer: low byte at $C0FF (offset $40FF) = $34;
       * high at $C000 (offset $4000) = $C0; decoy high at $C100 = $C1 */
      prg[0x40FF] = 0x34;
      prg[0x4000] = 0xC0;
      prg[0x4100] = 0xC1;
      prg[0x7FFA] = 0x00; prg[0x7FFB] = 0x90;
      prg[0x7FFC] = 0x00; prg[0x7FFD] = 0x80;
      prg[0x7FFE] = 0x00; prg[0x7FFF] = 0x90;
      uint8_t *end = build_ines(img, prg, 2, NULL, 1, 0, 0);
      memset(end, 0, 8192);
      n = nes_with_image(img, (uint32_t)(end - img) + 8192);
      run_steps(n, 3);
      CHECK(n->cpu.a == 0xA1, "JMP indirect wraps the high-byte fetch");
      free(n); }

    /* JSR/RTS + PHA/PLA + PHP B-bit discipline */
    { static const uint8_t code[] = {
        0x20,0x0A,0x80,       /* $8000 JSR $800A */
        0x4C,0x03,0x80,       /* $8003 loop (return lands here) */
        0xEA,0xEA,0xEA,0xEA,  /* padding */
        0xA9,0x5A,            /* $800A LDA #$5A */
        0x48,                 /* PHA */
        0xA9,0x00,            /* LDA #$00 */
        0x68,                 /* PLA -> A = $5A */
        0x8D,0x00,0x02,       /* STA $0200 */
        0x08,                 /* PHP */
        0x68,                 /* PLA -> A = pushed status */
        0x8D,0x01,0x02,       /* STA $0201 */
        0x60 };               /* RTS */
      n = nes_with_code(code, sizeof(code)); run_steps(n, 11);
      CHECK(nes_read(n, 0x0200) == 0x5A, "JSR/RTS and PHA/PLA round trip");
      CHECK((nes_read(n, 0x0201) & 0x30) == 0x30, "PHP pushes B and U set");
      free(n); }

    /* BIT: LDA #$00 with memory $80 -> Z=1, N=1, V=0 */
    { static const uint8_t code[] = {
        0xA9,0x80, 0x85,0x10, 0xA9,0x00, 0x24,0x10, 0x4C,0x08,0x80 };
      n = nes_with_code(code, sizeof(code)); run_steps(n, 5);
      CHECK((n->cpu.p & 0x02) && (n->cpu.p & 0x80) && !(n->cpu.p & 0x40), "BIT flag mapping");
      free(n); }

    /* RMW: ASL $10 twice with carry out; ROL through carry */
    { static const uint8_t code[] = {
        0xA9,0x81, 0x85,0x10, 0x06,0x10,       /* ASL $10: $81->$02 C=1 */
        0x26,0x10,                              /* ROL $10: $02->$05 C=0 */
        0xA5,0x10, 0x4C,0x0A,0x80 };
      n = nes_with_code(code, sizeof(code)); run_steps(n, 6);
      CHECK(n->cpu.a == 0x05 && !(n->cpu.p & 0x01), "ASL/ROL memory RMW chain");
      free(n); }

    /* INC/DEC + loop checksum over a table (independent expectation) */
    { uint8_t code[64]; int i = 0;
      code[i++] = 0xA2; code[i++] = 0x00;             /* LDX #$00 */
      code[i++] = 0xA9; code[i++] = 0x00;             /* LDA #$00 */
      int loop = i;
      code[i++] = 0x18;                               /* CLC */
      code[i++] = 0x7D; code[i++] = 0x20; code[i++] = 0x80; /* ADC $8020,X */
      code[i++] = 0xE8;                               /* INX */
      code[i++] = 0xE0; code[i++] = 0x10;             /* CPX #$10 */
      code[i++] = 0xD0;                               /* BNE loop */
      code[i] = (uint8_t)(loop - (i + 1)); i++;        /* offset from next instruction */
      code[i++] = 0x8D; code[i++] = 0x00; code[i++] = 0x02; /* STA $0200 */
      code[i++] = 0x4C; code[i++] = (uint8_t)(i); code[i++] = 0x80; /* JMP self */
      while (i < 0x20) code[i++] = 0xEA;
      uint32_t sum = 0;
      for (int k = 0; k < 16; k++) { code[i] = (uint8_t)(k * 7 + 3); sum += code[i]; i++; }
      n = nes_with_code(code, (uint32_t)i);
      run_steps(n, 200);
      CHECK(nes_read(n, 0x0200) == (uint8_t)(sum & 0xFF), "table checksum loop (abs,X + branch)");
      free(n); }

    /* unofficial smoke: LAX, SAX, DCP, ISC, SLO */
    { static const uint8_t code[] = {
        0xA9,0xF0, 0x85,0x20,             /* $20 = $F0 */
        0xAF,0x20,0x00,                   /* LAX $0020 -> A=X=$F0 (abs form $AF) */
        0x8F,0x21,0x00,                   /* SAX $0021 -> stores A&X */
        0xCF,0x20,0x00,                   /* DCP $0020 -> $EF, compare A: C=1 */
        0xEF,0x20,0x00,                   /* ISC $0020 -> $F0, SBC */
        0x0F,0x20,0x00,                   /* SLO $0020 -> ASL then ORA */
        0x4C,0x0F,0x80 };
      n = nes_with_code(code, sizeof(code)); run_steps(n, 8);
      CHECK(nes_read(n, 0x0021) == 0xF0, "LAX/SAX unofficial pair");
      CHECK(nes_read(n, 0x0020) == 0xE0, "DCP/ISC/SLO memory results");
      free(n); }
}

/* ---------- battery 2: nestest (if present) ---------- */

static void test_nestest(void) {
    printf("[nestest]\n");
    FILE *f = fopen("roms/nestest.nes", "rb");
    if (!f) f = fopen("emu/test/roms/nestest.nes", "rb");
    if (!f) { printf("  SKIPPED: roms/nestest.nes not present (freely distributed; not bundled)\n"); return; }
    fseek(f, 0, SEEK_END);
    long sz = ftell(f);
    fseek(f, 0, SEEK_SET);
    uint8_t *img = (uint8_t *)malloc((size_t)sz);
    if (fread(img, 1, (size_t)sz, f) != (size_t)sz) { fclose(f); free(img); CHECK(0, "nestest read"); return; }
    fclose(f);
    Nes *n = nes_with_image(img, (uint32_t)sz);
    free(img);
    if (!n) { CHECK(0, "nestest loads"); return; }
    n->cpu.pc = 0xC000;   /* automation mode */
    n->cpu.p = 0x24;
    n->cpu.sp = 0xFD;
    long steps = 0;
    while (n->cpu.pc != 0xC66E && steps < 3000000L && !n->cpu.halted) {
        cpu_step(n); steps++;
    }
    uint8_t official = nes_read(n, 0x0002);
    uint8_t unofficial = nes_read(n, 0x0003);
    printf("  nestest: %ld steps, result bytes $02=%02X $03=%02X\n",
           steps, official, unofficial);
    CHECK(n->cpu.pc == 0xC66E, "nestest reached its end PC $C66E");
    CHECK(official == 0, "nestest official opcodes: ALL PASS ($02 == 0)");
    CHECK(unofficial == 0, "nestest unofficial opcodes: ALL PASS ($03 == 0)");
    free(n);
}

/* ---------- battery 3: frames, MMC1, states ---------- */

static uint64_t fnv(const uint8_t *p, size_t len) {
    uint64_t h = 1469598103934665603ULL;
    for (size_t i = 0; i < len; i++) { h ^= p[i]; h *= 1099511628211ULL; }
    return h;
}

/* Frame ROM program: wait vblank, write palette + tiles, enable BG. */
static void make_frame_rom(uint8_t *img, uint32_t *out_len) {
    static uint8_t prg[32768];
    static uint8_t chr[8192];
    memset(prg, 0, sizeof(prg));
    memset(chr, 0, sizeof(chr));
    /* CHR tile 1: plane0 all $FF, plane1 all $00 -> color index 1 */
    for (int i = 0; i < 8; i++) chr[16 + i] = 0xFF;
    uint8_t code[] = {
        0x2C,0x02,0x20,             /* wait: BIT $2002 */
        0x10,0xFB,                  /* BPL wait */
        0xA9,0x3F, 0x8D,0x06,0x20,  /* PPUADDR = $3F00 */
        0xA9,0x00, 0x8D,0x06,0x20,
        0xA9,0x0F, 0x8D,0x07,0x20,  /* palette[0] = $0F (black) */
        0xA9,0x30, 0x8D,0x07,0x20,  /* palette[1] = $30 (white) */
        0xA9,0x20, 0x8D,0x06,0x20,  /* PPUADDR = $2000 */
        0xA9,0x00, 0x8D,0x06,0x20,
        0xA9,0x01, 0x8D,0x07,0x20,  /* nametable[0] = tile 1 */
        0x8D,0x07,0x20,             /* nametable[1] = tile 1 */
        0xA9,0x00, 0x8D,0x05,0x20,  /* scroll = 0,0 */
        0x8D,0x05,0x20,
        0xA9,0x0A, 0x8D,0x01,0x20,  /* MASK: show background incl. left 8 px */
        0x4C,0x00,0x80              /* JMP self (low byte patched below) */
    };
    code[sizeof(code) - 2] = (uint8_t)(sizeof(code) - 3);
    memcpy(prg, code, sizeof(code));
    prg[0x1000] = 0x40;
    prg[0x7FFA] = 0x00; prg[0x7FFB] = 0x90;
    prg[0x7FFC] = 0x00; prg[0x7FFD] = 0x80;
    prg[0x7FFE] = 0x00; prg[0x7FFF] = 0x90;
    uint8_t *end = build_ines(img, prg, 2, chr, 1, 0, 0);
    *out_len = (uint32_t)(end - img);
}

static void test_frames(void) {
    printf("[frame battery]\n");
    static uint8_t img[16 + 32768 + 8192];
    uint32_t len;
    make_frame_rom(img, &len);

    int32_t h = tpemu_create();
    CHECK(h >= 0, "instance created");
    memcpy(tpemu_scratch_ptr(), img, len);
    CHECK(tpemu_load_rom(h, len) == TPEMU_OK, "frame ROM loads via the standard API");

    for (int i = 0; i < 4; i++) tpemu_run_frame(h);
    uint32_t w, ht, pitch;
    const uint8_t *fb = tpemu_framebuffer(h, &w, &ht, &pitch);
    CHECK(w == 256 && ht == 240, "framebuffer is 256x240");
    /* pixel (0,0) is inside tile 1 -> palette[1] = $30 -> (236,238,236) */
    CHECK(fb[0] == 236 && fb[1] == 238 && fb[2] == 236, "drawn tile pixel has palette color $30");
    /* pixel (100,100) is backdrop -> palette[0] = $0F -> (0,0,0) */
    const uint8_t *px = fb + ((size_t)100 * 256 + 100) * 4;
    CHECK(px[0] == 0 && px[1] == 0 && px[2] == 0, "backdrop pixel is palette color $0F");
    uint64_t hash1 = fnv(fb, 256u * 240u * 4u);

    /* determinism across reset */
    tpemu_reset(h);
    for (int i = 0; i < 4; i++) tpemu_run_frame(h);
    fb = tpemu_framebuffer(h, &w, &ht, &pitch);
    uint64_t hash2 = fnv(fb, 256u * 240u * 4u);
    printf("  framebuffer hash run1=%016llx run2=%016llx\n",
           (unsigned long long)hash1, (unsigned long long)hash2);
    CHECK(hash1 == hash2, "framebuffer hash identical across reset (determinism)");

    /* audio is produced (silent program, but the pipeline must emit) */
    uint32_t samples = tpemu_run_frame(h);
    CHECK(samples > 600 && samples < 900, "one frame of audio samples produced (~735)");

    /* save-state round trip: hash after save+1 frame == hash after load+1 frame */
    uint32_t ssz = tpemu_state_size(h);
    static uint8_t saved[65536];
    CHECK(ssz > 0 && ssz <= sizeof(saved), "state size sane");
    CHECK(tpemu_state_save(h) == TPEMU_OK, "state saves");
    memcpy(saved, tpemu_scratch_ptr(), ssz);
    tpemu_run_frame(h);
    fb = tpemu_framebuffer(h, &w, &ht, &pitch);
    uint64_t hashA = fnv(fb, 256u * 240u * 4u);
    memcpy(tpemu_scratch_ptr(), saved, ssz);
    CHECK(tpemu_state_load(h, ssz) == TPEMU_OK, "state loads back");
    tpemu_run_frame(h);
    fb = tpemu_framebuffer(h, &w, &ht, &pitch);
    uint64_t hashB = fnv(fb, 256u * 240u * 4u);
    CHECK(hashA == hashB, "state round-trip reproduces the next frame exactly");
    tpemu_destroy(h);
}

static void test_mmc1(void) {
    printf("[mmc1 battery]\n");
    /* 64 KB PRG: bank k filled with marker (0x10+k) at its first byte,
     * code lives in the last bank (fixed at $C000 in mode 3). */
    static uint8_t prg[65536];
    static uint8_t img[16 + 65536 + 8192];
    memset(prg, 0, sizeof(prg));
    for (int k = 0; k < 4; k++) prg[k * 16384] = (uint8_t)(0x10 + k);
    /* program in last bank at $C000: set control (mode 3, already),
     * write PRG bank = 2 via 5 serial writes to $E000, read $8000,
     * store to $0200, loop. Serial bits LSB-first: bank 2 = 00010 ->
     * write sequence of bit0: 0,1,0,0,0 */
    uint8_t code[] = {
        0xA9,0x00, 0x8D,0x00,0xE0,
        0xA9,0x01, 0x8D,0x00,0xE0,
        0xA9,0x00, 0x8D,0x00,0xE0,
        0xA9,0x00, 0x8D,0x00,0xE0,
        0xA9,0x00, 0x8D,0x00,0xE0,
        0xAD,0x00,0x80,             /* LDA $8000 */
        0x8D,0x00,0x02,             /* STA $0200 */
        0x4C,0x2F,0xC0              /* JMP $C02F (this instruction) */
    };
    /* code goes at bank3+16 ($C010) so the bank marker can sit at the
     * bank's first byte ($C000) without colliding */
    uint32_t base = 3 * 16384;
    memcpy(prg + base + 16, code, sizeof(code));
    prg[base] = 0x13;
    prg[65536 - 6] = 0x10; prg[65536 - 5] = 0xC0; /* NMI -> $C010 (never fires: NMI off) */
    prg[65536 - 4] = 0x10; prg[65536 - 3] = 0xC0; /* RESET -> $C010 */
    prg[65536 - 2] = 0x10; prg[65536 - 1] = 0xC0; /* IRQ -> $C010 (never fires: I set) */
    uint8_t *end = build_ines(img, prg, 4, NULL, 1, 1, 0);
    memset(end, 0, 8192);
    Nes *n = nes_with_image(img, (uint32_t)(end - img) + 8192);
    CHECK(n != NULL, "MMC1 image loads");
    if (!n) return;
    run_steps(n, 40);
    CHECK(nes_read(n, 0x0200) == 0x12, "MMC1 serial write switched $8000 window to bank 2");
    free(n);
}

int main(void) {
    test_cpu();
    test_nestest();
    test_frames();
    test_mmc1();
    printf("[summary] %d passed, %d failed\n", g_pass, g_fail);
    return g_fail ? 1 : 0;
}
