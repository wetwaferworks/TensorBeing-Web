/* Bolt PCHIE (C port) - the Tensor Beings live session. See pchie_c/being_session.h.
 * MIT License, (c) 2026 Jaydee Wetwork / Wet Wafer Works. */
#define _FILE_OFFSET_BITS 64
#if !defined(_WIN32) && !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif
#include "pchie_c/being_session.h"
#include "pchie_c/sha256.h"
#include <errno.h>
#include <stdlib.h>
#include <string.h>
#if defined(_WIN32)
#include <direct.h>
#include <windows.h>
#else
#include <sys/stat.h>
#endif

static const char DEFAULT_PERSONA[] = "You are a small, friendly Tensor Being. Reply in one short sentence.";
static const char SITTING_FILE[] = "sitting.pchie";

/* ---- small file helpers ---- */
static bool path_join(char *out, size_t cap, const char *dir, const char *name) {
    const int n = snprintf(out, cap, "%s/%s", dir, name);
    return n > 0 && (size_t)n < cap;
}

static void make_dir(const char *d) {
#if defined(_WIN32)
    (void)_mkdir(d);
#else
    (void)mkdir(d, 0700);
#endif
}

static bool replace_file(const char *tmp, const char *path) {
#if defined(_WIN32)
    /* Windows rename() will not replace an existing file. */
    return MoveFileExA(tmp, path, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) != 0;
#else
    return rename(tmp, path) == 0;
#endif
}

/* Whole small file into a NUL-terminated buffer; NULL if missing or over cap. */
static char *read_small(const char *path, size_t cap, size_t *len_out, bool *missing) {
    *missing = false;
    FILE *f = fopen(path, "rb");
    if (!f) {
        *missing = true;
        return NULL;
    }
    char *buf = malloc(cap + 1);
    if (!buf) {
        fclose(f);
        return NULL;
    }
    size_t n = fread(buf, 1, cap + 1, f);
    const bool bad = ferror(f) || n > cap;
    fclose(f);
    if (bad) {
        free(buf);
        return NULL;
    }
    buf[n] = '\0';
    *len_out = n;
    return buf;
}

static int hexval(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}
/* Lower-case hex only, exactly 2n characters. */
static bool parse_hex(const char *s, size_t nbytes, uint8_t *out) {
    for (size_t i = 0; i < nbytes; ++i) {
        const int hi = hexval(s[2 * i]), lo = hi < 0 ? -1 : hexval(s[2 * i + 1]);
        if (hi < 0 || lo < 0) return false;
        out[i] = (uint8_t)(hi << 4 | lo);
    }
    return true;
}

static void sitting_text(char *out, size_t cap, uint64_t sitting, const uint8_t head[32], size_t records) {
    char hx[65];
    pchie_being_hex(head, 32, hx);
    snprintf(out, cap, "PCHIE-SITTING 1\nsitting %llu\nhead %s\nrecords %llu\nEND\n", (unsigned long long)sitting, hx,
             (unsigned long long)records);
}

/* sitting.pchie: present or not; when present it must be byte-for-byte canonical. */
static bool read_sitting(const char *dir, bool *present, uint64_t *sitting, uint8_t head[32], size_t *records,
                         pchie_err *err) {
    char path[1100];
    *present = false;
    if (!path_join(path, sizeof path, dir, SITTING_FILE)) {
        if (err) pchie_err_set(err, "being session: self folder path too long");
        return false;
    }
    size_t len = 0;
    bool missing = false;
    char *buf = read_small(path, 512, &len, &missing);
    if (!buf) {
        if (missing) return true;
        if (err) pchie_err_set(err, "being session: %s could not be read", path);
        return false;
    }
    unsigned long long sn = 0, rc = 0;
    char hx[65] = {0};
    const bool parsed = sscanf(buf, "PCHIE-SITTING 1 sitting %llu head %64s records %llu", &sn, hx, &rc) == 3 &&
                        strlen(hx) == 64 && parse_hex(hx, 32, head) && sn >= 1;
    bool canonical = false;
    if (parsed) {
        char again[256];
        sitting_text(again, sizeof again, sn, head, (size_t)rc);
        canonical = strlen(again) == len && memcmp(again, buf, len) == 0;
    }
    free(buf);
    if (!canonical) {
        if (err) pchie_err_set(err, "being session: %s is not a canonical sitting record; refusing to link to it", path);
        return false;
    }
    *present = true;
    *sitting = sn;
    *records = (size_t)rc;
    return true;
}

