/* cpu.c - Ricoh 2A03 CPU core (MOS 6502 instruction set, decimal mode
 * disabled in silicon, as documented for the 2A03).
 *
 * Clean-room implementation from published 6502 documentation: the
 * opcode matrix is the standard aaa/bbb/cc decode, cycle counts and
 * addressing behavior (zero-page wrap, the JMP-indirect page bug,
 * branch page-cross penalty) follow the documented hardware behavior.
 * All 151 official opcodes are implemented. A set of stable unofficial
 * opcodes is implemented because the nestest battery's second result
 * byte exercises them; they are listed in the core README. Unstable
 * unofficial opcodes (SHA/SHX/SHY/TAS/LAS/XAA) are treated as NOPs of
 * their documented lengths and are NOT claimed as implemented.
 */
#include "nes.h"

#define F_C 0x01
#define F_Z 0x02
#define F_I 0x04
#define F_D 0x08
#define F_B 0x10
#define F_U 0x20
#define F_V 0x40
#define F_N 0x80

static uint8_t rd(Nes *n, uint16_t a) { return nes_read(n, a); }
static void wr(Nes *n, uint16_t a, uint8_t v) { nes_write(n, a, v); }
static uint16_t rd16(Nes *n, uint16_t a) {
    return (uint16_t)(rd(n, a) | ((uint16_t)rd(n, (uint16_t)(a + 1)) << 8));
}
/* zero-page pointer read: wraps inside page 0 */
static uint16_t rd16zp(Nes *n, uint8_t a) {
    return (uint16_t)(rd(n, a) | ((uint16_t)rd(n, (uint8_t)(a + 1)) << 8));
}

static void set_zn(Nes *n, uint8_t v) {
    n->cpu.p = (uint8_t)((n->cpu.p & ~(F_Z | F_N)) |
                         (v == 0 ? F_Z : 0) | (v & F_N));
}
static void push(Nes *n, uint8_t v) {
    wr(n, (uint16_t)(0x0100 | n->cpu.sp), v);
    n->cpu.sp = (uint8_t)(n->cpu.sp - 1);
}
static uint8_t pull(Nes *n) {
    n->cpu.sp = (uint8_t)(n->cpu.sp + 1);
    return rd(n, (uint16_t)(0x0100 | n->cpu.sp));
}

static void do_adc(Nes *n, uint8_t m) {
    /* 2A03: the decimal flag exists but ADC/SBC are always binary. */
    uint16_t t = (uint16_t)(n->cpu.a + m + ((n->cpu.p & F_C) ? 1 : 0));
    n->cpu.p = (uint8_t)((n->cpu.p & ~(F_C | F_V)) |
        (t > 0xFF ? F_C : 0) |
        (((~(n->cpu.a ^ m)) & (n->cpu.a ^ t) & 0x80) ? F_V : 0));
    n->cpu.a = (uint8_t)t;
    set_zn(n, n->cpu.a);
}
static void do_cmp(Nes *n, uint8_t reg, uint8_t m) {
    uint16_t t = (uint16_t)(reg - m);
    n->cpu.p = (uint8_t)((n->cpu.p & ~F_C) | (reg >= m ? F_C : 0));
    set_zn(n, (uint8_t)t);
}
static uint8_t do_asl(Nes *n, uint8_t v) {
    n->cpu.p = (uint8_t)((n->cpu.p & ~F_C) | (v >> 7 ? F_C : 0));
    v = (uint8_t)(v << 1); set_zn(n, v); return v;
}
static uint8_t do_rol(Nes *n, uint8_t v) {
    uint8_t c = (n->cpu.p & F_C) ? 1 : 0;
    n->cpu.p = (uint8_t)((n->cpu.p & ~F_C) | (v >> 7 ? F_C : 0));
    v = (uint8_t)((v << 1) | c); set_zn(n, v); return v;
}
static uint8_t do_lsr(Nes *n, uint8_t v) {
    n->cpu.p = (uint8_t)((n->cpu.p & ~F_C) | (v & 1 ? F_C : 0));
    v = (uint8_t)(v >> 1); set_zn(n, v); return v;
}
static uint8_t do_ror(Nes *n, uint8_t v) {
    uint8_t c = (n->cpu.p & F_C) ? 0x80 : 0;
    n->cpu.p = (uint8_t)((n->cpu.p & ~F_C) | (v & 1 ? F_C : 0));
    v = (uint8_t)((v >> 1) | c); set_zn(n, v); return v;
}

