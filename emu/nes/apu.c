/* apu.c - 2A03 APU: two pulse channels, triangle, noise, and a minimal
 * DMC, with the documented frame counter, length counters, envelopes,
 * pulse sweep, and triangle linear counter.
 *
 * Simplifications (see README): the mixer uses the documented linear
 * approximation of the hardware's nonlinear DAC sum; DMC plays samples
 * but raises no IRQ and performs no CPU stall cycles; sweep and
 * envelope divider behavior follows the documented rules but is clocked
 * from the frame counter's quarter/half-frame events rather than being
 * independently cycle-derived.
 */
#include "nes.h"

static const uint8_t LEN_TABLE[32] = {
    10,254, 20,  2, 40,  4, 80,  6, 160,  8, 60, 10, 14, 12, 26, 14,
    12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30
};
static const uint16_t NOISE_PERIOD[16] = {
    4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068
};
static const uint16_t DMC_RATE[16] = {
    428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54
};
static const uint8_t DUTY_SEQ[4] = { 0x40, 0x60, 0x78, 0x9F }; /* bit patterns, step 0..7 via shift */

void apu_write(Nes *n, uint16_t addr, uint8_t val) {
    Apu *a = &n->apu;
    switch (addr) {
    case 0x4000: case 0x4004: {
        int ch = (addr >> 2) & 1;
        a->pulse_duty[ch] = val >> 6;
        a->pulse_halt[ch] = (val >> 5) & 1;
        a->pulse_const[ch] = (val >> 4) & 1;
        a->pulse_vol[ch] = val & 0x0F;
        break;
    }
    case 0x4001: case 0x4005: {
        int ch = (addr >> 2) & 1;
        a->pulse_sweep_en[ch] = (val >> 7) & 1;
        a->pulse_sweep_per[ch] = (val >> 4) & 7;
        a->pulse_sweep_neg[ch] = (val >> 3) & 1;
        a->pulse_sweep_shift[ch] = val & 7;
        a->pulse_sweep_div[ch] = 0;
        break;
    }
    case 0x4002: case 0x4006: {
        int ch = (addr >> 2) & 1;
        a->pulse_timer[ch] = (a->pulse_timer[ch] & 0x700) | val;
        break;
    }
    case 0x4003: case 0x4007: {
        int ch = (addr >> 2) & 1;
        a->pulse_timer[ch] = (a->pulse_timer[ch] & 0xFF) | ((uint16_t)(val & 7) << 8);
        if (a->pulse_enabled[ch]) a->pulse_len[ch] = LEN_TABLE[val >> 3];
        a->pulse_seq[ch] = 0;
        a->pulse_decay[ch] = 15;
        a->pulse_env_div[ch] = 0;
        break;
    }
    case 0x4008:
        a->tri_ctrl = val >> 7;
        a->tri_linear_reload = val & 0x7F;
        break;
    case 0x400A:
        a->tri_timer = (a->tri_timer & 0x700) | val;
        break;
    case 0x400B:
        a->tri_timer = (a->tri_timer & 0xFF) | ((uint16_t)(val & 7) << 8);
        if (a->tri_enabled) a->tri_len = LEN_TABLE[val >> 3];
        a->tri_reload_flag = 1;
        break;
    case 0x400C:
        a->noise_halt = (val >> 5) & 1;
        a->noise_const = (val >> 4) & 1;
        a->noise_vol = val & 0x0F;
        break;
    case 0x400E:
        a->noise_mode = (val >> 7) & 1;
        a->noise_period_sel = val & 0x0F;
        break;
    case 0x400F:
        if (a->noise_enabled) a->noise_len = LEN_TABLE[val >> 3];
        a->noise_decay = 15;
        a->noise_env_div = 0;
        break;
    case 0x4010:
        a->dmc_rate_sel = val & 0x0F;
        /* bit 7 (IRQ enable) intentionally not honored: no DMC IRQ */
        break;
    case 0x4011: a->dmc_output = val & 0x7F; break;
    case 0x4012: a->dmc_addr = (uint16_t)(0xC000 + val * 64); break;
    case 0x4013: a->dmc_len = (uint16_t)(val * 16 + 1); break;
    case 0x4015:
        a->pulse_enabled[0] = val & 1;
        a->pulse_enabled[1] = (val >> 1) & 1;
        a->tri_enabled = (val >> 2) & 1;
        a->noise_enabled = (val >> 3) & 1;
        if (!a->pulse_enabled[0]) a->pulse_len[0] = 0;
        if (!a->pulse_enabled[1]) a->pulse_len[1] = 0;
        if (!a->tri_enabled) a->tri_len = 0;
        if (!a->noise_enabled) a->noise_len = 0;
        a->dmc_enabled = (val >> 4) & 1;
        if (a->dmc_enabled) {
            if (a->dmc_bytes_left == 0) {
                a->dmc_cur_addr = a->dmc_addr;
                a->dmc_bytes_left = a->dmc_len;
            }
        } else a->dmc_bytes_left = 0;
        break;
    case 0x4017:
        a->frame_mode5 = (val >> 7) & 1;
        a->frame_irq_inhibit = (val >> 6) & 1;
        if (a->frame_irq_inhibit) { a->frame_irq = 0; n->cpu.irq_pending = 0; }
        a->frame_cnt = 0;
        break;
    }
}