static bool write_atomic_text(const char *path, const char *text, pchie_err *err) {
    char tmp[1200];
    if (snprintf(tmp, sizeof tmp, "%s.tmp", path) >= (int)sizeof tmp) {
        if (err) pchie_err_set(err, "being session: path too long");
        return false;
    }
    FILE *f = fopen(tmp, "wb");
    if (!f) {
        if (err) pchie_err_set(err, "being session: cannot write %s", tmp);
        return false;
    }
    const size_t n = strlen(text);
    bool ok = fwrite(text, 1, n, f) == n;
    ok = fclose(f) == 0 && ok;
    if (ok) ok = replace_file(tmp, path);
    if (!ok && err) pchie_err_set(err, "being session: could not replace %s", path);
    return ok;
}

static bool journal_path(const pchie_being_session *ps, uint64_t sitting, char *out, size_t cap) {
    char name[64];
    snprintf(name, sizeof name, "journal-sitting-%04llu.jsonl", (unsigned long long)sitting);
    return path_join(out, cap, ps->self_dir, name);
}

/* ---- replaying a journal file ---- */
static const char *find_last(const char *hay, const char *end, const char *needle) {
    const size_t nl = strlen(needle);
    const char *last = NULL;
    for (const char *p = hay; p + nl <= end; ++p)
        if (memcmp(p, needle, nl) == 0) last = p;
    return last;
}

static const char *find_in_line(const char *hay, const char *end, const char *needle) {
    const size_t nl = strlen(needle);
    for (const char *p = hay; p + nl <= end; ++p)
        if (memcmp(p, needle, nl) == 0) return p;
    return NULL;
}

/* Compare a JSON string in the line with the plain text it must decode to.
 * The writer escapes only quote, backslash, LF, CR, TAB and other control
 * characters (the latter as \u00xx); a \u escape above ASCII is therefore not
 * a line this writer can have produced. */
static bool json_string_matches(const char *p, const char *end, const char *expected) {
    size_t i = 0;
    while (p < end) {
        unsigned char c = (unsigned char)*p++;
        if (c == '"') return expected[i] == '\0';
        if (c == '\\') {
            if (p >= end) return false;
            const char esc = *p++;
            if (esc == '"' || esc == '\\') c = (unsigned char)esc;
            else if (esc == 'n') c = '\n';
            else if (esc == 'r') c = '\r';
            else if (esc == 't') c = '\t';
            else if (esc == 'u') {
                if (p + 4 > end) return false;
                unsigned int code = 0;
                for (int k = 0; k < 4; ++k) {
                    const int v = hexval(p[k]);
                    if (v < 0) return false;
                    code = code << 4 | (unsigned int)v;
                }
                p += 4;
                if (code > 0x7f) return false;
                c = (unsigned char)code;
            } else return false;
        } else if (c < 0x20) return false;
        if (expected[i] == '\0' || (unsigned char)expected[i] != c) return false;
        ++i;
    }
    return false;
}

/* The display fields of a journal line (seq, event, what) are not covered by
 * the chain hash, which is over kind and payload only. They are, however,
 * deterministic functions of the line's position and hashed payload, and the
 * line must end immediately after the payload field. Recomputing them here
 * makes an edit to any of them detectable without changing the journal
 * format, so journals written before this check still verify (B13 repair,
 * Dec 11, 2026; ported from bolt by Crew BN). */
