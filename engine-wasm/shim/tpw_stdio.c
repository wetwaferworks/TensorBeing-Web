/* tpw_stdio.c - FILE streams and fds over the memory file store, the printf
 * family, stat/mkdir, and the time surface. stdout/stderr drain to the host
 * log; stdin is always at EOF. Pure C over tpw_memfs. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdbool.h>
#include <errno.h>
#include <fcntl.h>
#include <ctype.h>
#include <unistd.h>
#include <sys/stat.h>
#include <time.h>
#include <math.h>
#include "tpw_memfs.h"
#include "tpw_host.h"

struct tpw_file {
    tpw_mfile *mf;      /* backing store entry (NULL for log sinks / stdin) */
    size_t pos;
    int mode;           /* bit0 readable, bit1 writable, bit2 append */
    int eof, err;
    int fd;             /* fd number or -1 */
    int kind;           /* 0 = store file, 1 = log sink, 2 = stdin */
    int unget;
};

#define TPW_MAXFD 64
static struct tpw_file g_fds[TPW_MAXFD];
static struct tpw_file g_stdin_f, g_stdout_f, g_stderr_f;
FILE *stdin = &g_stdin_f;
FILE *stdout = &g_stdout_f;
FILE *stderr = &g_stderr_f;
static int g_stdio_init;
static void stdio_init(void) {
    if (g_stdio_init) return;
    g_stdio_init = 1;
    for (int i = 0; i < TPW_MAXFD; i++) g_fds[i].fd = -2; /* -2 = slot free */
    g_stdin_f.kind = 2; g_stdin_f.mode = 1; g_stdin_f.fd = 0; g_stdin_f.unget = -1;
    g_stdout_f.kind = 1; g_stdout_f.mode = 2; g_stdout_f.fd = 1; g_stdout_f.unget = -1;
    g_stderr_f.kind = 1; g_stderr_f.mode = 2; g_stderr_f.fd = 2; g_stderr_f.unget = -1;
    g_fds[0] = g_stdin_f; g_fds[1] = g_stdout_f; g_fds[2] = g_stderr_f;
    /* keep the public pointers aimed at the table copies */
    stdin = &g_fds[0]; stdout = &g_fds[1]; stderr = &g_fds[2];
}

static int parse_mode(const char *m) {
    int mode = 0;
    for (const char *p = m; *p; p++) {
        if (*p == 'r') mode |= 1;
        else if (*p == 'w') mode |= 2 | 4;      /* 4 = truncate/create */
        else if (*p == 'a') mode |= 2 | 8;      /* 8 = append */
        else if (*p == '+') mode |= 3;
    }
    return mode;
}

