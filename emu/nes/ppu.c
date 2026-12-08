/* ppu.c - Ricoh 2C02 PPU (NTSC), scanline renderer.
 *
 * Timing model: the PPU advances 3 dots per CPU cycle on the standard
 * 262-scanline frame. Registers and the loopy scrolling system (v/t/x/w)
 * follow the public documentation. Rendering is per-scanline: each
 * visible line is evaluated whole when its first dot arrives, using the
 * loopy state the hardware would have at that point (horizontal bits
 * copied at dot 257 of the previous line, vertical bits restored during
 * the pre-render line, Y incremented at dot 256). Background and sprite
 * pixels are then composited with documented priority, palette and
 * sprite-0-hit rules. Sub-dot fetch timing and the exact sprite
 * evaluation pipeline are NOT modeled; see the README.
 */
#include "nes.h"

/* The standard 2C02 palette (documented RGB values). */
static const uint8_t PAL[64][3] = {
    { 84, 84, 84},{  0, 30,116},{  0, 16,144},{ 48,  0,136},
    { 68,  0,100},{ 92,  0, 48},{ 84,  4,  0},{ 60, 24,  0},
    { 32, 42,  0},{  8, 58,  0},{  0, 64,  0},{  0, 60,  0},
    {  0, 50, 60},{  0,  0,  0},{  0,  0,  0},{  0,  0,  0},
    {152,150,152},{  8, 76,196},{ 48, 50,236},{ 92, 30,228},
    {136, 20,176},{160, 20,100},{152, 34, 32},{120, 60,  0},
    { 84, 90,  0},{ 40,114,  0},{  8,124,  0},{  0,118, 40},
    {  0,102,120},{  0,  0,  0},{  0,  0,  0},{  0,  0,  0},
    {236,238,236},{ 76,154,236},{120,124,236},{176, 98,236},
    {228, 84,236},{236, 88,180},{236,106,100},{212,136, 32},
    {160,170,  0},{116,196,  0},{ 76,208, 32},{ 56,204,108},
    { 56,180,204},{ 60, 60, 60},{  0,  0,  0},{  0,  0,  0},
    {236,238,236},{168,204,236},{188,188,236},{212,178,236},
    {236,174,236},{236,174,212},{236,180,176},{228,196,144},
    {204,210,120},{180,222,120},{168,226,144},{152,226,180},
    {160,214,228},{160,162,160},{  0,  0,  0},{  0,  0,  0}
};

uint8_t nes_ppu_read(Nes *n, uint16_t addr) {
    Ppu *p = &n->ppu;
    addr &= 0x3FFF;
    if (addr < 0x2000) return cart_chr_read(n, addr);
    if (addr < 0x3F00) {
        addr = 0x2000 + (addr & 0x0FFF);
        /* nametable mirroring: nt index from bits 10-11, then map */
        int nt = (addr >> 10) & 3;
        int phys;
        if (n->cart.mirror_mode == 1) phys = nt & 1;        /* vertical */
        else phys = (nt >> 1) & 1;                          /* horizontal */
        return p->nt_ram[phys * 1024 + (addr & 0x3FF)];
    }
    addr &= 0x1F;
    if (addr == 0x10 || addr == 0x14 || addr == 0x18 || addr == 0x1C)
        addr -= 0x10;
    return p->palette[addr];
}

void nes_ppu_write(Nes *n, uint16_t addr, uint8_t val) {
    Ppu *p = &n->ppu;
    addr &= 0x3FFF;
    if (addr < 0x2000) { cart_chr_write(n, addr, val); return; }
    if (addr < 0x3F00) {
        addr = 0x2000 + (addr & 0x0FFF);
        int nt = (addr >> 10) & 3;
        int phys;
        if (n->cart.mirror_mode == 1) phys = nt & 1;
        else phys = (nt >> 1) & 1;
        p->nt_ram[phys * 1024 + (addr & 0x3FF)] = val;
        return;
    }
    addr &= 0x1F;
    if (addr == 0x10 || addr == 0x14 || addr == 0x18 || addr == 0x1C)
        addr -= 0x10;
    p->palette[addr] = val & 0x3F;
}

uint8_t ppu_reg_read(Nes *n, uint16_t addr) {
    Ppu *p = &n->ppu;
    switch (addr & 7) {
    case 2: { /* STATUS */
        uint8_t r = p->status & 0xE0;
        p->status &= (uint8_t)~0x80;   /* reading clears vblank */
        p->w = 0;
        return r;
    }
    case 4: return p->oam[p->oam_addr];
    case 7: { /* DATA */
        uint8_t r;
        uint16_t a = p->v & 0x3FFF;
        if (a >= 0x3F00) {
            r = nes_ppu_read(n, a);
            p->read_buf = nes_ppu_read(n, (uint16_t)(a - 0x1000));
        } else {
            r = p->read_buf;
            p->read_buf = nes_ppu_read(n, a);
        }
        p->v = (uint16_t)((p->v + ((p->ctrl & 4) ? 32 : 1)) & 0x7FFF);
        return r;
    }
    default: return 0;
    }
}