uint8_t apu_status_read(Nes *n) {
    Apu *a = &n->apu;
    uint8_t r = 0;
    if (a->pulse_len[0] > 0) r |= 0x01;
    if (a->pulse_len[1] > 0) r |= 0x02;
    if (a->tri_len > 0) r |= 0x04;
    if (a->noise_len > 0) r |= 0x08;
    if (a->dmc_bytes_left > 0) r |= 0x10;
    if (a->frame_irq) r |= 0x40;
    a->frame_irq = 0;
    n->cpu.irq_pending = 0;
    return r;
}

static void clock_envelope(Nes *n) {
    Apu *a = &n->apu;
    for (int ch = 0; ch < 2; ch++) {
        if (a->pulse_const[ch]) continue;
        if (a->pulse_env_div[ch] == 0) {
            a->pulse_env_div[ch] = a->pulse_vol[ch];
            if (a->pulse_decay[ch] == 0) {
                if (a->pulse_halt[ch]) a->pulse_decay[ch] = 15;
            } else a->pulse_decay[ch]--;
        } else a->pulse_env_div[ch]--;
    }
    if (!a->noise_const) {
        if (a->noise_env_div == 0) {
            a->noise_env_div = a->noise_vol;
            if (a->noise_decay == 0) {
                if (a->noise_halt) a->noise_decay = 15;
            } else a->noise_decay--;
        } else a->noise_env_div--;
    }
    /* triangle linear counter */
    if (a->tri_reload_flag) a->tri_linear = a->tri_linear_reload;
    else if (a->tri_linear > 0) a->tri_linear--;
    if (!a->tri_ctrl) a->tri_reload_flag = 0;
}

static void clock_length_sweep(Nes *n) {
    Apu *a = &n->apu;
    for (int ch = 0; ch < 2; ch++) {
        if (!a->pulse_halt[ch] && a->pulse_len[ch] > 0) a->pulse_len[ch]--;
        if (a->pulse_sweep_en[ch] && a->pulse_sweep_shift[ch] > 0) {
            if (a->pulse_sweep_div[ch] == 0) {
                uint16_t change = (uint16_t)(a->pulse_timer[ch] >> a->pulse_sweep_shift[ch]);
                uint16_t target;
                if (a->pulse_sweep_neg[ch])
                    target = (uint16_t)(a->pulse_timer[ch] - change - (ch == 0 ? 1 : 0));
                else
                    target = (uint16_t)(a->pulse_timer[ch] + change);
                if (target <= 0x7FF && a->pulse_timer[ch] >= 8)
                    a->pulse_timer[ch] = target;
                a->pulse_sweep_div[ch] = a->pulse_sweep_per[ch];
            } else a->pulse_sweep_div[ch]--;
        }
    }
    if (!a->tri_ctrl && a->tri_len > 0) a->tri_len--;
    if (!a->noise_halt && a->noise_len > 0) a->noise_len--;
}

static int pulse_out(Nes *n, int ch) {
    Apu *a = &n->apu;
    if (a->pulse_len[ch] == 0 || a->pulse_timer[ch] < 8) return 0;
    uint16_t change = (uint16_t)(a->pulse_timer[ch] >> a->pulse_sweep_shift[ch]);
    if (!a->pulse_sweep_neg[ch] &&
        (uint32_t)a->pulse_timer[ch] + change > 0x7FF) return 0;
    int step = (a->pulse_seq[ch] >> 8) & 7; /* seq counts in timer units x256 */
    int on = (DUTY_SEQ[a->pulse_duty[ch]] >> (7 - step)) & 1;
    if (!on) return 0;
    return a->pulse_const[ch] ? a->pulse_vol[ch] : a->pulse_decay[ch];
}

static const uint8_t TRI_SEQ[32] = {
    15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0,
    0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15
};