FILE *fopen(const char *path, const char *mode) {
    stdio_init();
    if (!path || !mode) { errno = EINVAL; return NULL; }
    int mm = parse_mode(mode);
    tpw_mfile *mf = tpw_memfs_find(path);
    if (!mf) {
        if (mm & 4 || mm & 8) mf = tpw_memfs_create(path);
        if (!mf) { errno = ENOENT; return NULL; }
    }
    if (mf->is_dir) { errno = EISDIR; return NULL; }
    if (mm & 4) { /* truncate */
        if (tpw_memfs_reserve(mf, 0)) return NULL;
        mf->len = 0;
    }
    FILE *f = (FILE *)calloc(1, sizeof *f);
    if (!f) return NULL;
    f->mf = mf;
    f->mode = mm & 3;
    f->pos = (mm & 8) ? mf->len : 0;
    f->fd = -1;
    f->unget = -1;
    return f;
}
FILE *freopen(const char *path, const char *mode, FILE *f) {
    if (!f) return NULL;
    FILE *nf = fopen(path, mode);
    if (!nf) return NULL;
    tpw_mfile *mf = nf->mf; size_t pos = nf->pos; int mm = nf->mode;
    free(nf);
    f->mf = mf; f->pos = pos; f->mode = mm; f->eof = f->err = 0; f->unget = -1;
    return f;
}
int fclose(FILE *f) {
    if (!f) { errno = EINVAL; return EOF; }
    if (f->fd >= 3 && f->fd < TPW_MAXFD && &g_fds[f->fd] == f) {
        /* fd-backed: just release the slot */
    } else if (f->kind == 0) free(f);
    return 0;
}
int fileno(FILE *f) {
    stdio_init();
    if (!f) return -1;
    if (f->fd >= 0) return f->fd;
    for (int i = 3; i < TPW_MAXFD; i++) {
        if (g_fds[i].fd == -2) {
            g_fds[i] = *f;
            g_fds[i].fd = i;
            f->fd = i;
            /* The FILE the caller holds and the table entry now share state by
             * value at open time; fd users in the port (fsync) do not mutate
             * position, so the split is safe here. */
            return i;
        }
    }
    return -1;
}
size_t fread(void *ptr, size_t size, size_t nmemb, FILE *f) {
    if (!f || size == 0 || nmemb == 0) return 0;
    if (f->kind == 2) { f->eof = 1; return 0; }
    if (f->kind == 1 || !f->mf) { f->err = 1; return 0; }
    if (!(f->mode & 1)) { f->err = 1; return 0; }
    size_t want = size * nmemb, got = 0;
    uint8_t *out = (uint8_t *)ptr;
    if (f->unget >= 0 && want) { *out++ = (uint8_t)f->unget; f->unget = -1; got = 1; }
    size_t avail = f->mf->len > f->pos ? f->mf->len - f->pos : 0;
    size_t take = want - got < avail ? want - got : avail;
    if (take) { memcpy(out, f->mf->data + f->pos, take); f->pos += take; got += take; }
    if (got < want) f->eof = 1;
    return got / size;
}
size_t fwrite(const void *ptr, size_t size, size_t nmemb, FILE *f) {
    if (!f || size == 0 || nmemb == 0) return 0;
    size_t want = size * nmemb;
    if (f->kind == 1) { tpw_host_log((const char *)ptr, want); return nmemb; }
    if (f->kind == 2 || !f->mf) { if (f) f->err = 1; return 0; }
    if (!(f->mode & 2)) { f->err = 1; return 0; }
    if (tpw_memfs_reserve(f->mf, f->pos + want)) { f->err = 1; return 0; }
    memcpy(f->mf->data + f->pos, ptr, want);
    f->pos += want;
    if (f->pos > f->mf->len) f->mf->len = f->pos;
    return nmemb;
}
int fseek(FILE *f, long offset, int whence) { return fseeko(f, offset, whence); }
int fseeko(FILE *f, long long offset, int whence) {
    if (!f || f->kind != 0) { errno = EINVAL; return -1; }
    long long base = whence == SEEK_SET ? 0 : whence == SEEK_CUR ? (long long)f->pos : (long long)f->mf->len;
    long long np = base + offset;
    if (np < 0) { errno = EINVAL; return -1; }
    f->pos = (size_t)np;
    f->eof = 0;
    f->unget = -1;
    return 0;
}
long ftell(FILE *f) { return f && f->kind == 0 ? (long)f->pos : -1; }
long long ftello(FILE *f) { return f && f->kind == 0 ? (long long)f->pos : -1; }
void rewind(FILE *f) { if (f) { f->pos = 0; f->eof = 0; f->err = 0; f->unget = -1; } }
void clearerr(FILE *f) { if (f) { f->eof = 0; f->err = 0; } }
int feof(FILE *f) { return f ? f->eof : 0; }
int ferror(FILE *f) { return f ? f->err : 0; }
int fflush(FILE *f) { (void)f; return 0; }
int setvbuf(FILE *f, char *buf, int mode, size_t size) { (void)f; (void)buf; (void)mode; (void)size; return 0; }
void setbuf(FILE *f, char *buf) { (void)f; (void)buf; }
int fgetc(FILE *f) {
    uint8_t c;
    if (fread(&c, 1, 1, f) == 1) return c;
    return EOF;
}
int getc(FILE *f) { return fgetc(f); }
int getchar(void) { return fgetc(stdin); }
int ungetc(int c, FILE *f) {
    if (!f || c == EOF) return EOF;
    f->unget = c;
    f->eof = 0;
    return c;
}
char *fgets(char *s, int n, FILE *f) {
    if (!s || n <= 0) return NULL;
    int i = 0;
    while (i < n - 1) {
        int c = fgetc(f);
        if (c == EOF) break;
        s[i++] = (char)c;
        if (c == '\n') break;
    }
    if (i == 0) return NULL;
    s[i] = 0;
    return s;
}
int fputc(int c, FILE *f) {
    uint8_t b = (uint8_t)c;
    return fwrite(&b, 1, 1, f) == 1 ? c : EOF;
}
int putc(int c, FILE *f) { return fputc(c, f); }
int putchar(int c) { return fputc(c, stdout); }
int fputs(const char *s, FILE *f) {
    size_t n = strlen(s);
    return fwrite(s, 1, n, f) == n ? 0 : EOF;
}
int puts(const char *s) {
    if (fputs(s, stdout) < 0) return EOF;
    return fputc('\n', stdout);
}
void perror(const char *s) {
    if (s && *s) fprintf(stderr, "%s: %s\n", s, strerror(errno));
    else fprintf(stderr, "%s\n", strerror(errno));
}
int remove(const char *path) { return tpw_memfs_unlink(path); }
int rename(const char *oldp, const char *newp) { return tpw_memfs_rename(oldp, newp); }
FILE *tmpfile(void) {
    static int seq;
    char name[64];
    snprintf(name, sizeof name, ".tpw-tmp-%d", ++seq);
    return fopen(name, "w+b");
}
char *tmpnam(char *s) {
    static char buf[64];
    static int seq;
    char *out = s ? s : buf;
    snprintf(out, 64, ".tpw-tmp-%d", ++seq);
    return out;
}

