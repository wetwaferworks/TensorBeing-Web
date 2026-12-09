/* cart.c - iNES / NES 2.0 container parsing and mappers 0 and 1.
 *
 * Container format and mapper behavior per the public NESdev
 * documentation. Mapper 0 (NROM): fixed 16/32 KB PRG, fixed 8 KB CHR.
 * Mapper 1 (MMC1): serial shift-register programming, control register
 * (mirroring, PRG mode, CHR mode), two CHR banks, one PRG bank, as
 * documented. The MMC1's "ignore writes on consecutive CPU cycles"
 * quirk is NOT modeled (noted in the README); all writes are accepted.
 */
#include "nes.h"

static uint64_t fnv1a(const uint8_t *p, uint32_t len) {
    uint64_t h = 1469598103934665603ULL;
    for (uint32_t i = 0; i < len; i++) { h ^= p[i]; h *= 1099511628211ULL; }
    return h;
}

int cart_load(Nes *n, const uint8_t *rom, uint32_t len) {
    Cart *c = &n->cart;
    memset(c, 0, sizeof(*c));
    if (len < 16) return 1;
    if (rom[0] != 'N' || rom[1] != 'E' || rom[2] != 'S' || rom[3] != 0x1A)
        return 1;
    int nes2 = ((rom[7] >> 2) & 3) == 2;
    uint32_t prg_units = rom[4];
    uint32_t chr_units = rom[5];
    if (nes2) {
        prg_units |= (uint32_t)(rom[9] & 0x0F) << 8;
        chr_units |= (uint32_t)(rom[9] & 0xF0) << 4;
    }
    c->mapper = (rom[6] >> 4) | (rom[7] & 0xF0);
    if (c->mapper != 0 && c->mapper != 1) return 2; /* unsupported mapper */
    c->mirror_mode = (rom[6] & 1) ? 1 : 0;
    c->mirror_hdr = c->mirror_mode;
    if (rom[6] & 8) c->mirror_mode = 0; /* four-screen: treated as horizontal, noted */
    c->has_battery = (rom[6] >> 1) & 1;
    uint32_t prg_size = prg_units * 16384u;
    uint32_t chr_size = chr_units * 8192u;
    if (prg_size == 0 || prg_size > NES_MAX_PRG) return 2;
    if (chr_size > NES_MAX_CHR) return 2;
    uint32_t off = 16 + ((rom[6] & 4) ? 512 : 0); /* trainer */
    if (off + prg_size > len) return 1;
    memcpy(c->prg, rom + off, prg_size);
    c->prg_size = prg_size;
    if (chr_size == 0) {
        c->chr_is_ram = 1;
        c->chr_size = 8192;
        memset(c->chr, 0, 8192);
    } else {
        if (off + prg_size + chr_size > len) return 1;
        memcpy(c->chr, rom + off + prg_size, chr_size);
        c->chr_size = chr_size;
        c->chr_is_ram = 0;
    }
    c->rom_hash = fnv1a(rom, len);
    /* MMC1 power-on state: control with PRG mode 3 (last bank fixed) */
    c->mmc1_control = 0x0C;
    c->mmc1_shift = 0;
    c->mmc1_count = 0;
    return 0;
}

/* ---- mapper 0/1 PRG window: addr is $8000-$FFFF ---- */
uint8_t cart_prg_read(Nes *n, uint16_t addr) {
    Cart *c = &n->cart;
    if (c->mapper == 0) {
        uint32_t off = (uint32_t)(addr - 0x8000) % c->prg_size;
        return c->prg[off];
    }
    /* MMC1 */
    int mode = (c->mmc1_control >> 2) & 3;
    uint32_t bank16 = 16384;
    uint32_t off;
    if (mode < 2) { /* 32 KB mode: bank pair */
        uint32_t base = (uint32_t)(c->mmc1_prg & 0x0E) * bank16;
        off = base + (addr - 0x8000);
    } else if (mode == 2) { /* fix first, switch second */
        if (addr < 0xC000) off = (uint32_t)(addr - 0x8000);
        else off = (uint32_t)c->mmc1_prg * bank16 + (addr - 0xC000);
    } else { /* switch first, fix last */
        if (addr < 0xC000) off = (uint32_t)c->mmc1_prg * bank16 + (addr - 0x8000);
        else off = (c->prg_size - bank16) + (addr - 0xC000);
    }
    return c->prg[off % c->prg_size];
}

void cart_prg_write(Nes *n, uint16_t addr, uint8_t val) {
    Cart *c = &n->cart;
    if (c->mapper != 1) return;
    if (val & 0x80) { /* reset shift register, set PRG mode 3 */
        c->mmc1_shift = 0; c->mmc1_count = 0;
        c->mmc1_control |= 0x0C;
        return;
    }
    c->mmc1_shift = (uint8_t)((c->mmc1_shift >> 1) | ((val & 1) << 4));
    c->mmc1_count++;
    if (c->mmc1_count < 5) return;
    uint8_t v = c->mmc1_shift & 0x1F;
    c->mmc1_shift = 0; c->mmc1_count = 0;
    switch ((addr >> 13) & 3) {
    case 0: /* $8000-$9FFF control */
        c->mmc1_control = v;
        c->mirror_mode = (v & 2) ? 1 : 0; /* 0/1 one-screen (approx: horizontal), 2 vertical, 3 horizontal */
        if ((v & 3) == 2) c->mirror_mode = 1;
        else if ((v & 3) == 3) c->mirror_mode = 0;
        break;
    case 1: c->mmc1_chr0 = v; break;
    case 2: c->mmc1_chr1 = v; break;
    case 3: c->mmc1_prg = v & 0x0F; break;
    }
}

/* ---- CHR window: addr is $0000-$1FFF in PPU space ---- */
static uint32_t chr_offset(Nes *n, uint16_t addr) {
    Cart *c = &n->cart;
    if (c->mapper == 1) {
        int chr_mode = (c->mmc1_control >> 4) & 1;
        if (chr_mode == 0) { /* one 8 KB bank */
            uint32_t base = (uint32_t)(c->mmc1_chr0 & 0x1E) * 4096;
            return base + addr;
        }
        if (addr < 0x1000) return (uint32_t)c->mmc1_chr0 * 4096 + addr;
        return (uint32_t)c->mmc1_chr1 * 4096 + (addr - 0x1000);
    }
    return addr;
}

uint8_t cart_chr_read(Nes *n, uint16_t addr) {
    uint32_t off = chr_offset(n, addr);
    return n->cart.chr[off % n->cart.chr_size];
}
void cart_chr_write(Nes *n, uint16_t addr, uint8_t val) {
    if (!n->cart.chr_is_ram) return;
    uint32_t off = chr_offset(n, addr);
    n->cart.chr[off % n->cart.chr_size] = val;
}
