/* tpw unistd.h - fd + misc surface over the memory file store. */
#ifndef TPW_UNISTD_H
#define TPW_UNISTD_H
#include <sys/types.h>
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif
#define SEEK_SET 0
#define SEEK_CUR 1
#define SEEK_END 2
#define STDIN_FILENO 0
#define STDOUT_FILENO 1
#define STDERR_FILENO 2
#define F_OK 0
#define X_OK 1
#define W_OK 2
#define R_OK 4
int close(int fd);
ssize_t read(int fd, void *buf, size_t n);
ssize_t write(int fd, const void *buf, size_t n);
off_t lseek(int fd, off_t off, int whence);
int fsync(int fd);
int fdatasync(int fd);
int unlink(const char *path);
int rmdir(const char *path);
int access(const char *path, int mode);
int isatty(int fd);
long sysconf(int name);
#define _SC_PAGESIZE 30
#define _SC_NPROCESSORS_ONLN 84
unsigned int sleep(unsigned int secs);
int usleep(unsigned long usec);
pid_t getpid(void);
char *getcwd(char *buf, size_t n);
int chdir(const char *path);
#ifdef __cplusplus
}
#endif
#endif
