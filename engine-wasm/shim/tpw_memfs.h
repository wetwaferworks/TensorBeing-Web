/* tpw_memfs.h - the in-memory file store behind the shim stdio/fd layer.
 *
 * A "file" is a named byte buffer. Two kinds of entries:
 *  - ref entries: zero-copy aliases of host-fed memory (a pack's shards, once
 *    the JS loader has written them into wasm memory). Writes to a ref entry
 *    copy-on-write into owned storage first.
 *  - owned entries: created by fopen("w")/open(O_CREAT) inside the module
 *    (pillar files, sitting files, the journal export). The host can read them
 *    back out through tpw_memfs_export_* (see tpw_api.c) to persist them
 *    (IndexedDB / OPFS / download), and feed them back in a later session.
 *
 * Directories are implicit in path prefixes; mkdir() records a name in the
 * directory set so stat() can answer for it. st_mtime is a monotone mutation
 * tick, not a wall clock (the PCHIE verify memo compares size+mtime; over
 * this store the pair means "same registration or a later mutation", which is
 * the honest local meaning - see PORT-INVENTORY.md). */
#ifndef TPW_MEMFS_H
#define TPW_MEMFS_H
#include <stddef.h>
#include <stdint.h>
#include <stdbool.h>

#define TPW_PATH_MAX 1088

typedef struct tpw_mfile {
    char name[TPW_PATH_MAX];
    uint8_t *data;      /* owned storage, or the aliased host buffer for refs */
    size_t len;         /* bytes of content */
    size_t cap;         /* owned capacity (refs: == len) */
    bool is_ref;        /* data aliases host memory: never free, CoW on write */
    bool is_dir;
    uint64_t tick;      /* mutation tick at last write/registration */
    struct tpw_mfile *next;
} tpw_mfile;

/* Register a zero-copy ref entry over [data, data+len). Returns the entry or NULL. */
tpw_mfile *tpw_memfs_register_ref(const char *name, const void *data, size_t len);
/* Find an entry by exact path (files and dirs). NULL if absent. */
tpw_mfile *tpw_memfs_find(const char *name);
/* Find or create an owned file entry (len 0). */
tpw_mfile *tpw_memfs_create(const char *name);
/* Record a directory name (idempotent). Returns the dir entry or NULL. */
tpw_mfile *tpw_memfs_mkdir(const char *name);
bool tpw_memfs_is_dir(const char *name);
int tpw_memfs_unlink(const char *name);
int tpw_memfs_rename(const char *oldp, const char *newp);
/* Ensure an owned entry can hold `need` bytes (grows storage; refs CoW first). */
int tpw_memfs_reserve(tpw_mfile *f, size_t need);
/* Monotone mutation tick source. */
uint64_t tpw_memfs_tick(void);
/* Enumerate entries (host export / smoke tests). cb returns false to stop. */
void tpw_memfs_foreach(bool (*cb)(const tpw_mfile *f, void *ctx), void *ctx);

#endif
