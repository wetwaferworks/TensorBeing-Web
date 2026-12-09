# .nq2 Shard Format and Loader Contract — Tensor Beings — Web Edition

Version: manifest format **1** · Status: workstream 3 deliverable, 2026-12-08
Scope: how an NTSE `.nq2` pack is cut into shards, how the shards are described
by a manifest, and what the browser loader guarantees to the engine-wasm and
webgpu layers that consume them. Source of truth for the pack container:
`NanoTensorStreamEngine-o2/main/tools/plusone/u_pack.h` (uniform family,
flag 8) and `u_dec.h` (UDEC family, flag 32). This spec was written against
those two headers field by field; where this document and the headers ever
disagree, the headers win and this document is wrong.

Design drivers, in order: (1) integrity — no byte is ever used before it is
verified; (2) performance — this is a website, so streaming, parallelism, and
zero-copy paths are designed in, not bolted on; (3) one loader, two homes —
the same shards and the same code serve a visitor's local OPFS store today and
a GitHub Pages base URL tomorrow, selected by configuration only.

---

## 1. The pack container, exactly as the splitter sees it

Both pack families share one container skeleton (`.nq2` version 3, block 128,
all integers little-endian):

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | magic `"NQ2\0"` |
| 4 | 4 | version = 3 |
| 8 | 4 | block = 128 (weights per quantization group) |
| 12 | 4 | entries = 1 << bits |
| 16 | 8 | total weights (sum of rows*cols over all tensors) |
| 24 | 8 | total groups (sum of rows*groups_per_row) |
| 32 | 4 | tensor count `n` (1..100000) |
| 36 | 8*n | per-tensor group counts (rows * groups_per_row) |
| 36+8n | 8 | generation ID (`gen`, FNV-1a chain over header + payload) |
| 44+8n | 4 | flags: **8** = uniform (U4/U6/U8/U12), **32** = UDEC (8/12/16) |
| 48+8n | 4*6 | family parameters: bits, qmax-or-hmax, offset-or-hmax, scale format = 1, alignment = 256, reserved = 0 |
| 72+8n | 8 | body offset (256-aligned) |
| 80+8n | per tensor | tensor table (below) |

Tensor table entry: u16 name length, name bytes (no NUL, unique), u32 rows,
u32 cols, u32 groups_per_row = ceil(cols/128), u64 codes offset, u64 codes
bytes, u64 scales offset, u64 scales bytes.

Body invariants (validated by both NTSE readers, and re-validated by the
splitter before it cuts anything):

- Header size = `80 + 8n + Σ (46 + len(name_i))`; body = header size rounded
  up to a 256-byte boundary.
- Codes bytes = rows * groups_per_row * (16 * bits); scales bytes =
  rows * groups_per_row * 2. (One formula serves both families.)
- Codes and scales offsets are 256-aligned; codes precede scales within a
  tensor; tensors are ordered and non-overlapping; the last tensor's scales
  end exactly at end of file. Alignment padding may appear between the header
  and the body, between a tensor's codes and its scales, and between tensors.

A tensor therefore owns **two byte regions** in the pack: its codes region
`[coff, coff+cbytes)` and its scales region `[soff, soff+sbytes)`. Everything
in this spec is built on regions, offsets, and those invariants — the shard
layer never interprets codes or scales.

**Preferred family (JD ruling, 2026-12-08).** The engine's preferred format
family is now the **decimal family (flags 32)**: default width **UDEC8**,
preferred widths **UDEC8 / UDEC12 / UDEC16**. The uniform family (flags 8:
U4 / U6 / U8 / U12) remains fully supported. Sharding itself is
format-neutral — both families share the container skeleton above and are
cut by the identical algorithm — but because the families decode
differently, the manifest records the pack's family, flags, and bit width
(§4), and loaders and kernels must dispatch their decoder on those fields,
never on file names or assumptions. A loader must refuse a pack whose
family/flags it does not implement rather than guess.