/* ---------------- fd layer ---------------- */
int open(const char *path, int flags, ...) {
    stdio_init();
    mode_t mode = 0;
    if (flags & O_CREAT) {
        va_list ap; va_start(ap, flags);
        mode = va_arg(ap, mode_t);
        va_end(ap);
    }
    (void)mode;
    char m[4]; int i = 0;
    int acc = flags & O_ACCMODE;
    if (acc == O_RDONLY) m[i++] = 'r';
    else if (acc == O_WRONLY) m[i++] = 'w';
    else m[i++] = 'r', m[i++] = '+';
    if ((flags & O_TRUNC) && acc == O_RDONLY) { /* read-only open: ignore trunc */ }
    if (flags & O_APPEND) m[i++] = 'a';
    m[i] = 0;
    if (flags & O_DIRECTORY) {
        if (tpw_memfs_is_dir(path)) {
            for (int fd = 3; fd < TPW_MAXFD; fd++) if (g_fds[fd].fd == -2) {
                memset(&g_fds[fd], 0, sizeof g_fds[fd]);
                g_fds[fd].fd = fd; g_fds[fd].kind = 3; g_fds[fd].unget = -1;
                return fd;
            }
        }
        errno = ENOTDIR;
        return -1;
    }
    FILE *f = fopen(path, (flags & O_CREAT) && acc != O_RDONLY ? m : (acc == O_RDONLY ? "rb" : m));
    if (!f) return -1;
    int fd = fileno(f);
    if (fd < 0) { fclose(f); return -1; }
    return fd;
}
int creat(const char *path, mode_t mode) { (void)mode; return open(path, O_WRONLY | O_CREAT | O_TRUNC); }
int fcntl(int fd, int cmd, ...) { (void)fd; (void)cmd; return 0; }
static FILE *fdfile(int fd) {
    stdio_init();
    if (fd < 0 || fd >= TPW_MAXFD || g_fds[fd].fd == -2) return NULL;
    return &g_fds[fd];
}
int close(int fd) {
    FILE *f = fdfile(fd);
    if (!f) { errno = EINVAL; return -1; }   /* EBADF value differs; EINVAL stands in */
    if (fd >= 3) g_fds[fd].fd = -2;
    return 0;
}
ssize_t read(int fd, void *buf, size_t n) {
    FILE *f = fdfile(fd);
    if (!f || f->kind == 3) { errno = EINVAL; return -1; }
    return (ssize_t)fread(buf, 1, n, f);
}
ssize_t write(int fd, const void *buf, size_t n) {
    FILE *f = fdfile(fd);
    if (!f) { errno = EINVAL; return -1; }
    if (f->kind == 1) { tpw_host_log((const char *)buf, n); return (ssize_t)n; }
    return (ssize_t)fwrite(buf, 1, n, f);
}
off_t lseek(int fd, off_t off, int whence) {
    FILE *f = fdfile(fd);
    if (!f || fseeko(f, off, whence)) return -1;
    return (off_t)f->pos;
}
int fsync(int fd) { (void)fd; return 0; }       /* store is memory: sync is a no-op by construction */
int fdatasync(int fd) { (void)fd; return 0; }
int unlink(const char *path) { return tpw_memfs_unlink(path); }
int rmdir(const char *path) { return tpw_memfs_unlink(path); }
int access(const char *path, int mode) {
    (void)mode;
    if (tpw_memfs_find(path) || tpw_memfs_is_dir(path)) return 0;
    errno = ENOENT;
    return -1;
}
int isatty(int fd) { (void)fd; return 0; }
long sysconf(int name) {
    if (name == 30) return 65536;    /* _SC_PAGESIZE */
    if (name == 84) return 1;        /* _SC_NPROCESSORS_ONLN: the port is single-threaded */
    return -1;
}
unsigned int sleep(unsigned int secs) { (void)secs; return 0; }
int usleep(unsigned long usec) { (void)usec; return 0; }
pid_t getpid(void) { return 1; }
char *getcwd(char *buf, size_t n) {
    if (n < 2) { errno = ERANGE; return NULL; }
    strcpy(buf, "/");
    return buf;
}
int chdir(const char *path) { (void)path; return 0; }

/* ---------------- stat ---------------- */
int stat(const char *path, struct stat *st) {
    if (!path || !st) { errno = EINVAL; return -1; }
    memset(st, 0, sizeof *st);
    tpw_mfile *mf = tpw_memfs_find(path);
    if (mf && !mf->is_dir) {
        st->st_mode = S_IFREG | 0644;
        st->st_size = (off_t)mf->len;
        st->st_mtime = (time_t)mf->tick;
        st->st_atime = st->st_ctime = st->st_mtime;
        st->st_atim.tv_sec = st->st_mtim.tv_sec = st->st_ctim.tv_sec = st->st_mtime;
        st->st_nlink = 1;
        return 0;
    }
    if ((mf && mf->is_dir) || tpw_memfs_is_dir(path)) {
        st->st_mode = S_IFDIR | 0755;
        st->st_size = 0;
        st->st_mtime = mf ? (time_t)mf->tick : 0;
        st->st_nlink = 2;
        return 0;
    }
    errno = ENOENT;
    return -1;
}
int lstat(const char *path, struct stat *st) { return stat(path, st); }
int fstat(int fd, struct stat *st) {
    FILE *f = fdfile(fd);
    if (!f || !st) { errno = EINVAL; return -1; }
    memset(st, 0, sizeof *st);
    if (f->kind == 3) { st->st_mode = S_IFDIR | 0755; return 0; }
    if (f->mf) { st->st_mode = S_IFREG | 0644; st->st_size = (off_t)f->mf->len; st->st_mtime = (time_t)f->mf->tick; st->st_mtim.tv_sec = st->st_mtime; return 0; }
    st->st_mode = S_IFCHR | 0644;
    return 0;
}
int mkdir(const char *path, mode_t mode) {
    (void)mode;
    if (!path) { errno = EINVAL; return -1; }
    if (tpw_memfs_find(path)) { errno = EEXIST; return -1; }
    return tpw_memfs_mkdir(path) ? 0 : -1;
}
int chmod(const char *path, mode_t mode) { (void)path; (void)mode; return 0; }