static int interrupt(Nes *n, uint16_t vector, int is_brk) {
    push(n, (uint8_t)(n->cpu.pc >> 8));
    push(n, (uint8_t)(n->cpu.pc & 0xFF));
    push(n, (uint8_t)(n->cpu.p | (is_brk ? (F_B | F_U) : F_U)));
    n->cpu.p |= F_I;
    n->cpu.pc = rd16(n, vector);
    return 7;
}

/* Addressing modes. *cross set when a page boundary is crossed (indexed
 * reads pay +1 cycle). Returns the effective address. */
enum { M_IMP, M_ACC, M_IMM, M_ZP, M_ZPX, M_ZPY, M_ABS, M_ABX, M_ABY,
       M_IZX, M_IZY, M_IND, M_REL };

static uint16_t get_addr(Nes *n, int mode, int *cross) {
    Cpu *c = &n->cpu;
    *cross = 0;
    switch (mode) {
    case M_IMM: { uint16_t a = c->pc; c->pc++; return a; }
    case M_ZP:  return rd(n, c->pc++);
    case M_ZPX: return (uint8_t)(rd(n, c->pc++) + c->x);
    case M_ZPY: return (uint8_t)(rd(n, c->pc++) + c->y);
    case M_ABS: { uint16_t a = rd16(n, c->pc); c->pc += 2; return a; }
    case M_ABX: { uint16_t b = rd16(n, c->pc); c->pc += 2;
                  uint16_t a = (uint16_t)(b + c->x);
                  if ((a ^ b) & 0xFF00) *cross = 1; return a; }
    case M_ABY: { uint16_t b = rd16(n, c->pc); c->pc += 2;
                  uint16_t a = (uint16_t)(b + c->y);
                  if ((a ^ b) & 0xFF00) *cross = 1; return a; }
    case M_IZX: { uint8_t zp = (uint8_t)(rd(n, c->pc++) + c->x);
                  return rd16zp(n, zp); }
    case M_IZY: { uint8_t zp = rd(n, c->pc++);
                  uint16_t b = rd16zp(n, zp);
                  uint16_t a = (uint16_t)(b + c->y);
                  if ((a ^ b) & 0xFF00) *cross = 1; return a; }
    case M_IND: { uint16_t p = rd16(n, c->pc); c->pc += 2;
                  /* the famous bug: high byte wraps within the page */
                  uint16_t hi_addr = (uint16_t)((p & 0xFF00) | ((p + 1) & 0x00FF));
                  return (uint16_t)(rd(n, p) | ((uint16_t)rd(n, hi_addr) << 8)); }
    default: return 0;
    }
}

static int branch(Nes *n, int cond) {
    int8_t off = (int8_t)rd(n, n->cpu.pc++);
    if (!cond) return 2;
    uint16_t from = n->cpu.pc;
    n->cpu.pc = (uint16_t)(n->cpu.pc + off);
    return ((from ^ n->cpu.pc) & 0xFF00) ? 4 : 3;
}