**Expected common case (JD refinement, 2026-12-08).** Within that
preference, the defaults the rest of the system is built around are:
**seat packs** — the packs loaded into the being's left and right hemispheres —
are **UDEC8 converts** for both hemispheres; **recombinant output packs**
(the children produced by breeding) default to **UDEC8**, with **UDEC12 as
the preferred step-up** when a child's fidelity target calls for more
resolution. These are expectations, not format rules: the manifest, the
splitter, and the loader stay family- and width-neutral, and any pack whose
header and manifest agree is sharded and served the same way.

## 2. Shard model

- A **shard** is one contiguous byte range of the pack file. Shards are
  numbered 0..m-1 in pack order and **tile the pack exactly**: shard 0 starts
  at offset 0, every shard starts where the previous one ended, and the last
  shard ends at the pack size. Concatenating shards 0..m-1 in order
  reproduces the pack byte for byte.
- Shards carry no header, no padding, and no per-shard metadata of their own.
  All description lives in the manifest (§4). A shard file is exactly the
  pack bytes it stands for — which is what makes reassembly, range reads, and
  GPU upload all the same operation: place verified bytes at a known offset.
- Shard file name: `<gen>-s<id>.nq2s`, where `<gen>` is the pack generation
  ID as 16 lowercase hex digits and `<id>` is the shard index zero-padded to
  at least 4 digits (`0000`, `0001`, ...). The manifest file is
  `<gen>.manifest.json`. Names are pure ASCII, URL-safe, and identical in the
  OPFS store and at a hosted base URL.

## 3. Cut policy

Cuts are placed only at structural boundaries of the container:

1. **Tensor boundaries are the primary cut.** A cut may fall at any tensor's
   codes offset or scales offset (and at the body offset), so in the normal
   case every tensor's codes region and scales region each lie inside a
   single shard, and most shards hold several whole tensors.
2. **Oversize rule (row subdivision).** A single region larger than
   `max_bytes` cannot fit any shard — the embedding tensor of a web-class
   model is ~155 MB of codes at U4 and the 30B's is ~1.3 GB at U8, so this
   case is not hypothetical. Such a region, and only such a region, is
   subdivided at **row boundaries**: cuts at `region_start + k * row_stride`
   (codes row stride = groups_per_row * 16 * bits; scales row stride =
   groups_per_row * 2), taking as many whole rows per piece as fit under
   `max_bytes`. Cuts never fall inside a row, never inside a 128-weight
   group, and never inside the header or tensor table.
3. **Packing.** Regions and subdivided pieces are walked in pack order and
   packed greedily: a piece joins the current shard unless that would push
   the shard past `target_bytes` or past `max_bytes`, in which case the shard
   is closed first. The header (everything before the body offset) always
   rides at the start of shard 0. Alignment padding belongs to whichever
   shard its bytes fall in; it is never a cut trigger by itself.
4. **Size policy.** Defaults: `target_bytes` = 32 MiB (33,554,432),
   `max_bytes` = 48 MiB (50,331,648) — inside JD's 25–50 MB band, with the
   target low enough that shards stay cache- and prefetch-friendly and the
   max safely under GitHub's 100 MB single-file git limit for the future
   hosted mode. Both are splitter/loader parameters, recorded in the
   manifest. Guarantee: no shard exceeds `max_bytes`, except the degenerate
   case of a single row whose stride alone exceeds `max_bytes` (that row
   forms a solo shard; no shipped model family comes close).
5. **Determinism.** Same pack bytes + same policy ⇒ same cuts, same shard
   bytes, same manifest (modulo the `created_by` stamp). The reference C
   splitter and the in-browser JS splitter implement this same algorithm and
   are tested for identical output (see TEST-REPORT.md).

## 4. Manifest format

One JSON object, UTF-8, field order as written by the reference splitter
(consumers must not depend on order). All integers are JSON numbers and stay
below 2^53 for any pack under 8 PiB. Hashes are lowercase hex.