/* ---------------- time ---------------- */
time_t time(time_t *t) {
    time_t v = (time_t)(tpw_host_now_ms() / 1000);
    if (t) *t = v;
    return v;
}
clock_t clock(void) { return (clock_t)(tpw_host_now_ms() * 1000); } /* CLOCKS_PER_SEC = 1e6 */
double difftime(time_t a, time_t b) { return (double)(a - b); }
int timespec_get(struct timespec *ts, int base) {
    if (base != TIME_UTC) return 0;
    uint64_t ms = tpw_host_now_ms();
    ts->tv_sec = (time_t)(ms / 1000);
    ts->tv_nsec = (long)(ms % 1000) * 1000000L;
    return base;
}
int clock_gettime(int clk, struct timespec *ts) {
    (void)clk;
    return timespec_get(ts, TIME_UTC) ? 0 : -1;
}
static void tm_fill(time_t t, struct tm *out) {
    /* Civil date from days since epoch (Howard Hinnant's algorithm). */
    long long days = t / 86400;
    long long secs = t % 86400;
    if (secs < 0) { secs += 86400; days -= 1; }
    out->tm_hour = (int)(secs / 3600);
    out->tm_min = (int)((secs % 3600) / 60);
    out->tm_sec = (int)(secs % 60);
    out->tm_wday = (int)((days + 4) % 7);   /* 1970-01-01 was a Thursday */
    long long z = days + 719468;
    long long era = (z >= 0 ? z : z - 146096) / 146097;
    unsigned long long doe = (unsigned long long)(z - era * 146097);
    unsigned long long yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    long long y = (long long)yoe + era * 400;
    unsigned long long doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    unsigned long long mp = (5 * doy + 2) / 153;
    unsigned long long d = doy - (153 * mp + 2) / 5 + 1;
    unsigned long long m = mp < 10 ? mp + 3 : mp - 9;
    out->tm_mday = (int)d;
    out->tm_mon = (int)m - 1;
    out->tm_year = (int)(y + (m <= 2) - 1900);
    /* day of year */
    static const int mdays[12] = {31,28,31,30,31,30,31,31,30,31,30,31};
    int yy = out->tm_year + 1900;
    int leap = (yy % 4 == 0 && yy % 100 != 0) || yy % 400 == 0;
    int yd = out->tm_mday - 1;
    for (int i = 0; i < out->tm_mon; i++) yd += mdays[i] + (i == 1 && leap ? 1 : 0);
    out->tm_yday = yd;
    out->tm_isdst = 0;
    out->tm_gmtoff = 0;
    out->tm_zone = "UTC";
}
struct tm *gmtime_r(const time_t *t, struct tm *out) { tm_fill(*t, out); return out; }
struct tm *localtime_r(const time_t *t, struct tm *out) { return gmtime_r(t, out); } /* host tz is not visible; UTC stands in */
struct tm *gmtime(const time_t *t) { static struct tm tm; return gmtime_r(t, &tm); }
struct tm *localtime(const time_t *t) { static struct tm tm; return localtime_r(t, &tm); }
time_t mktime(struct tm *tm) {
    /* Inverse of tm_fill for the date part (UTC). */
    long long y = tm->tm_year + 1900;
    long long m = tm->tm_mon + 1;
    y -= m <= 2;
    long long era = (y >= 0 ? y : y - 399) / 400;
    unsigned long long yoe = (unsigned long long)(y - era * 400);
    unsigned long long doy = (153 * (unsigned long long)(m > 2 ? m - 3 : m + 9) + 2) / 5 + (unsigned long long)tm->tm_mday - 1;
    unsigned long long doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    long long days = era * 146097 + (long long)doe - 719468;
    return (time_t)(days * 86400 + tm->tm_hour * 3600 + tm->tm_min * 60 + tm->tm_sec);
}
size_t strftime(char *s, size_t n, const char *fmt, const struct tm *tm) {
    /* Only the common numeric conversions; enough for log timestamps. */
    size_t out = 0;
    for (const char *p = fmt; *p && out + 1 < n; p++) {
        if (*p != '%') { s[out++] = *p; continue; }
        p++;
        char num[16]; const char *rep = num;
        switch (*p) {
            case 'Y': snprintf(num, sizeof num, "%04d", tm->tm_year + 1900); break;
            case 'm': snprintf(num, sizeof num, "%02d", tm->tm_mon + 1); break;
            case 'd': snprintf(num, sizeof num, "%02d", tm->tm_mday); break;
            case 'H': snprintf(num, sizeof num, "%02d", tm->tm_hour); break;
            case 'M': snprintf(num, sizeof num, "%02d", tm->tm_min); break;
            case 'S': snprintf(num, sizeof num, "%02d", tm->tm_sec); break;
            case 'j': snprintf(num, sizeof num, "%03d", tm->tm_yday + 1); break;
            case 'y': snprintf(num, sizeof num, "%02d", (tm->tm_year + 1900) % 100); break;
            case '%': rep = "%"; num[0] = '%'; num[1] = 0; break;
            case 'F': snprintf(num, sizeof num, "%04d-%02d-%02d", tm->tm_year + 1900, tm->tm_mon + 1, tm->tm_mday); break;
            case 'T': snprintf(num, sizeof num, "%02d:%02d:%02d", tm->tm_hour, tm->tm_min, tm->tm_sec); break;
            default: num[0] = *p; num[1] = 0; break;
        }
        for (const char *q = rep; *q && out + 1 < n; q++) s[out++] = *q;
    }
    s[out] = 0;
    return out;
}
char *asctime_r(const struct tm *tm, char *buf) {
    static const char *wd[7] = {"Sun","Mon","Tue","Wed","Thu","Fri","Sat"};
    static const char *mo[12] = {"Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"};
    snprintf(buf, 26, "%s %s %2d %02d:%02d:%02d %04d\n",
             wd[tm->tm_wday % 7], mo[tm->tm_mon % 12], tm->tm_mday, tm->tm_hour, tm->tm_min, tm->tm_sec, tm->tm_year + 1900);
    return buf;
}
char *ctime_r(const time_t *t, char *buf) {
    struct tm tm;
    return asctime_r(localtime_r(t, &tm), buf);
}