static bool journal_line_display_matches(const char *line, const char *end, size_t seq, const pchie_being_rec *rec,
                                         const char *payload_close) {
    static const char SEQ_PREFIX[] = "{\"seq\":";
    if ((size_t)(end - line) < sizeof SEQ_PREFIX - 1 || memcmp(line, SEQ_PREFIX, sizeof SEQ_PREFIX - 1) != 0)
        return false;
    const char *p = line + sizeof SEQ_PREFIX - 1;
    if (p >= end || *p < '1' || *p > '9') return false;
    size_t stated = 0;
    while (p < end && *p >= '0' && *p <= '9') {
        const size_t digit = (size_t)(*p - '0');
        if (stated > (SIZE_MAX - digit) / 10) return false;
        stated = stated * 10 + digit;
        ++p;
    }
    if (stated != seq || p >= end || *p != ',') return false;

    const char *event_key = find_in_line(line, end, "\"event\":\"");
    if (!event_key) return false;
    const char *event = event_key + 9;
    const char *expected_event = pchie_being_event_name(rec);
    const size_t event_len = strlen(expected_event);
    if ((size_t)(end - event) <= event_len || memcmp(event, expected_event, event_len) != 0 || event[event_len] != '"')
        return false;

    const char *what_key = find_in_line(line, end, "\"what\":\"");
    if (!what_key) return false;
    char desc[2048];
    pchie_being_describe(rec, desc, sizeof desc);
    if (!json_string_matches(what_key + 8, end, desc)) return false;

    return payload_close && payload_close + 1 < end && payload_close[1] == '}' && payload_close + 2 == end;
}

static uint64_t get_u64be(const uint8_t *p) {
    uint64_t v = 0;
    for (int i = 0; i < 8; ++i) v = v << 8 | p[i];
    return v;
}

/* The model a self was built under (B13 repair, Dec 11, 2026; ported from
 * bolt by Crew BN): the previous sitting's journal seals a FEED_HEMI record
 * for every pack seated into a hemisphere, and that record carries the
 * pack's generation. When this session has itself seated a pack, loading a
 * self whose committed journal names a different generation for the same
 * side is refused here, before the pillars are linked: a self may not
 * silently change the model it belongs to. Only the committed prefix of
 * the previous journal is consulted (the first 'records' lines), the last
 * record for a side wins, and a side this session has not seated, or a
 * previous journal that names no pack, carries no binding: the legacy
 * surface stays exactly as open as it was. */
static bool check_previous_pack_identity(pchie_being_session *ps, const char *jp, size_t records, pchie_err *err) {
    size_t len = 0;
    bool missing = false;
    char *buf = read_small(jp, (size_t)256 << 20, &len, &missing);
    if (!buf) {
        if (err) pchie_err_set(err, "being session: cannot read %s, so its pack identity cannot be checked; refusing to link", jp);
        return false;
    }
    bool found[2] = {false, false};
    uint64_t previous[2] = {0, 0};
    bool ok = true;
    const char *line = buf;
    for (size_t at = 0; ok && at < records && *line; ++at) {
        const char *eol = strchr(line, '\n');
        const char *end = eol ? eol : line + strlen(line);
        const char *ph = find_in_line(line, end, "\"payload_hex\":\"");
        if (ph) {
            const char *hx = ph + 15;
            const char *q = (hx < end) ? memchr(hx, '"', (size_t)(end - hx)) : NULL;
            if (q && ((size_t)(q - hx)) % 2 == 0) {
                const size_t plen = (size_t)(q - hx) / 2;
                uint8_t *payload = plen ? malloc(plen) : NULL;
                if (plen && !payload) {
                    if (err) pchie_err_set(err, "being session: out of memory");
                    ok = false;
                    break;
                }
                if (plen && parse_hex(hx, plen, payload) && payload[0] == PCHIE_META_EV_FEED_HEMI) {
                    if (plen < 6) {
                        if (err) pchie_err_set(err, "being session: %s holds a malformed pack record; refusing to link", jp);
                        ok = false;
                    } else {
                        const int side = payload[1];
                        uint32_t source_len = 0;
                        for (int k = 0; k < 4; ++k) source_len = source_len << 8 | payload[2 + k];
                        const size_t gen_at = 6 + (size_t)source_len + 32;
                        if ((side != PCHIE_IV_LEFT && side != PCHIE_IV_RIGHT) || gen_at + 8 > plen) {
                            if (err) pchie_err_set(err, "being session: %s holds a malformed pack record; refusing to link", jp);
                            ok = false;
                        } else {
                            found[side] = true;
                            previous[side] = get_u64be(payload + gen_at);
                        }
                    }
                }
                free(payload);
            }
        }
        line = eol ? eol + 1 : end;
    }
    free(buf);
    if (!ok) return false;
    static const char *const SIDE_NAMES[2] = {"left", "right"};
    for (int side = 0; side < 2; ++side) {
        if (!found[side]) continue;
        const pchie_metacognate_pack_identity *current = pchie_metacognate_system_hemisphere_pack(&ps->sys, side);
        if (!current || !current->loaded) continue;
        if (current->generation != previous[side]) {
            if (err)
                pchie_err_set(err,
                              "being session: the self in %s was built under a different model for the %s hemisphere (generation "
                              "%016llx) than the pack now seated (generation %016llx); refusing to load it under a changed model",
                              ps->self_dir, SIDE_NAMES[side], (unsigned long long)previous[side],
                              (unsigned long long)current->generation);
            return false;
        }
    }
    return true;
}