```json
{
  "format": "nq2-shard-manifest",
  "version": 1,
  "created_by": "split_nq2 1.0",
  "pack": {
    "family": "uniform",
    "flags": 8,
    "bits": 8,
    "container_version": 3,
    "block": 128,
    "generation": "d425c0ea47f63b1e",
    "pack_bytes": 28239806464,
    "pack_sha256": "<sha256 of the entire original pack file>",
    "body_offset": 28672,
    "tensor_count": 418,
    "total_weights": 27853389824,
    "total_groups": 217604608
  },
  "policy": { "target_bytes": 33554432, "max_bytes": 50331648 },
  "shards": [
    { "id": 0, "file": "d425c0ea47f63b1e-s0000.nq2s",
      "pack_offset": 0, "bytes": 33550336, "sha256": "<sha256 of shard bytes>" }
  ],
  "tensors": [
    { "index": 0, "name": "token_embd.weight", "rows": 202048, "cols": 6656,
      "groups_per_row": 52,
      "codes":  { "pack_offset": 28672, "bytes": 1342177280,
                  "fragments": [ { "shard": 0, "shard_offset": 0, "bytes": 33550336 } ] },
      "scales": { "pack_offset": 1342205952, "bytes": 21004288,
                  "fragments": [ { "shard": 40, "shard_offset": 123, "bytes": 456 } ] } }
  ],
  "signature": null
}
```

Field rules:

- `format` + `version`: loaders must refuse a manifest whose `format` is not
  `nq2-shard-manifest` or whose `version` major number they do not implement.
- `pack.generation`: the pack header's generation ID, 16 lowercase hex
  digits. It binds the manifest to the pack's own FNV hash chain; the shard
  file names derive from it. A manifest whose generation does not match the
  generation read out of shard 0's header bytes must be rejected (the loader
  checks this — see §5).
- `pack.pack_sha256`: SHA-256 of the whole original pack. This is the
  end-to-end anchor: after full reassembly, one hash settles the question
  independently of the per-shard hashes and of the FNV chain.
- `pack.family` + `pack.flags` + `pack.bits`: the dispatch key. `"udec"`
  (flags 32; bits 8/12/16 = UDEC8/UDEC12/UDEC16) is the engine's preferred
  family, with UDEC8 the default width; `"uniform"` (flags 8; bits
  4/6/8/12 = U4/U6/U8/U12) remains supported (JD ruling, 2026-12-08). The
  shard layer itself is neutral, but the engine layer must select its
  decoder from these three fields, and the loader surfaces them verbatim
  (`pack.family`, `pack.flags`, `pack.bits` on the opened pack object).
- `shards[]`: `id` equals array position; `pack_offset`/`bytes` tile the pack
  per §2; `sha256` is over the shard file's bytes exactly as stored/fetched.
- `tensors[]`: one entry per pack tensor, in pack order. `codes` and
  `scales` each give the region's pack offset and byte count plus its
  **fragments**: the ordered list of (shard, offset within shard, byte
  count) pieces that cover the region. Fragment bytes sum to the region's
  bytes; concatenating fragments in order yields the region. A region that
  was not subdivided has exactly one fragment. This index is the only thing
  tensor consumers need — they never compute pack offsets themselves.
- `signature`: reserved. `null` in version 1. A future version may carry a
  signature over the canonical manifest so a hosted manifest can be trusted
  beyond its transport.

## 5. Loader contract

What engine-wasm and webgpu may assume from `shards/loader.js`:

- **Sources.** A loader is configured with an ordered list of sources. A
  source is any object with `get(name) -> Promise<Uint8Array>` (and `put`
  for writable stores). Built-ins:
  - `OpfsSource` — the browser Origin Private File System. Layout:
    `tensorpets/packs/<gen>/manifest.json` plus the shard files beside it.
  - `UrlSource` — a base URL; shard `name` is fetched from `base + name`,
    the manifest conventionally from `base + "<gen>.manifest.json"`.
  - `MemorySource` — in-memory map (tests, ephemeral sessions).
  Switching from local-only to hosted, or layering them
  (`[opfs, url]` = local first, hosted as backfill), is configuration only.
- **Miss vs. corrupt.** A source that does not hold a shard reports a miss
  and the loader tries the next source. A source that *returns bytes* whose
  SHA-256 does not match the manifest is **corruption, not a miss**: the
  loader throws `SHARD_HASH_MISMATCH` naming the shard, and never falls
  through to another source with the bad bytes in hand. (Rationale: silent
  substitution hides exactly the failures the hash chain exists to catch.)