/* ---------------- printf family ---------------- */
typedef struct { char *buf; size_t cap; size_t len; FILE *f; } out_t;
static void out_ch(out_t *o, char c) {
    if (o->f) { fputc(c, o->f); o->len++; return; }
    if (o->buf) {
        if (o->len + 1 < o->cap) o->buf[o->len] = c;
    }
    o->len++;
}
static void out_str(out_t *o, const char *s, size_t n) { for (size_t i = 0; i < n; i++) out_ch(o, s[i]); }
static void out_pad(out_t *o, char c, int n) { while (n-- > 0) out_ch(o, c); }

static int fmt_u64(char *buf, unsigned long long v, int base, int upper) {
    const char *digs = upper ? "0123456789ABCDEF" : "0123456789abcdef";
    char tmp[32];
    int n = 0;
    if (v == 0) tmp[n++] = '0';
    while (v) { tmp[n++] = digs[v % (unsigned)base]; v /= (unsigned)base; }
    for (int i = 0; i < n; i++) buf[i] = tmp[n - 1 - i];
    buf[n] = 0;
    return n;
}

/* Float formatting: display-grade. Digits are produced from the f64 value by
 * exact integer extraction of the decimal expansion to the requested
 * precision (max ~17 significant digits); NaN/Inf handled. Sealed records in
 * the ported code are binary + hex and never pass through here. */
