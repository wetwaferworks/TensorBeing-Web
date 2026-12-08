/* tpw_memfs.c - see tpw_memfs.h. Pure C, no platform calls beyond malloc/free. */
#include "tpw_memfs.h"
#include <stdlib.h>
#include <string.h>
#include <errno.h>

static tpw_mfile *g_files;
static uint64_t g_tick = 1;   /* 0 reserved: "never mutated" */

uint64_t tpw_memfs_tick(void) { return g_tick; }
static void bump(tpw_mfile *f) { f->tick = ++g_tick; }

/* Paths are stored verbatim; callers use forward slashes (the PCHIE code builds
 * "dir/file" with '/' on every platform branch we take). A leading "./" is
 * stripped so "./self/x" and "self/x" name the same entry. */
static const char *norm(const char *name) {
    while (name[0] == '.' && name[1] == '/') name += 2;
    return name;
}

tpw_mfile *tpw_memfs_find(const char *name) {
    if (!name) return NULL;
    name = norm(name);
    for (tpw_mfile *f = g_files; f; f = f->next)
        if (!strcmp(f->name, name)) return f;
    return NULL;
}

static tpw_mfile *alloc_entry(const char *name) {
    tpw_mfile *f = (tpw_mfile *)calloc(1, sizeof *f);
    if (!f) return NULL;
    size_t n = strlen(name);
    if (n >= sizeof f->name) { free(f); errno = ENAMETOOLONG; return NULL; }
    memcpy(f->name, name, n + 1);
    f->next = g_files;
    g_files = f;
    bump(f);
    return f;
}

tpw_mfile *tpw_memfs_register_ref(const char *name, const void *data, size_t len) {
    if (!name || (!data && len)) return NULL;
    name = norm(name);
    tpw_mfile *f = tpw_memfs_find(name);
    if (!f) { f = alloc_entry(name); if (!f) return NULL; }
    if (!f->is_ref && f->data) free(f->data);
    f->data = (uint8_t *)data;
    f->len = len;
    f->cap = len;
    f->is_ref = true;
    f->is_dir = false;
    bump(f);
    return f;
}

tpw_mfile *tpw_memfs_create(const char *name) {
    if (!name) return NULL;
    name = norm(name);
    tpw_mfile *f = tpw_memfs_find(name);
    if (f) return f;
    return alloc_entry(name);
}

tpw_mfile *tpw_memfs_mkdir(const char *name) {
    if (!name) return NULL;
    name = norm(name);
    tpw_mfile *f = tpw_memfs_find(name);
    if (!f) { f = alloc_entry(name); if (!f) return NULL; }
    f->is_dir = true;
    return f;
}

bool tpw_memfs_is_dir(const char *name) {
    if (!name) return false;
    tpw_mfile *f = tpw_memfs_find(name);
    if (f) return f->is_dir;
    /* Implicit directory: any entry lives beneath "name/". */
    name = norm(name);
    size_t n = strlen(name);
    for (tpw_mfile *e = g_files; e; e = e->next)
        if (!strncmp(e->name, name, n) && e->name[n] == '/') return true;
    return false;
}

int tpw_memfs_reserve(tpw_mfile *f, size_t need) {
    if (!f) return -1;
    if (f->is_dir) { errno = EISDIR; return -1; }
    if (f->is_ref) {
        /* Copy-on-write: take an owned copy before the first mutation. */
        size_t cap = need > f->len ? need : f->len;
        uint8_t *nd = (uint8_t *)malloc(cap ? cap : 1);
        if (!nd) { errno = ENOMEM; return -1; }
        if (f->len) memcpy(nd, f->data, f->len);
        f->data = nd;
        f->cap = cap;
        f->is_ref = false;
        bump(f);
        return 0;
    }
    if (need <= f->cap) return 0;
    size_t cap = f->cap ? f->cap : 256;
    while (cap < need) cap = cap + cap / 2 + 256;
    uint8_t *nd = (uint8_t *)realloc(f->data, cap);
    if (!nd) { errno = ENOMEM; return -1; }
    f->data = nd;
    f->cap = cap;
    return 0;
}

int tpw_memfs_unlink(const char *name) {
    if (!name) { errno = ENOENT; return -1; }
    name = norm(name);
    tpw_mfile **pp = &g_files;
    while (*pp) {
        tpw_mfile *f = *pp;
        if (!strcmp(f->name, name)) {
            *pp = f->next;
            if (!f->is_ref) free(f->data);
            free(f);
            ++g_tick;
            return 0;
        }
        pp = &f->next;
    }
    errno = ENOENT;
    return -1;
}

int tpw_memfs_rename(const char *oldp, const char *newp) {
    if (!oldp || !newp) { errno = ENOENT; return -1; }
    tpw_mfile *src = tpw_memfs_find(oldp);
    if (!src) { errno = ENOENT; return -1; }
    newp = norm(newp);
    if (strlen(newp) >= sizeof src->name) { errno = ENAMETOOLONG; return -1; }
    tpw_mfile *dst = tpw_memfs_find(newp);
    if (dst && dst != src) tpw_memfs_unlink(newp);
    /* Rename = retitle the entry (atomic at this scale: no intermediate state
     * is observable inside one module call). */
    strcpy(src->name, newp);
    bump(src);
    return 0;
}

void tpw_memfs_foreach(bool (*cb)(const tpw_mfile *f, void *ctx), void *ctx) {
    for (tpw_mfile *f = g_files; f; f = f->next)
        if (!cb(f, ctx)) break;
}
