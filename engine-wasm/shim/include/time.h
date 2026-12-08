/* tpw time.h - in-house time surface. The wall clock comes from the host
 * (tpw_host_now_ms); nothing in the sealed journal paths reads the clock -
 * this surface exists for display timestamps and session bookkeeping only. */
#ifndef TPW_TIME_H
#define TPW_TIME_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef long long time_t;
typedef long long clock_t;
#define CLOCKS_PER_SEC 1000000
#define CLOCK_REALTIME 0
#define CLOCK_MONOTONIC 1
#define TIME_UTC 1

struct tm {
    int tm_sec, tm_min, tm_hour, tm_mday, tm_mon, tm_year, tm_wday, tm_yday, tm_isdst;
    long tm_gmtoff;
    const char *tm_zone;
};
struct timespec { time_t tv_sec; long tv_nsec; };
struct timeval { time_t tv_sec; long tv_usec; };

time_t time(time_t *t);
clock_t clock(void);
double difftime(time_t a, time_t b);
int timespec_get(struct timespec *ts, int base);
int clock_gettime(int clk, struct timespec *ts);
struct tm *gmtime_r(const time_t *t, struct tm *out);
struct tm *localtime_r(const time_t *t, struct tm *out);
struct tm *gmtime(const time_t *t);
struct tm *localtime(const time_t *t);
time_t mktime(struct tm *tm);
size_t strftime(char *s, size_t n, const char *fmt, const struct tm *tm);
char *asctime_r(const struct tm *tm, char *buf);
char *ctime_r(const time_t *t, char *buf);

#ifdef __cplusplus
}
#endif
#endif