bool pchie_being_journal_verify_file(const char *path, uint8_t head_out[32], size_t *records_out, pchie_err *err) {
    size_t len = 0;
    bool missing = false;
    char *buf = read_small(path, (size_t)256 << 20, &len, &missing);
    if (!buf) {
        if (err) pchie_err_set(err, "journal replay: cannot read %s", path ? path : "(null)");
        return false;
    }
    uint8_t h[32] = {0};
    size_t n = 0;
    bool ok = true;
    char *line = buf;
    while (ok && *line) {
        char *eol = strchr(line, '\n');
        char *end = eol ? eol : line + strlen(line);
        if (end == line) {
            line = eol ? eol + 1 : end;
            continue;
        }
        const char *k = strstr(line, "\"kind\":");
        const char *hd = strstr(line, "\"head\":\"");
        const char *ph = find_last(line, end, "\"payload_hex\":\"");
        ok = k && hd && ph && k < end && hd < end;
        unsigned long kind = 0;
        uint8_t claimed[32];
        if (ok) {
            char *ke = NULL;
            kind = strtoul(k + 7, &ke, 10);
            ok = ke != k + 7 && hd + 8 + 64 <= end && parse_hex(hd + 8, 32, claimed);
        }
        const char *hx = ok ? ph + 15 : NULL;
        const char *q = ok ? memchr(hx, '"', (size_t)(end - hx)) : NULL;
        ok = ok && q && ((size_t)(q - hx)) % 2 == 0;
        uint8_t *payload = NULL;
        size_t plen = 0;
        if (ok) {
            plen = (size_t)(q - hx) / 2;
            payload = malloc(plen ? plen : 1);
            ok = payload && parse_hex(hx, plen, payload);
        }
        if (ok) {
            const pchie_chain_record r = {(uint32_t)kind, payload, plen};
            uint8_t hdr[8];
            pchie_record_header(&r, hdr);
            pchie_sha256_ctx s;
            pchie_sha256_init(&s);
            pchie_sha256_update(&s, h, 32);
            pchie_sha256_update(&s, hdr, 8);
            if (plen) pchie_sha256_update(&s, payload, plen);
            pchie_sha256_final(&s, h);
            ++n;
            if (memcmp(h, claimed, 32) != 0) {
                if (err) pchie_err_set(err, "journal replay: record %zu of %s does not reach the head it states", n, path);
                free(payload);
                free(buf);
                return false;
            }
            const pchie_being_rec rec = {(uint32_t)kind, payload, plen, {0}};
            if (!journal_line_display_matches(line, end, n, &rec, q)) {
                if (err)
                    pchie_err_set(err, "journal replay: record %zu of %s does not match the display fields its payload requires", n,
                                  path);
                free(payload);
                free(buf);
                return false;
            }
        }
        free(payload);
        if (!ok) {
            if (err) pchie_err_set(err, "journal replay: line %zu of %s is not a journal record", n + 1, path);
            break;
        }
        line = eol ? eol + 1 : end;
    }
    free(buf);
    if (!ok) return false;
    if (head_out) memcpy(head_out, h, 32);
    if (records_out) *records_out = n;
    return true;
}