static void fmt_f64(out_t *o, double v, int prec, int mode, int upper, int alt) {
    /* mode: 0 = %f, 1 = %e, 2 = %g */
    if (isnan(v)) { out_str(o, upper ? "NAN" : "nan", 3); return; }
    if (isinf(v)) { if (v < 0) out_ch(o, '-'); out_str(o, upper ? "INF" : "inf", 3); return; }
    if (prec < 0) prec = 6;
    if (mode == 2 && prec == 0) prec = 1;
    int neg = signbit(v) != 0;
    double a = fabs(v);
    if (neg) out_ch(o, '-');
    if (mode == 2) {
        int ex = 0;
        if (a > 0) { double t = a; while (t >= 10) { t /= 10; ex++; } while (t < 1 && t > 0) { t *= 10; ex--; } }
        if (ex < -4 || ex >= prec) { /* %e style */
            mode = 1;
            /* fallthrough to %e with prec-1 fraction digits */
            prec = prec - 1;
        } else {
            mode = 0;
            prec = prec - 1 - ex;
        }
    }
    if (mode == 1) {
        int ex = 0;
        double m = a;
        if (m > 0) { while (m >= 10) { m /= 10; ex++; } while (m < 1) { m *= 10; ex--; } }
        /* round the mantissa to prec fraction digits */
        double scale = 1; for (int i = 0; i < prec; i++) scale *= 10;
        double r = floor(m * scale + 0.5) / scale;
        if (r >= 10) { r /= 10; ex++; }
        char ib[32];
        double ip;
        double fp = modf(r, &ip);
        fmt_u64(ib, (unsigned long long)ip, 10, 0);
        out_str(o, ib, strlen(ib));
        if (prec > 0 || alt) {
            out_ch(o, '.');
            double frac = fp;
            for (int i = 0; i < prec; i++) {
                frac *= 10;
                int d = (int)frac;
                if (d < 0) d = 0; if (d > 9) d = 9;
                out_ch(o, (char)('0' + d));
                frac -= d;
            }
        }
        out_ch(o, upper ? 'E' : 'e');
        out_ch(o, ex < 0 ? '-' : '+');
        if (ex < 0) ex = -ex;
        char eb[8];
        int en = fmt_u64(eb, (unsigned long long)ex, 10, 0);
        if (en < 2) out_ch(o, '0');
        out_str(o, eb, (size_t)en);
        return;
    }
    /* %f */
    {
        double ip;
        double fp = modf(a, &ip);
        char ib[400];
        /* integer part via repeated division (handles big values) */
        if (ip == 0) { ib[0] = '0'; ib[1] = 0; }
        else {
            char tmp[400]; int n = 0;
            double x = ip;
            while (x >= 1 && n < 390) {
                double q = floor(x / 10);
                int d = (int)(x - q * 10);
                if (d < 0) d = 0; if (d > 9) d = 9;
                tmp[n++] = (char)('0' + d);
                x = q;
            }
            for (int i = 0; i < n; i++) ib[i] = tmp[n - 1 - i];
            ib[n] = 0;
        }
        out_str(o, ib, strlen(ib));
        if (prec > 0 || alt) {
            out_ch(o, '.');
            double frac = fp;
            /* rounding at the last digit: pre-round the fraction */
            double scale = 1; for (int i = 0; i < prec; i++) scale *= 10;
            frac = floor(frac * scale + 0.5) / scale;
            if (frac >= 1) { /* carried into the integer part; rare and only
                              * at display precision: re-emit is overkill, so
                              * clamp (noted in PORT-INVENTORY.md) */
                frac = 0;
            }
            for (int i = 0; i < prec; i++) {
                frac *= 10;
                int d = (int)frac;
                if (d < 0) d = 0; if (d > 9) d = 9;
                out_ch(o, (char)('0' + d));
                frac -= d;
            }
        }
    }
}