void ppu_reg_write(Nes *n, uint16_t addr, uint8_t val) {
    Ppu *p = &n->ppu;
    switch (addr & 7) {
    case 0: /* CTRL */
        p->ctrl = val;
        p->t = (uint16_t)((p->t & 0x73FF) | ((uint16_t)(val & 3) << 10));
        break;
    case 1: p->mask = val; break;
    case 3: p->oam_addr = val; break;
    case 4: p->oam[p->oam_addr] = val; p->oam_addr++; break;
    case 5: /* SCROLL */
        if (!p->w) {
            p->t = (uint16_t)((p->t & 0x7FE0) | (val >> 3));
            p->x = val & 7;
        } else {
            p->t = (uint16_t)((p->t & 0x0C1F) |
                              ((uint16_t)(val & 7) << 12) |
                              ((uint16_t)(val >> 3) << 5));
        }
        p->w = !p->w;
        break;
    case 6: /* ADDR */
        if (!p->w) {
            p->t = (uint16_t)((p->t & 0x00FF) | ((uint16_t)(val & 0x3F) << 8));
        } else {
            p->t = (uint16_t)((p->t & 0x7F00) | val);
            p->v = p->t;
        }
        p->w = !p->w;
        break;
    case 7: /* DATA */
        nes_ppu_write(n, p->v & 0x3FFF, val);
        p->v = (uint16_t)((p->v + ((p->ctrl & 4) ? 32 : 1)) & 0x7FFF);
        break;
    }
}

static void increment_y(Nes *n) {
    Ppu *p = &n->ppu;
    if ((p->v & 0x7000) != 0x7000) { p->v += 0x1000; return; }
    p->v &= (uint16_t)~0x7000;
    int y = (p->v >> 5) & 0x1F;
    if (y == 29) { y = 0; p->v ^= 0x0800; }
    else if (y == 31) { y = 0; }
    else y++;
    p->v = (uint16_t)((p->v & ~0x03E0) | (y << 5));
}