/* ---- the session ---- */
bool pchie_being_session_open(pchie_being_session *ps, pchie_rec_interpreter left, pchie_rec_interpreter right,
                            pchie_metacognate meta, int required_bits, pchie_err *err) {
    if (!ps) {
        if (err) pchie_err_set(err, "being session: no session");
        return false;
    }
    memset(ps, 0, sizeof *ps);
    if (!pchie_metacognate_system_init(&ps->sys, left, right, meta, err)) return false;
    if (!pchie_metacognate_system_require_pack_bits(&ps->sys, required_bits, err)) {
        pchie_metacognate_system_destroy(&ps->sys);
        return false;
    }
    /* The session must not move in memory after this: the observer keeps a pointer. */
    ps->sys.journal.observer = pchie_being_rec_log_observe;
    ps->sys.journal.observer_ctx = &ps->log;
    ps->open = true;
    return true;
}

bool pchie_being_session_seat(pchie_being_session *ps, const char *pack, FILE *progress, pchie_being_seating *out,
                            pchie_err *err) {
    return pchie_being_session_seat_ex(ps, pack, progress, NULL, out, err);
}

bool pchie_being_session_seat_ex(pchie_being_session *ps, const char *pack, FILE *progress, const pchie_being_seat_opts *opts,
                               pchie_being_seating *out, pchie_err *err) {
    if (!ps || !ps->open || ps->seated) {
        if (err) pchie_err_set(err, "being session: seat once, on an open session");
        return false;
    }
    pchie_being_seating local;
    if (!pchie_being_seat_all_ex(&ps->sys, pack, progress, opts, out ? out : &local, err)) return false;
    ps->seated = true;
    return true;
}

static bool read_state(pchie_being_session *ps) {
    pchie_being_state *st = &ps->shown;
    memset(st, 0, sizeof *st);
    st->sitting = ps->sitting;
    st->linked = ps->linked;
    st->prev_verified = ps->prev_verified;
    memcpy(st->prev_head, ps->prev_head, 32);
    const char *sv = NULL;
    int state = 0;
    /* Each read of a present entry is a journaled pillar act (0x73), inside the record. */
    if (pchie_pillars_get(ps->pp, PCHIE_PILLAR_MOOD, "valence", &sv, &state)) {
        st->has_valence = true;
        st->valence = atoi(sv);
        st->valence_decided = state == PCHIE_ENTRY_DECIDED;
    }
    if (pchie_pillars_get(ps->pp, PCHIE_PILLAR_MOOD, "arousal", &sv, &state)) {
        st->has_arousal = true;
        st->arousal = atoi(sv);
        st->arousal_decided = state == PCHIE_ENTRY_DECIDED;
    }
    for (size_t i = 0; i < PCHIE_EMOTION_COUNT; ++i)
        st->has_emotion[i] = pchie_pillars_emotion_get(ps->pp, pchie_pillars_emotion_name(i), &st->emotion[i]);
    st->memory_entries = pchie_pillars_count(ps->pp, PCHIE_PILLAR_MEMORY);
    pchie_metacognate_system_journal_head(&ps->sys, st->head);
    st->records = pchie_metacognate_system_journal_length(&ps->sys);
    return true;
}

bool pchie_being_session_write_journal(const pchie_being_session *ps, const char *path, pchie_err *err) {
    char tmp[1200];
    if (!ps || !path || snprintf(tmp, sizeof tmp, "%s.tmp", path) >= (int)sizeof tmp) {
        if (err) pchie_err_set(err, "being session: bad journal path");
        return false;
    }
    FILE *f = fopen(tmp, "wb");
    if (!f) {
        if (err) pchie_err_set(err, "being session: cannot write %s", tmp);
        return false;
    }
    bool ok = pchie_being_write_jsonl(f, &ps->log);
    ok = fclose(f) == 0 && ok;
    if (ok) ok = replace_file(tmp, path);
    if (!ok && err) pchie_err_set(err, "being session: could not write the journal %s", path);
    return ok;
}