void apu_tick(Nes *n) {
    Apu *a = &n->apu;

    /* channel timers (pulse/triangle/noise run at CPU or CPU/2 rates;
     * simplified: pulse and noise step every 2 ticks via their counters,
     * triangle every tick) */
    for (int ch = 0; ch < 2; ch++) {
        if (a->pulse_cnt[ch] == 0) {
            a->pulse_cnt[ch] = a->pulse_timer[ch];
            a->pulse_seq[ch] += 256;
        } else a->pulse_cnt[ch]--;
    }
    if (a->tri_len > 0 && a->tri_linear > 0) {
        if (a->tri_cnt == 0) {
            a->tri_cnt = a->tri_timer;
            a->tri_step = (a->tri_step + 1) & 31;
        } else a->tri_cnt--;
    }
    /* noise LFSR: step when its countdown expires; feedback taps bit 1
     * (mode 0) or bit 6 (mode 1), per the documented 15-bit register. */
    if (a->noise_cnt == 0) {
        a->noise_cnt = NOISE_PERIOD[a->noise_period_sel & 0x0F];
        uint16_t tap = a->noise_mode ? (uint16_t)((a->noise_lfsr >> 6) & 1)
                                     : (uint16_t)((a->noise_lfsr >> 1) & 1);
        uint16_t fb = (uint16_t)((a->noise_lfsr & 1) ^ tap);
        a->noise_lfsr = (uint16_t)((a->noise_lfsr >> 1) | (fb << 14));
    } else a->noise_cnt--;

    /* frame counter: 4-step sequence (5-step stretches the last step) */
    a->frame_cnt++;
    uint32_t fc = a->frame_cnt;
    if (fc == 7457) clock_envelope(n);
    else if (fc == 14913) { clock_envelope(n); clock_length_sweep(n); }
    else if (fc == 22371) clock_envelope(n);
    else if (fc == 29829 && !a->frame_mode5) {
        clock_envelope(n); clock_length_sweep(n);
        if (!a->frame_irq_inhibit) { a->frame_irq = 1; n->cpu.irq_pending = 1; }
    } else if (fc == 37281 && a->frame_mode5) {
        clock_envelope(n); clock_length_sweep(n);
        a->frame_cnt = 0;
    }
    if (!a->frame_mode5 && fc >= 29830) a->frame_cnt = 0;

    /* DMC playback (minimal: correct sample fetch and delta output at
     * the documented rates; no IRQ, no CPU stall cycles) */
    if (a->dmc_bytes_left > 0) {
        if (a->dmc_sample_buf == 0) {
            a->dmc_sample_buf = DMC_RATE[a->dmc_rate_sel & 0x0F];
            if (a->dmc_bits_left == 0) {
                a->dmc_shift = nes_read(n, a->dmc_cur_addr);
                a->dmc_cur_addr = (a->dmc_cur_addr == 0xFFFF)
                    ? 0x8000 : (uint16_t)(a->dmc_cur_addr + 1);
                a->dmc_bytes_left--;
                a->dmc_bits_left = 8;
            }
            if (a->dmc_bits_left > 0) {
                if (a->dmc_shift & 1) { if (a->dmc_output <= 125) a->dmc_output += 2; }
                else { if (a->dmc_output >= 2) a->dmc_output -= 2; }
                a->dmc_shift >>= 1;
                a->dmc_bits_left--;
            }
        } else a->dmc_sample_buf--;
    }

    /* mix + downsample to 44.1 kHz */
    int p1 = pulse_out(n, 0), p2 = pulse_out(n, 1);
    int tri = (a->tri_len > 0 && a->tri_linear > 0) ? TRI_SEQ[a->tri_step] : 0;
    int noi = 0;
    if (a->noise_len > 0 && (a->noise_lfsr & 1)) {
        noi = a->noise_const ? a->noise_vol : a->noise_decay;
    }
    double pulse = 0.00752 * (double)(p1 + p2);
    double tnd = 0.00851 * tri + 0.00494 * noi + 0.00335 * a->dmc_output;
    double out = pulse + tnd;
    if (out > 1.0) out = 1.0;
    a->sample_phase += 1.0;
    const double cycles_per_sample = (double)NES_CPU_HZ / (double)NES_AUDIO_RATE;
    if (a->sample_phase >= cycles_per_sample) {
        a->sample_phase -= cycles_per_sample;
        if (a->audio_count < 4096) {
            int16_t s = (int16_t)(out * 28000.0);
            a->audio_buf[a->audio_count * 2] = s;
            a->audio_buf[a->audio_count * 2 + 1] = s;
            a->audio_count++;
        }
    }
}