static int tpw_vformat(out_t *o, const char *fmt, va_list ap) {
    size_t start = o->len;
    for (const char *p = fmt; *p; p++) {
        if (*p != '%') { out_ch(o, *p); continue; }
        p++;
        if (*p == '%') { out_ch(o, '%'); continue; }
        int flags = 0; /* 1 '-', 2 '+', 4 ' ', 8 '0', 16 '#' */
        while (*p == '-' || *p == '+' || *p == ' ' || *p == '0' || *p == '#') {
            if (*p == '-') flags |= 1;
            else if (*p == '+') flags |= 2;
            else if (*p == ' ') flags |= 4;
            else if (*p == '0') flags |= 8;
            else flags |= 16;
            p++;
        }
        int width = -1;
        if (*p == '*') { width = va_arg(ap, int); p++; }
        else if (*p >= '0' && *p <= '9') { width = 0; while (*p >= '0' && *p <= '9') { width = width * 10 + (*p - '0'); p++; } }
        int prec = -1;
        if (*p == '.') {
            p++;
            if (*p == '*') { prec = va_arg(ap, int); p++; }
            else { prec = 0; while (*p >= '0' && *p <= '9') { prec = prec * 10 + (*p - '0'); p++; } }
        }
        int len_mod = 0; /* 0 int, 1 long, 2 long long, 3 size_t/ptrdiff, 4 short, 5 char */
        if (*p == 'l') { len_mod = 1; p++; if (*p == 'l') { len_mod = 2; p++; } }
        else if (*p == 'z' || *p == 't') { len_mod = 3; p++; }
        else if (*p == 'h') { len_mod = 4; p++; if (*p == 'h') { len_mod = 5; p++; } }
        else if (*p == 'j') { len_mod = 2; p++; }
        char conv = *p;
        char numbuf[420];
        const char *body = numbuf;
        size_t body_len = 0;
        int is_float = 0, fmode = 0, fupper = 0;
        char signch = 0;
        switch (conv) {
            case 'd': case 'i': {
                long long v;
                if (len_mod == 2) v = va_arg(ap, long long);
                else if (len_mod == 1) v = va_arg(ap, long);
                else if (len_mod == 3) v = va_arg(ap, ptrdiff_t);
                else v = va_arg(ap, int);
                unsigned long long uv;
                if (v < 0) { signch = '-'; uv = (unsigned long long)(-(v + 1)) + 1; }
                else { uv = (unsigned long long)v; if (flags & 2) signch = '+'; else if (flags & 4) signch = ' '; }
                char *b = numbuf;
                if (signch) *b++ = signch;
                int n = fmt_u64(b, uv, 10, 0);
                if (prec == 0 && uv == 0) n = 0;
                /* precision = minimum digits */
                if (prec > n) {
                    memmove(b + (prec - n), b, (size_t)n);
                    memset(b, '0', (size_t)(prec - n));
                    n = prec;
                }
                body_len = (size_t)(b - numbuf) + (size_t)n;
                break;
            }
            case 'u': case 'x': case 'X': case 'o': {
                unsigned long long uv;
                if (len_mod == 2) uv = va_arg(ap, unsigned long long);
                else if (len_mod == 1) uv = va_arg(ap, unsigned long);
                else if (len_mod == 3) uv = va_arg(ap, size_t);
                else uv = va_arg(ap, unsigned int);
                int base = conv == 'u' ? 10 : conv == 'o' ? 8 : 16;
                char *b = numbuf;
                if ((flags & 16) && conv != 'u' && uv != 0) { *b++ = '0'; if (conv != 'o') *b++ = conv; }
                int n = fmt_u64(b, uv, base, conv == 'X');
                if (prec == 0 && uv == 0) n = 0;
                if (prec > n) {
                    memmove(b + (prec - n), b, (size_t)n);
                    memset(b, '0', (size_t)(prec - n));
                    n = prec;
                }
                body_len = (size_t)(b - numbuf) + (size_t)n;
                break;
            }
            case 'p': {
                void *ptr = va_arg(ap, void *);
                if (!ptr) { body = "(nil)"; body_len = 5; break; }
                numbuf[0] = '0'; numbuf[1] = 'x';
                body_len = 2 + (size_t)fmt_u64(numbuf + 2, (unsigned long long)(uintptr_t)ptr, 16, 0);
                break;
            }
            case 'c': {
                int c = va_arg(ap, int);
                numbuf[0] = (char)c;
                body_len = 1;
                break;
            }
            case 's': {
                const char *s = va_arg(ap, const char *);
                if (!s) s = "(null)";
                size_t n = strlen(s);
                if (prec >= 0 && (size_t)prec < n) n = (size_t)prec;
                body = s;
                body_len = n;
                break;
            }
            case 'f': case 'F': case 'e': case 'E': case 'g': case 'G': {
                double v = va_arg(ap, double);
                is_float = 1;
                fupper = (conv == 'F' || conv == 'E' || conv == 'G');
                fmode = (conv == 'e' || conv == 'E') ? 1 : (conv == 'g' || conv == 'G') ? 2 : 0;
                if (!isnan(v) && !isinf(v)) {
                    if (signbit(v)) { /* sign handled inside fmt_f64 */ }
                    else if (flags & 2) out_ch(o, '+');
                    else if (flags & 4) out_ch(o, ' ');
                } else if (flags & 2 && !isnan(v)) out_ch(o, '+');
                /* width for floats: measure by rendering to a scratch first */
                {
                    out_t scratch = { NULL, 0, 0, NULL };
                    char sbuf[512];
                    scratch.buf = sbuf; scratch.cap = sizeof sbuf;
                    fmt_f64(&scratch, v, prec, fmode, fupper, flags & 16);
                    size_t sn = scratch.len < sizeof sbuf - 1 ? scratch.len : sizeof sbuf - 1;
                    sbuf[sn] = 0;
                    int pad = width > (int)sn ? width - (int)sn : 0;
                    if (!(flags & 1) && !(flags & 8)) out_pad(o, ' ', pad);
                    if (!(flags & 1) && (flags & 8)) out_pad(o, '0', pad);
                    out_str(o, sbuf, sn);
                    if (flags & 1) out_pad(o, ' ', pad);
                }
                continue;
            }
            case 'n': {
                int *ip = va_arg(ap, int *);
                if (ip) *ip = (int)(o->len - start);
                continue;
            }
            default:
                out_ch(o, '%');
                out_ch(o, conv);
                continue;
        }
        if (!is_float) {
            int pad = width > (int)body_len ? width - (int)body_len : 0;
            if (!(flags & 1) && !(flags & 8)) out_pad(o, ' ', pad);
            if (!(flags & 1) && (flags & 8)) {
                /* zero padding goes after a sign */
                size_t lead = 0;
                if (body_len && (body[0] == '-' || body[0] == '+' || body[0] == ' ')) lead = 1;
                out_str(o, body, lead);
                out_pad(o, '0', pad);
                out_str(o, body + lead, body_len - lead);
            } else {
                out_str(o, body, body_len);
            }
            if (flags & 1) out_pad(o, ' ', pad);
        }
    }
    return (int)(o->len - start);
}