bool pchie_being_session_refresh(pchie_being_session *ps, pchie_err *err) {
    if (!ps || !ps->open || !ps->self_home) {
        if (err) pchie_err_set(err, "being session: the self is not home");
        return false;
    }
    read_state(ps);
    if (!ps->self_dir[0]) return true;
    /* Stage the pillars as part of the commit this refresh makes, then the
     * journal file, then the sitting record that points at it. The pillar
     * staging lives here, not only in the turn (B13 repair, Dec 11, 2026;
     * ported from bolt by Crew BN): a pillar change made outside a turn
     * (an emotion write, the load's own proposals) used to be committed by
     * this refresh in the journal while the pillar FILES still held the
     * older bytes, so the committed generation did not recover the state
     * it named. A commit now stages every state file it names; the save is
     * journaled like every pillar act, so the record of the save is part
     * of the generation it commits. A turn stages the pillars itself
     * before it refreshes and marks the session, so the staging happens
     * once per commit either way. (This port has no checkpoint manifest
     * and no prev-gen retention: the sitting record is the commit, and it
     * must not name pillar state the files do not hold.) */
    if (!ps->pillars_staged) {
        if (!pchie_pillars_save(ps->pp, ps->self_dir, err)) return false;
        ps->pillars_staged = true;
    }
    char jp[1100], sp[1100], text[256];
    if (!journal_path(ps, ps->sitting, jp, sizeof jp) || !path_join(sp, sizeof sp, ps->self_dir, SITTING_FILE)) {
        if (err) pchie_err_set(err, "being session: self folder path too long");
        return false;
    }
    if (!pchie_being_session_write_journal(ps, jp, err)) return false;
    sitting_text(text, sizeof text, ps->sitting, ps->shown.head, ps->shown.records);
    const bool committed = write_atomic_text(sp, text, err);
    if (committed) ps->pillars_staged = false; /* this commit consumed the staging; the next one stages afresh */
    return committed;
}

bool pchie_being_session_load_self(pchie_being_session *ps, const char *self_dir, const char *persona, pchie_err *err) {
    if (!ps || !ps->open || ps->self_home) {
        if (err) pchie_err_set(err, "being session: bring the self home once, on an open session");
        return false;
    }
    if (self_dir && *self_dir) {
        if (strlen(self_dir) >= sizeof ps->self_dir - 64) {
            if (err) pchie_err_set(err, "being session: self folder path too long");
            return false;
        }
        snprintf(ps->self_dir, sizeof ps->self_dir, "%s", self_dir);
        make_dir(ps->self_dir);
    }
    ps->pp = pchie_pillars_new();
    if (!ps->pp) {
        if (err) pchie_err_set(err, "being session: out of memory");
        return false;
    }
    pchie_metacognate_system_attach_pillars(&ps->sys, ps->pp);
    ps->sitting = 1;
    if (ps->self_dir[0]) {
        bool present = false;
        uint64_t prev = 0;
        size_t prev_records = 0;
        uint8_t head[32];
        if (!read_sitting(ps->self_dir, &present, &prev, head, &prev_records, err)) return false;
        if (present) {
            char jp[1100];
            if (!journal_path(ps, prev, jp, sizeof jp)) {
                if (err) pchie_err_set(err, "being session: self folder path too long");
                return false;
            }
            errno = 0;
            FILE *probe = fopen(jp, "rb");
            if (!probe && errno != ENOENT) {
                /* There but unreadable is not "missing": refuse rather than link unchecked. */
                if (err) pchie_err_set(err, "being session: cannot read %s, so the link to sitting %llu cannot be checked; refusing to link",
                                       jp, (unsigned long long)prev);
                return false;
            }
            if (!probe) {
                /* The previous journal is missing: the link can only be asserted. Say so in
                 * the chain itself, before the linked load names the claimed head (code review
                 * H2, Dec 7, 2026), so the link is never trusted silently. */
                if (!pchie_metacognate_system_note_unverified_link(&ps->sys, prev, head,
                                                                   "the previous sitting's journal file is missing, so this link is not replayed",
                                                                   err))
                    return false;
            } else {
                fclose(probe);
                uint8_t replay[32];
                size_t n = 0;
                if (!pchie_being_journal_verify_file(jp, replay, &n, err)) return false;
                if (n != prev_records || memcmp(replay, head, 32) != 0) {
                    if (err)
                        pchie_err_set(err, "being session: %s replays to %zu records and a different head than %s names; refusing to link",
                                      jp, n, SITTING_FILE);
                    return false;
                }
                ps->prev_verified = true;
                if (!check_previous_pack_identity(ps, jp, prev_records, err)) return false;
            }
            if (!pchie_pillars_load_linked(ps->pp, ps->self_dir, head, err)) return false;
            memcpy(ps->prev_head, head, 32);
            ps->linked = true;
            ps->sitting = prev + 1;
        } else if (!pchie_pillars_load(ps->pp, ps->self_dir, err)) {
            return false; /* a corrupt pillar fails closed; a missing one loads empty */
        }
    }
    const char *v = NULL;
    const char *voice = persona && *persona ? persona : DEFAULT_PERSONA;
    if (!pchie_pillars_get(ps->pp, PCHIE_PILLAR_PERSONALITY, "voice", &v, NULL)) {
        if (!pchie_pillars_propose(ps->pp, PCHIE_PILLAR_PERSONALITY, "voice", voice, err) ||
            !pchie_pillars_accept(ps->pp, PCHIE_PILLAR_PERSONALITY, "voice", err))
            return false;
    }
    /* Neutral and only PROPOSED, axis by axis: nothing has decided the being's mood. */
    int mv = 0;
    if (!pchie_pillars_mood_get(ps->pp, "valence", &mv) && !pchie_pillars_propose(ps->pp, PCHIE_PILLAR_MOOD, "valence", "0", err))
        return false;
    if (!pchie_pillars_mood_get(ps->pp, "arousal", &mv) && !pchie_pillars_propose(ps->pp, PCHIE_PILLAR_MOOD, "arousal", "0", err))
        return false;
    ps->self_home = true;
    return pchie_being_session_refresh(ps, err);
}

