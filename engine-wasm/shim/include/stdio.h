/* tpw stdio.h - LithoRoot-style in-house stdio for the Tensor Beings — Web Edition wasm port.
 * FILE streams run over the in-memory file store (tpw_memfs): a "file" is a named
 * byte buffer registered or created inside the module. stdout/stderr are log
 * sinks drained by the host (tpw_host_log). No Emscripten, no vendor libc. */
#ifndef TPW_STDIO_H
#define TPW_STDIO_H

#include <stddef.h>
#include <stdarg.h>
#include <sys/types.h>   /* off_t, which glibc's stdio.h also exposes */

#ifdef __cplusplus
extern "C" {
#endif

typedef struct tpw_file FILE;

#ifndef EOF
#define EOF (-1)
#endif
#define BUFSIZ 4096
#define FILENAME_MAX 1088
#define SEEK_SET 0
#define SEEK_CUR 1
#define SEEK_END 2
#define _IOFBF 0
#define _IOLBF 1
#define _IONBF 2
#define L_tmpnam 1088

extern FILE *stdin;
extern FILE *stdout;
extern FILE *stderr;

FILE *fopen(const char *path, const char *mode);
FILE *freopen(const char *path, const char *mode, FILE *f);
int fclose(FILE *f);
size_t fread(void *ptr, size_t size, size_t nmemb, FILE *f);
size_t fwrite(const void *ptr, size_t size, size_t nmemb, FILE *f);
int fseek(FILE *f, long offset, int whence);
long ftell(FILE *f);
int fseeko(FILE *f, long long offset, int whence);
long long ftello(FILE *f);
void rewind(FILE *f);
void clearerr(FILE *f);
int feof(FILE *f);
int ferror(FILE *f);
int fflush(FILE *f);
int fgetc(FILE *f);
int getc(FILE *f);
int getchar(void);
int ungetc(int c, FILE *f);
char *fgets(char *s, int n, FILE *f);
int fputs(const char *s, FILE *f);
int fputc(int c, FILE *f);
int putc(int c, FILE *f);
int putchar(int c);
int puts(const char *s);
int fileno(FILE *f);
int setvbuf(FILE *f, char *buf, int mode, size_t size);
void setbuf(FILE *f, char *buf);
void perror(const char *s);

int printf(const char *fmt, ...);
int fprintf(FILE *f, const char *fmt, ...);
int sprintf(char *s, const char *fmt, ...);
int snprintf(char *s, size_t n, const char *fmt, ...);
int vprintf(const char *fmt, va_list ap);
int vfprintf(FILE *f, const char *fmt, va_list ap);
int vsprintf(char *s, const char *fmt, va_list ap);
int vsnprintf(char *s, size_t n, const char *fmt, va_list ap);
int sscanf(const char *s, const char *fmt, ...);
int vsscanf(const char *s, const char *fmt, va_list ap);

int remove(const char *path);
int rename(const char *oldp, const char *newp);
FILE *tmpfile(void);
char *tmpnam(char *s);

#ifdef __cplusplus
}
#endif
#endif