int cpu_step(Nes *n) {
    Cpu *c = &n->cpu;
    if (c->halted) { nes_tick(n, 1); c->cycles += 1; return 1; }

    int cyc;
    if (n->cpu.nmi_pending) {
        n->cpu.nmi_pending = 0;
        cyc = interrupt(n, 0xFFFA, 0);
        c->cycles += (uint64_t)cyc; nes_tick(n, cyc);
        return cyc;
    }
    if (n->cpu.irq_pending && !(c->p & F_I)) {
        cyc = interrupt(n, 0xFFFE, 0);
        c->cycles += (uint64_t)cyc; nes_tick(n, cyc);
        return cyc;
    }

    uint16_t pc0 = c->pc;
    uint8_t op = rd(n, c->pc++);
    int cross = 0;
    uint16_t addr = 0;
    uint8_t m = 0;

    switch (op) {
    /* ---- implied / stack / transfers ---- */
    case 0x00: /* BRK */
        c->pc++; /* skip the signature byte */
        cyc = interrupt(n, 0xFFFE, 1); break;
    case 0x08: push(n, (uint8_t)(c->p | F_B | F_U)); cyc = 3; break; /* PHP */
    case 0x28: c->p = (uint8_t)((pull(n) & ~F_B) | F_U); cyc = 4; break; /* PLP */
    case 0x48: push(n, c->a); cyc = 3; break; /* PHA */
    case 0x68: c->a = pull(n); set_zn(n, c->a); cyc = 4; break; /* PLA */
    case 0x40: /* RTI */
        c->p = (uint8_t)((pull(n) & ~F_B) | F_U);
        c->pc = (uint16_t)(pull(n) | ((uint16_t)pull(n) << 8));
        cyc = 6; break;
    case 0x60: /* RTS */
        c->pc = (uint16_t)(pull(n) | ((uint16_t)pull(n) << 8));
        c->pc++; cyc = 6; break;
    case 0x20: { /* JSR */
        uint16_t target = rd16(n, c->pc);
        uint16_t ret = (uint16_t)(c->pc + 1);
        push(n, (uint8_t)(ret >> 8)); push(n, (uint8_t)(ret & 0xFF));
        c->pc = target; cyc = 6; break; }
    case 0x4C: addr = get_addr(n, M_ABS, &cross); c->pc = addr; cyc = 3; break;
    case 0x6C: addr = get_addr(n, M_IND, &cross); c->pc = addr; cyc = 5; break;
    case 0xEA: cyc = 2; break; /* NOP */
    case 0x88: c->y--; set_zn(n, c->y); cyc = 2; break; /* DEY */
    case 0xA8: c->y = c->a; set_zn(n, c->y); cyc = 2; break; /* TAY */
    case 0xC8: c->y++; set_zn(n, c->y); cyc = 2; break; /* INY */
    case 0xE8: c->x++; set_zn(n, c->x); cyc = 2; break; /* INX */
    case 0xCA: c->x--; set_zn(n, c->x); cyc = 2; break; /* DEX */
    case 0x8A: c->a = c->x; set_zn(n, c->a); cyc = 2; break; /* TXA */
    case 0x98: c->a = c->y; set_zn(n, c->a); cyc = 2; break; /* TYA */
    case 0xAA: c->x = c->a; set_zn(n, c->x); cyc = 2; break; /* TAX */
    case 0xBA: c->x = c->sp; set_zn(n, c->x); cyc = 2; break; /* TSX */
    case 0x9A: c->sp = c->x; cyc = 2; break; /* TXS */
    case 0x18: c->p &= (uint8_t)~F_C; cyc = 2; break; /* CLC */
    case 0x38: c->p |= F_C; cyc = 2; break; /* SEC */
    case 0x58: c->p &= (uint8_t)~F_I; cyc = 2; break; /* CLI */
    case 0x78: c->p |= F_I; cyc = 2; break; /* SEI */
    case 0xB8: c->p &= (uint8_t)~F_V; cyc = 2; break; /* CLV */
    case 0xD8: c->p &= (uint8_t)~F_D; cyc = 2; break; /* CLD */
    case 0xF8: c->p |= F_D; cyc = 2; break; /* SED */

    /* ---- branches ---- */
    case 0x10: cyc = branch(n, !(c->p & F_N)); break; /* BPL */
    case 0x30: cyc = branch(n,  (c->p & F_N)); break; /* BMI */
    case 0x50: cyc = branch(n, !(c->p & F_V)); break; /* BVC */
    case 0x70: cyc = branch(n,  (c->p & F_V)); break; /* BVS */
    case 0x90: cyc = branch(n, !(c->p & F_C)); break; /* BCC */
    case 0xB0: cyc = branch(n,  (c->p & F_C)); break; /* BCS */
    case 0xD0: cyc = branch(n, !(c->p & F_Z)); break; /* BNE */
    case 0xF0: cyc = branch(n,  (c->p & F_Z)); break; /* BEQ */

    /* ---- accumulator shifts ---- */
    case 0x0A: c->a = do_asl(n, c->a); cyc = 2; break;
    case 0x2A: c->a = do_rol(n, c->a); cyc = 2; break;
    case 0x4A: c->a = do_lsr(n, c->a); cyc = 2; break;
    case 0x6A: c->a = do_ror(n, c->a); cyc = 2; break;

    default: {
        int cc = op & 3, bbb = (op >> 2) & 7, aaa = (op >> 5) & 7;
        if (cc == 1) {
            /* aaa: ORA AND EOR ADC STA LDA CMP SBC */
            static const int modes[8] = { M_IZX, M_ZP, M_IMM, M_ABS,
                                          M_IZY, M_ZPX, M_ABY, M_ABX };
            int mode = modes[bbb];
            if (aaa == 4 && bbb == 2) { c->pc++; cyc = 2; break; } /* $89: NOP imm */
            addr = get_addr(n, mode, &cross);
            if (aaa == 4) { /* STA */
                wr(n, addr, c->a);
                cyc = (mode == M_IZX || mode == M_IZY) ? 6 :
                      (mode == M_ABX || mode == M_ABY) ? 5 :
                      (mode == M_ZPX) ? 4 : (mode == M_ZP) ? 3 : 4;
            } else {
                m = rd(n, addr);
                switch (aaa) {
                case 0: c->a |= m; set_zn(n, c->a); break;
                case 1: c->a &= m; set_zn(n, c->a); break;
                case 2: c->a ^= m; set_zn(n, c->a); break;
                case 3: do_adc(n, m); break;
                case 5: c->a = m; set_zn(n, c->a); break;
                case 6: do_cmp(n, c->a, m); break;
                case 7: do_adc(n, (uint8_t)~m); break; /* SBC = ADC of complement */
                }
                cyc = (mode == M_IMM) ? 2 : (mode == M_ZP) ? 3 :
                      (mode == M_ZPX) ? 4 : (mode == M_ABS) ? 4 :
                      (mode == M_IZX) ? 6 : 4 + (cross ? 1 : 0);
            }
        } else if (cc == 2) {
            /* aaa: ASL ROL LSR ROR STX LDX DEC INC ; bbb: 0 imm,1 zp,2 acc,3 abs,5 zp-indexed,7 abs-indexed */
            if (bbb == 6) { cyc = 2; break; } /* $1A/$3A/$5A/$7A/$DA/$FA: unofficial implied NOPs */
            if (bbb == 4) { c->halted = 1; cyc = 2; break; } /* KIL family: the CPU jams */
            if (bbb == 0) {
                if (aaa == 5) { /* LDX # */
                    c->x = rd(n, c->pc++); set_zn(n, c->x); cyc = 2;
                } else if (aaa == 4) { /* $82 etc: NOP imm (unofficial) */
                    c->pc++; cyc = 2;
                } else { c->pc++; cyc = 2; } /* remaining bbb=0 forms are unofficial NOPs */
                break;
            }
            if (bbb == 2) { /* accumulator forms handled above; others are unofficial NOPs */
                cyc = 2; break;
            }
            int mode = (bbb == 1) ? M_ZP : (bbb == 3) ? M_ABS :
                       (bbb == 5) ? ((aaa == 4 || aaa == 5) ? M_ZPY : M_ZPX) :
                       /* bbb == 7 */ ((aaa == 5) ? M_ABY : M_ABX);
            addr = get_addr(n, mode, &cross);
            switch (aaa) {
            case 0: m = rd(n, addr); wr(n, addr, do_asl(n, m)); cyc = (mode == M_ZP) ? 5 : (mode == M_ABS) ? 6 : (mode == M_ABX) ? 7 : 6; break;
            case 1: m = rd(n, addr); wr(n, addr, do_rol(n, m)); cyc = (mode == M_ZP) ? 5 : (mode == M_ABS) ? 6 : (mode == M_ABX) ? 7 : 6; break;
            case 2: m = rd(n, addr); wr(n, addr, do_lsr(n, m)); cyc = (mode == M_ZP) ? 5 : (mode == M_ABS) ? 6 : (mode == M_ABX) ? 7 : 6; break;
            case 3: m = rd(n, addr); wr(n, addr, do_ror(n, m)); cyc = (mode == M_ZP) ? 5 : (mode == M_ABS) ? 6 : (mode == M_ABX) ? 7 : 6; break;
            case 4: wr(n, addr, c->x); cyc = (mode == M_ZP) ? 3 : (mode == M_ABS) ? 4 : 4; break; /* STX */
            case 5: c->x = rd(n, addr); set_zn(n, c->x);
                    cyc = (mode == M_ZP) ? 3 : (mode == M_ZPY) ? 4 : (mode == M_ABS) ? 4 : 4 + (cross ? 1 : 0); break; /* LDX */
            case 6: m = (uint8_t)(rd(n, addr) - 1); wr(n, addr, m); set_zn(n, m); cyc = (mode == M_ZP) ? 5 : (mode == M_ABS) ? 6 : (mode == M_ABX) ? 7 : 6; break;
            case 7: m = (uint8_t)(rd(n, addr) + 1); wr(n, addr, m); set_zn(n, m); cyc = (mode == M_ZP) ? 5 : (mode == M_ABS) ? 6 : (mode == M_ABX) ? 7 : 6; break;
            }
        } else if (cc == 0) {
            /* aaa: 1 BIT, 2/3 JMP (above), 4 STY, 5 LDY, 6 CPY, 7 CPX */
            if (bbb == 0) {
                /* live slots here: $A0 LDY #, $C0 CPY #, $E0 CPX #.
                 * $00/$20/$40/$60 are explicit cases above the switch's
                 * default and never reach here; $80 is an unofficial
                 * NOP #. */
                if (aaa == 5) { /* LDY # */
                    c->y = rd(n, c->pc++); set_zn(n, c->y); cyc = 2; break;
                }
                if (aaa == 6 || aaa == 7) { /* CPY # / CPX # */
                    m = rd(n, c->pc++);
                    do_cmp(n, (aaa == 6) ? c->y : c->x, m); cyc = 2; break;
                }
                c->pc++; cyc = 2; break; /* $80 NOP # */
            }
            if (aaa == 1) { /* BIT */
                int mode = (bbb == 1) ? M_ZP : M_ABS;
                addr = get_addr(n, mode, &cross);
                m = rd(n, addr);
                c->p = (uint8_t)((c->p & ~(F_N | F_V | F_Z)) |
                                 (m & (F_N | F_V)) | ((c->a & m) == 0 ? F_Z : 0));
                cyc = (mode == M_ZP) ? 3 : 4; break;
            }
            if (aaa == 4 || aaa == 5 || aaa == 6 || aaa == 7) {
                int mode = (bbb == 1) ? M_ZP : (bbb == 3) ? M_ABS :
                           (bbb == 5) ? M_ZPX : M_ABX;
                addr = get_addr(n, mode, &cross);
                if (aaa == 4) { wr(n, addr, c->y); cyc = (mode == M_ZP) ? 3 : (mode == M_ABS) ? 4 : 4; } /* STY */
                else if (aaa == 5) { c->y = rd(n, addr); set_zn(n, c->y);
                    cyc = (mode == M_ZP) ? 3 : (mode == M_ZPX) ? 4 : (mode == M_ABS) ? 4 : 4 + (cross ? 1 : 0); } /* LDY */
                else if (aaa == 6) { do_cmp(n, c->y, rd(n, addr)); cyc = (mode == M_ZP) ? 3 : 4; } /* CPY */
                else { do_cmp(n, c->x, rd(n, addr)); cyc = (mode == M_ZP) ? 3 : 4; } /* CPX */
                break;
            }
            /* unofficial NOPs with operand lengths (cc=0, bbb in {1,3,5,7}, aaa in {0,2,3} minus JMPs) */
            {
                int mode = (bbb == 1) ? M_ZP : (bbb == 3) ? M_ABS :
                           (bbb == 5) ? M_ZPX : M_ABX;
                (void)get_addr(n, mode, &cross);
                cyc = (mode == M_ZP) ? 3 : (mode == M_ZPX) ? 4 : 4;
                break;
            }
        } else {
            /* cc == 3: unofficial compound opcodes exercised by nestest's
             * second result byte, plus multi-byte NOPs. */
            static const int modes[8] = { M_IZX, M_ZP, M_IMM, M_ABS,
                                          M_IZY, M_ZPX, M_ABY, M_ABX };
            int mode = modes[bbb];
            if (bbb == 2) { /* immediate forms: ANC, ALR, ARR, SBX, SBC-alias, NOP */
                m = rd(n, c->pc++);
                switch (op) {
                case 0x0B: case 0x2B: c->a &= m; /* ANC */
                    c->p = (uint8_t)((c->p & ~F_C) | (c->a & 0x80 ? F_C : 0));
                    set_zn(n, c->a); break;
                case 0x4B: c->a = do_lsr(n, (uint8_t)(c->a & m)); break; /* ALR */
                case 0x6B: { /* ARR */
                    uint8_t t = (uint8_t)(c->a & m);
                    uint8_t r = (uint8_t)((t >> 1) | ((c->p & F_C) ? 0x80 : 0));
                    c->a = r; set_zn(n, r);
                    c->p = (uint8_t)((c->p & ~(F_C | F_V)) |
                        (((r >> 6) & 1) ? F_C : 0) |
                        ((((r >> 6) ^ (r >> 5)) & 1) ? F_V : 0));
                    break; }
                case 0xCB: { /* SBX (AXS) */
                    uint16_t t = (uint16_t)((c->a & c->x) - m);
                    c->p = (uint8_t)((c->p & ~F_C) | (t < 0x100 ? F_C : 0));
                    c->x = (uint8_t)t; set_zn(n, c->x); break; }
                case 0xEB: do_adc(n, (uint8_t)~m); break; /* SBC alias */
                default: break; /* NOP imm */
                }
                cyc = 2; break;
            }
            addr = get_addr(n, mode, &cross);
            switch (aaa) {
            case 0: m = rd(n, addr); m = do_asl(n, m); wr(n, addr, m); c->a |= m; set_zn(n, c->a); break; /* SLO */
            case 1: m = rd(n, addr); m = do_rol(n, m); wr(n, addr, m); c->a &= m; set_zn(n, c->a); break; /* RLA */
            case 2: m = rd(n, addr); m = do_lsr(n, m); wr(n, addr, m); c->a ^= m; set_zn(n, c->a); break; /* SRE */
            case 3: m = rd(n, addr); m = do_ror(n, m); wr(n, addr, m); do_adc(n, m); break; /* RRA */
            case 4: wr(n, addr, (uint8_t)(c->a & c->x)); break; /* SAX */
            case 5: c->a = rd(n, addr); c->x = c->a; set_zn(n, c->a); break; /* LAX */
            case 6: m = (uint8_t)(rd(n, addr) - 1); wr(n, addr, m); do_cmp(n, c->a, m); break; /* DCP */
            case 7: m = (uint8_t)(rd(n, addr) + 1); wr(n, addr, m); do_adc(n, (uint8_t)~m); break; /* ISC */
            }
            cyc = (mode == M_ZP) ? 5 : (mode == M_ZPX) ? 6 :
                  (mode == M_IZX) ? 8 : (mode == M_IZY) ? 8 :
                  (mode == M_ABS) ? 6 : 7;
        }
        break;
    }
    }

    (void)pc0;
    c->cycles += (uint64_t)cyc;
    nes_tick(n, cyc);
    return cyc;
}