bool pchie_being_session_turn(pchie_being_session *ps, int side, const char *line, pchie_buf *reply, pchie_err *err) {
    if (!ps || !ps->open || !ps->self_home) {
        if (err) pchie_err_set(err, "being session: the self is not home");
        return false;
    }
    const size_t n = line ? strlen(line) : 0;
    if (n == 0 || n > PCHIE_BEING_LINE_CAP) {
        if (err) pchie_err_set(err, "being session: say 1 to %d bytes in one line", PCHIE_BEING_LINE_CAP);
        return false;
    }
    for (size_t i = 0; i < n; ++i)
        if ((unsigned char)line[i] < 0x20 || line[i] == 0x7f) {
            if (err) pchie_err_set(err, "being session: a line may not hold line breaks or other control characters");
            return false;
        }
    char told[PCHIE_BEING_LINE_CAP + 8];
    snprintf(told, sizeof told, "user: %s", line);
    if (!pchie_pillars_remember(ps->pp, told, NULL, 0, err)) return false;
    pchie_rec_reading rd;
    pchie_rec_reading_init(&rd);
    if (!pchie_metacognate_system_sample_pillar(&ps->sys, side, PCHIE_PILLAR_MEMORY, (size_t)-1, &rd, err)) {
        /* What was said stays said: keep the files in step with the sealed record. */
        pchie_rec_reading_free(&rd);
        pchie_err keep;
        pchie_err_clear(&keep);
        (void)pchie_being_session_refresh(ps, &keep);
        return false;
    }
    const char *text = pchie_buf_cstr(&rd.text);
    if (!text) text = "";
    const size_t tl = strlen(text);
    char *said = malloc(tl + 8);
    bool ok = said != NULL;
    if (ok) {
        memcpy(said, "being: ", 7);
        memcpy(said + 7, text, tl + 1);
        ok = pchie_pillars_remember(ps->pp, said, NULL, 0, err);
    } else if (err) {
        pchie_err_set(err, "being session: out of memory");
    }
    free(said);
    if (ok && reply) ok = pchie_buf_append(reply, text, tl);
    pchie_rec_reading_free(&rd);
    if (!ok) return false;
    if (ps->self_dir[0]) {
        if (!pchie_pillars_save(ps->pp, ps->self_dir, err)) return false;
        ps->pillars_staged = true; /* refresh must not stage them a second time for this commit */
    }
    ++ps->turns;
    return pchie_being_session_refresh(ps, err);
}

const pchie_being_state *pchie_being_session_shown(const pchie_being_session *ps) { return ps ? &ps->shown : NULL; }

bool pchie_being_session_verify(const pchie_being_session *ps) { return ps && ps->open && pchie_being_rec_log_matches(&ps->log, &ps->sys); }