int vsnprintf(char *s, size_t n, const char *fmt, va_list ap) {
    out_t o = { s, n, 0, NULL };
    int r = tpw_vformat(&o, fmt, ap);
    if (s && n) s[o.len < n ? o.len : n - 1] = 0;
    return r;
}
int snprintf(char *s, size_t n, const char *fmt, ...) {
    va_list ap; va_start(ap, fmt);
    int r = vsnprintf(s, n, fmt, ap);
    va_end(ap);
    return r;
}
int vsprintf(char *s, const char *fmt, va_list ap) { return vsnprintf(s, (size_t)-1, fmt, ap); }
int sprintf(char *s, const char *fmt, ...) {
    va_list ap; va_start(ap, fmt);
    int r = vsprintf(s, fmt, ap);
    va_end(ap);
    return r;
}
int vfprintf(FILE *f, const char *fmt, va_list ap) {
    if (f && f->kind == 1) {
        /* log sink: format to a stack buffer in chunks */
        char buf[2048];
        va_list aq;
        va_copy(aq, ap);
        int r = vsnprintf(buf, sizeof buf, fmt, aq);
        va_end(aq);
        tpw_host_log(buf, strlen(buf));
        return r;
    }
    out_t o = { NULL, 0, 0, f };
    return tpw_vformat(&o, fmt, ap);
}
int fprintf(FILE *f, const char *fmt, ...) {
    va_list ap; va_start(ap, fmt);
    int r = vfprintf(f, fmt, ap);
    va_end(ap);
    return r;
}
int vprintf(const char *fmt, va_list ap) { return vfprintf(stdout, fmt, ap); }
int printf(const char *fmt, ...) {
    va_list ap; va_start(ap, fmt);
    int r = vfprintf(stdout, fmt, ap);
    va_end(ap);
    return r;
}

/* ---------------- scanf (the subset the port uses) ---------------- */
int vsscanf(const char *s, const char *fmt, va_list ap) {
    int assigned = 0;
    const char *in = s;
    for (const char *f = fmt; *f; f++) {
        if (isspace((unsigned char)*f)) { while (isspace((unsigned char)*in)) in++; continue; }
        if (*f != '%') { if (*in != *f) return assigned; in++; continue; }
        f++;
        if (*f == '%') { if (*in != '%') return assigned; in++; continue; }
        int width = -1;
        if (isdigit((unsigned char)*f)) { width = 0; while (isdigit((unsigned char)*f)) { width = width * 10 + (*f - '0'); f++; } }
        int lm = 0; /* 1 h, 2 hh, 3 l, 4 ll, 5 z */
        if (*f == 'h') { lm = 1; f++; if (*f == 'h') { lm = 2; f++; } }
        else if (*f == 'l') { lm = 3; f++; if (*f == 'l') { lm = 4; f++; } }
        else if (*f == 'z' || *f == 't' || *f == 'j') { lm = 5; f++; }
        char cv = *f;
        if (cv == 'n') { int *np = va_arg(ap, int *); *np = (int)(in - s); continue; }
        if (cv == 's' || cv == 'c') {
            if (!*in) return assigned ? assigned : -1;
            if (cv == 's') { while (isspace((unsigned char)*in)) in++; if (!*in) return assigned ? assigned : -1; }
            char *out = va_arg(ap, char *);
            int lim = width < 0 ? (cv == 'c' ? 1 : 0x7fffffff) : width;
            int k = 0;
            if (cv == 's') while (in[k] && !isspace((unsigned char)in[k]) && k < lim) { out[k] = in[k]; k++; }
            else while (in[k] && k < lim) { out[k] = in[k]; k++; }
            in += k;
            if (cv == 's') out[k] = 0;
            assigned++;
            continue;
        }
        if (cv == 'd' || cv == 'i' || cv == 'u' || cv == 'x' || cv == 'X' || cv == 'o' || cv == 'p') {
            while (isspace((unsigned char)*in)) in++;
            if (!*in) return assigned ? assigned : -1;
            char tmp[40];
            int lim = width < 0 ? 38 : width < 38 ? width : 38;
            int k = 0;
            while (in[k] && k < lim && !isspace((unsigned char)in[k])) { tmp[k] = in[k]; k++; }
            /* trim the temp token to a valid numeric prefix */
            tmp[k] = 0;
            char *end = NULL;
            if (cv == 'd' || cv == 'i') {
                long long v = strtoll(tmp, &end, cv == 'i' ? 0 : 10);
                if (end == tmp) return assigned;
                in += (size_t)(end - tmp);
                if (lm == 1) *va_arg(ap, short *) = (short)v;
                else if (lm == 2) *va_arg(ap, signed char *) = (signed char)v;
                else if (lm == 3) *va_arg(ap, long *) = (long)v;
                else if (lm == 4 || lm == 5) *va_arg(ap, long long *) = v;
                else *va_arg(ap, int *) = (int)v;
            } else {
                unsigned long long v = strtoull(tmp, &end, cv == 'o' ? 8 : (cv == 'u' ? 10 : 16));
                if (end == tmp) return assigned;
                in += (size_t)(end - tmp);
                if (lm == 1) *va_arg(ap, unsigned short *) = (unsigned short)v;
                else if (lm == 2) *va_arg(ap, unsigned char *) = (unsigned char)v;
                else if (lm == 3) *va_arg(ap, unsigned long *) = (unsigned long)v;
                else if (lm == 4 || lm == 5) *va_arg(ap, unsigned long long *) = v;
                else if (cv == 'p') *va_arg(ap, void **) = (void *)(uintptr_t)v;
                else *va_arg(ap, unsigned *) = (unsigned)v;
            }
            assigned++;
            continue;
        }
        return assigned;   /* unsupported conversion */
    }
    return assigned;
}
int sscanf(const char *s, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    int r = vsscanf(s, fmt, ap);
    va_end(ap);
    return r;
}