- **Verification before use.** Shard bytes are released to a caller only
  after their SHA-256 matches the manifest. There is no API that returns
  unverified bytes. Verified shards are cached (byte-budgeted LRU,
  `cacheBytes` option, default 256 MiB); cache entries are the same
  `Uint8Array` instances across calls — **treat them as read-only**.
- **Generation binding.** Before the first tensor read, the loader reads the
  pack header out of shard 0 and checks the generation ID and flags against
  the manifest. Mismatch ⇒ `MANIFEST_INVALID`. This stops a stale or swapped
  manifest from silently describing a different pack.
- **Tensor reads are all-or-nothing.** `readTensor(nameOrIndex)` resolves to
  the tensor's complete codes and scales (freshly assembled `Uint8Array`s)
  or rejects; it never resolves with a partial tensor. Unknown name/index ⇒
  `TENSOR_NOT_FOUND`. `readTensorPart(ref, "codes"|"scales")` reads one
  region. `readPackSlice(offset, length)` assembles any pack byte range
  (used for header access and full reassembly); `streamPack()` yields
  verified shard buffers in order for whole-pack consumers such as a GPU
  uploader.
- **Ordering and concurrency.** Shard fetches for one read run in parallel;
  reads of different tensors may proceed concurrently and share shard
  fetches. The loader makes no ordering promise between concurrent reads,
  only that each read's bytes are complete and verified.
  `prefetch(shardIds)` warms the cache without returning bytes — the
  intended pattern is: prefetch layer *k+1*'s shards while layer *k*
  computes.
- **Failure surface.** All loader errors are `Error`s with a stable `code`:
  `MANIFEST_INVALID`, `SHARD_NOT_FOUND` (no source holds it),
  `SHARD_HASH_MISMATCH`, `TENSOR_NOT_FOUND`, `PACK_INVALID` (import-time
  container validation), `SOURCE_ERROR` (transport/IO, original error in
  `cause`). Nothing fails silently; nothing retries on its own — retry
  policy belongs to the caller.
- **Import (local-first flow).** `importPackToOpfs(fileOrBytes)` parses and
  validates the container in the browser, cuts it with the §3 algorithm, and
  stores shards + manifest in OPFS — this is the "select a model locally,
  convert it on your own machine" path, and it produces exactly the manifest
  the C splitter would. `importShardsToOpfs(manifest, files)` stores a
  pre-split set, verifying every shard's hash before writing it.
  In-browser import holds the pack in memory and is sized for web-class
  packs (the ~1–2 GB class); workstation-class packs are cut with the C
  splitter and imported as shards.

## 6. Tools

- `split_nq2.c` (reference splitter, pure C, no dependencies beyond libc):
  validates the container with the same discipline as NTSE's own readers,
  cuts per §3, streams the pack through 1 MiB buffers (constant memory
  regardless of pack size), hashes as it copies, and emits shards + manifest.
  Usage: `split_nq2 <pack.nq2> <outdir> [--target BYTES] [--max BYTES]`
  (the output directory must already exist).
- `loader.js` (plain JS, ES module, no dependencies, no build step): the
  §5 loader plus the in-browser container parser/splitter used by import.
  Runs in browsers and in Node ≥ 18 (for tests).
- Tests: `tests/mk_synth_pack.c` builds small synthetic packs that pass
  NTSE's own `up_open`/`up_deep_check` and `ud_open`/`ud_deep_check`;
  `tests/test_loader.mjs` proves byte-identical round trips, C/JS splitter
  agreement, corruption rejection, and URL mode. See `TEST-REPORT.md`.

## 7. Non-goals and reserved options

- No weights are ever committed to this repository; tests use synthetic
  packs generated on the fly.
- Hosted mode (GitHub Pages) needs nothing new: publish `<gen>.manifest.json`
  and the `.nq2s` files under one base URL and point `UrlSource` at it.
  GitHub's 100 MB per-file git limit is respected by the §3 size policy.
- Compression of shards is deliberately out of version 1: the codes are
  already dense, and a compression layer would break the "shard bytes are
  pack bytes" identity that makes verification and range reads trivial. If
  measurements ever argue for it, it belongs in a manifest version 2 with
  per-shard codec fields, not as a silent change.