void pchie_being_session_close(pchie_being_session *ps) {
    if (!ps || !ps->open) return;
    pchie_metacognate_system_destroy(&ps->sys);
    pchie_pillars_free(ps->pp);
    pchie_being_rec_log_free(&ps->log);
    ps->pp = NULL;
    ps->open = ps->seated = ps->self_home = false;
}

/* ---- showing the state ---- */
static const char *entry_state(bool has, bool decided) { return !has ? "unset" : decided ? "DECIDED" : "PROPOSED"; }

bool pchie_being_state_canonical(const pchie_being_state *st, pchie_buf *out) {
    char hx[65], ph[65];
    pchie_being_hex(st->head, 32, hx);
    pchie_being_hex(st->prev_head, 32, ph);
    bool ok = pchie_buf_printf(out, "BEING-STATE 1\nsitting %llu\nlinked %s %s verified %s\n",
                               (unsigned long long)st->sitting, st->linked ? "yes" : "no", st->linked ? ph : "-",
                               st->prev_verified ? "yes" : "no");
    if (st->has_valence) ok = ok && pchie_buf_printf(out, "mood valence %d %s\n", st->valence, entry_state(true, st->valence_decided));
    else ok = ok && pchie_buf_append_str(out, "mood valence unset\n");
    if (st->has_arousal) ok = ok && pchie_buf_printf(out, "mood arousal %d %s\n", st->arousal, entry_state(true, st->arousal_decided));
    else ok = ok && pchie_buf_append_str(out, "mood arousal unset\n");
    size_t set = 0;
    for (size_t i = 0; i < PCHIE_EMOTION_COUNT; ++i)
        if (st->has_emotion[i]) {
            ++set;
            ok = ok && pchie_buf_printf(out, "emotion %s %u\n", pchie_pillars_emotion_name(i), (unsigned)st->emotion[i]);
        }
    if (!set) ok = ok && pchie_buf_append_str(out, "emotion none set\n");
    ok = ok && pchie_buf_printf(out, "memory %zu\nneeds %s\njournal %zu %s\n", st->memory_entries, PCHIE_BEING_NEEDS_TODO,
                                st->records, hx);
    return ok;
}

void pchie_being_state_print(const pchie_being_state *st, FILE *f) {
    char hx[65];
    pchie_being_hex(st->head, 32, hx);
    fprintf(f, "  ---- state, read from the seat's pillars (sitting %llu) ----\n", (unsigned long long)st->sitting);
    if (!st->has_valence && !st->has_arousal) fprintf(f, "  mood     unset\n");
    else if (st->valence == 0 && st->arousal == 0 && !st->valence_decided && !st->arousal_decided)
        fprintf(f, "  mood     Neutral, undecided (valence 0 and arousal 0, proposed, not decided)\n");
    else
        fprintf(f, "  mood     valence %d (%s), arousal %d (%s)\n", st->valence, entry_state(st->has_valence, st->valence_decided),
                st->arousal, entry_state(st->has_arousal, st->arousal_decided));
    size_t set = 0;
    for (size_t i = 0; i < PCHIE_EMOTION_COUNT; ++i)
        if (st->has_emotion[i]) {
            if (!set) fprintf(f, "  emotion ");
            fprintf(f, " %s %u;", pchie_pillars_emotion_name(i), (unsigned)st->emotion[i]);
            ++set;
        }
    if (set) fprintf(f, "\n");
    else fprintf(f, "  emotion  all %d categories not set (nothing derives them yet)\n", PCHIE_EMOTION_COUNT);
    fprintf(f, "  needs    %s\n", PCHIE_BEING_NEEDS_TODO);
    fprintf(f, "  memory   %zu entries\n", st->memory_entries);
    if (st->linked) {
        char ph[65];
        pchie_being_hex(st->prev_head, 32, ph);
        fprintf(f, "  linked   to sitting %llu, head %.16s... (%s)\n", (unsigned long long)(st->sitting - 1), ph,
                st->prev_verified ? "its journal file recomputes to it" : "its journal file is missing, so the link is unchecked and sealed as unverified");
    }
    fprintf(f, "  journal  %zu records, head %s\n", st->records, hx);
}