/* Render one visible scanline from the current loopy state. */
static void render_scanline(Nes *n, int line) {
    Ppu *p = &n->ppu;
    uint8_t *row = n->fb + (size_t)line * NES_FB_W * 4;
    int bg_on = (p->mask & 0x08) != 0;
    int spr_on = (p->mask & 0x10) != 0;
    uint8_t backdrop = nes_ppu_read(n, 0x3F00) & 0x3F;
    uint8_t bg_pix[256];
    uint8_t bg_pal[256];
    memset(bg_pix, 0, sizeof(bg_pix));

    if (bg_on) {
        uint16_t v = p->v;
        int fine_x = p->x;
        uint16_t bg_table = (p->ctrl & 0x10) ? 0x1000 : 0x0000;
        for (int tile = 0; tile < 33; tile++) {
            uint8_t nt_byte = nes_ppu_read(n, (uint16_t)(0x2000 | (v & 0x0FFF)));
            uint8_t attr = nes_ppu_read(n, (uint16_t)(0x23C0 | (v & 0x0C00) |
                                          ((v >> 4) & 0x38) | ((v >> 2) & 0x07)));
            int shift = ((v >> 4) & 4) | (v & 2);
            int pal_sel = (attr >> shift) & 3;
            int fine_y = (v >> 12) & 7;
            uint8_t lo = nes_ppu_read(n, (uint16_t)(bg_table + nt_byte * 16 + fine_y));
            uint8_t hi = nes_ppu_read(n, (uint16_t)(bg_table + nt_byte * 16 + fine_y + 8));
            for (int bit = 0; bit < 8; bit++) {
                int px = tile * 8 + bit - fine_x;
                if (px < 0 || px >= 256) continue;
                int b = 7 - bit;
                int pix = (((hi >> b) & 1) << 1) | ((lo >> b) & 1);
                bg_pix[px] = (uint8_t)pix;
                bg_pal[px] = (uint8_t)pal_sel;
            }
            /* increment coarse X with nametable wrap */
            if ((v & 0x001F) == 31) v = (uint16_t)((v & ~0x001F) ^ 0x0400);
            else v++;
        }
    }

    /* sprite evaluation for this line */
    struct { uint8_t idx, x, pix[8], pal, behind; } sprs[8];
    int spr_count = 0;
    int spr_height = (p->ctrl & 0x20) ? 16 : 8;
    if (spr_on) {
        for (int i = 0; i < 64; i++) {
            int sy = p->oam[i * 4] + 1;
            int row_in = line - sy;
            if (row_in < 0 || row_in >= spr_height) continue;
            if (spr_count >= 8) { p->status |= 0x20; break; } /* overflow */
            uint8_t tile = p->oam[i * 4 + 1];
            uint8_t at = p->oam[i * 4 + 2];
            int r = row_in;
            if (at & 0x80) r = spr_height - 1 - r;
            uint16_t base;
            uint8_t tno;
            if (spr_height == 16) {
                base = (tile & 1) ? 0x1000 : 0x0000;
                tno = (uint8_t)(tile & 0xFE);
                if (r >= 8) { tno++; r -= 8; }
            } else {
                base = (p->ctrl & 0x08) ? 0x1000 : 0x0000;
                tno = tile;
            }
            uint8_t lo = nes_ppu_read(n, (uint16_t)(base + tno * 16 + r));
            uint8_t hi = nes_ppu_read(n, (uint16_t)(base + tno * 16 + r + 8));
            sprs[spr_count].idx = (uint8_t)i;
            sprs[spr_count].x = p->oam[i * 4 + 3];
            sprs[spr_count].pal = at & 3;
            sprs[spr_count].behind = (at & 0x20) ? 1 : 0;
            for (int bit = 0; bit < 8; bit++) {
                int b = (at & 0x40) ? bit : 7 - bit;
                sprs[spr_count].pix[bit] =
                    (uint8_t)((((hi >> b) & 1) << 1) | ((lo >> b) & 1));
            }
            spr_count++;
        }
    }

    for (int px = 0; px < 256; px++) {
        uint8_t color;
        int bg_opaque = bg_pix[px] != 0 &&
                        !(px < 8 && !(p->mask & 0x02));
        /* find front-most opaque sprite pixel */
        int s_idx = -1; uint8_t s_pix = 0, s_pal = 0, s_behind = 0;
        if (spr_on && !(px < 8 && !(p->mask & 0x04))) {
            for (int s = 0; s < spr_count; s++) {
                int sx = px - sprs[s].x;
                if (sx < 0 || sx >= 8) continue;
                if (sprs[s].pix[sx] == 0) continue;
                s_idx = sprs[s].idx; s_pix = sprs[s].pix[sx];
                s_pal = sprs[s].pal; s_behind = sprs[s].behind;
                break;
            }
        }
        if (s_idx >= 0 && bg_opaque && s_idx == 0 && px != 255 &&
            bg_on && spr_on)
            p->status |= 0x40; /* sprite 0 hit */
        if (s_idx >= 0 && (!bg_opaque || !s_behind)) {
            color = nes_ppu_read(n, (uint16_t)(0x3F10 + s_pal * 4 + s_pix)) & 0x3F;
        } else if (bg_opaque) {
            color = nes_ppu_read(n, (uint16_t)(0x3F00 + bg_pal[px] * 4 + bg_pix[px])) & 0x3F;
        } else {
            color = backdrop;
        }
        if (!(p->mask & 0x18)) color = backdrop;
        /* greyscale / emphasis: greyscale only (emphasis not modeled) */
        if (p->mask & 0x01) color &= 0x30;
        row[px * 4 + 0] = PAL[color][0];
        row[px * 4 + 1] = PAL[color][1];
        row[px * 4 + 2] = PAL[color][2];
        row[px * 4 + 3] = 255;
    }
}

void ppu_tick(Nes *n) {
    Ppu *p = &n->ppu;
    int rendering = (p->mask & 0x18) != 0;

    if (p->scanline < 240 && p->dot == 0) {
        if (rendering) render_scanline(n, p->scanline);
    }
    if (rendering) {
        if ((p->scanline < 240 || p->scanline == 261) && p->dot == 256)
            increment_y(n);
        if ((p->scanline < 240 || p->scanline == 261) && p->dot == 257)
            p->v = (uint16_t)((p->v & 0x7BE0) | (p->t & 0x041F));
        if (p->scanline == 261 && p->dot >= 280 && p->dot <= 304)
            p->v = (uint16_t)((p->v & 0x041F) | (p->t & 0x7BE0));
    }
    if (p->scanline == 241 && p->dot == 1) {
        p->status |= 0x80;
        if (p->ctrl & 0x80) n->cpu.nmi_pending = 1;
    }
    if (p->scanline == 261 && p->dot == 1) {
        p->status &= (uint8_t)~0xE0; /* vblank, sprite0, overflow clear */
    }
    p->dot++;
    if (p->dot > 340) {
        p->dot = 0;
        p->scanline++;
        if (p->scanline > 261) {
            p->scanline = 0;
            p->frame_done = 1;
            p->frame_count++;
        }
    }
}
