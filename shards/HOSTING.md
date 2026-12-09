# Hosted .nq2 weights for Tensor Beings Web

Converted model weights live as **GitHub Release assets** on
`wetwaferworks/TensorBeing-Web` (never in git... the shard size policy keeps
every file far under GitHub's limits, and release assets keep the repo
light). This file records where each model's shards live and the exact
loader configuration the site needs.

## Loader configuration (the whole contract)

`loader.js` `ShardPack` reads through any source object with
`get(name)`; `UrlSource` (one base URL per model) is the generic
one, used by the node-side tooling against local servers. Every
shard's SHA-256 is verified against the manifest before any tensor
is read, whichever source serves the bytes.

The **web page's** hosted route is narrower, because a browser is
not Node: see the CORS diagnosis below. As shipped (2026-12-09),
`web/app.js` `genLoadHosted` fetches everything for Model 2 from
the **Hugging Face mirror** (next section):

- the manifest: `5ffe91cf6e137a3d.manifest.json` at the mirror
  base, held to the recorded generation and pack SHA-256 before
  anything trusts it;
- the tokenizer table: `tokenizer-qwen2.5.qwt1` at the mirror
  base, held to its recorded length and SHA-256;
- the shards: each shard file at the mirror base, streamed in
  order, every shard's SHA-256 verified exactly as with any other
  source, and the assembled pack verified whole against the
  manifest.

Release asset URLs follow GitHub's fixed pattern
(`https://github.com/wetwaferworks/TensorBeing-Web/releases/download/<tag>/<filename>`)
for **browser navigation and non-browser tools**. They are not a
fetch route for a web page, per the diagnosis below.

## Hugging Face mirror (2026-12-09)

The mirror JD chose for the browser route: the public model repo
**`JaydeeWetwork/tensorbeing-packs`** on Hugging Face,
`https://huggingface.co/JaydeeWetwork/tensorbeing-packs`, with the
loader base
`https://huggingface.co/JaydeeWetwork/tensorbeing-packs/resolve/main/<file>`.

Contents (Model 2 only; the UDEC8 packs are future shelf stock):
the repo card (README.md), `5ffe91cf6e137a3d.manifest.json`, all
25 shards `5ffe91cf6e137a3d-s0000.nq2s` ... `-s0024.nq2s`, and the
tokenizer as `tokenizer-qwen2.5.qwt1` (uploaded from this repo's
`engine-wasm/test/tok-vectors/qwen25.qwt`, the file the GitHub
release asset was uploaded from).

Verification at upload time: every file's hub-side SHA-256 was
read back and compared to the local original... the LFS metadata
SHA-256 for the 24 LFS shards and the tokenizer, a download hash
for the manifest and for shard s0000 (small enough to be stored
as a regular file). All match. The 25 shards total 796,049,688
bytes, the manifest's recorded pack size.

CORS, re-verified on the mirror's own shard (not just the Step 0
premise check on an unrelated public file): the resolve hop
answers `Access-Control-Allow-Origin` echoing the request origin
(`https://tensorpets.com`), and the final storage hop answers
`Access-Control-Allow-Origin: *` on a range GET. That final hop
is the one GitHub release storage would not make.

## Browser CORS diagnosis (2026-12-09)

Established in a real Chromium, from a page context, after the
deployed site failed its live acceptance test in three browser
environments while the Node proof passed (Node's fetch does not
enforce CORS; a browser's does):

| Route | In a browser |
| --- | --- |
| `github.com/.../releases/download/<tag>/<file>` | **Refused.** The 302 to release storage carries no `Access-Control-Allow-Origin`; the browser kills the fetch (`Failed to fetch`) before the manifest arrives. |
| `api.github.com/.../releases/tags/<tag>` (metadata) | **Works.** HTTP 200, `Access-Control-Allow-Origin: *`. |
| `api.github.com/.../releases/assets/<id>` with `Accept: application/octet-stream` | **Refused at the last hop.** Both redirects carry `Access-Control-Allow-Origin: *`, but the final payload response from release storage (an Azure-blob signed URL) carries none: `MissingAllowOriginHeader`. |
| GitHub Pages payloads (any Pages site) | **Work.** Responses carry `Access-Control-Allow-Origin: *`. (This repo's own `*.github.io` address is unusable as a mirror: it redirects to the custom domain, and that redirect hop carries no CORS header.) |
| Hugging Face Hub file resolve | **Works.** The 307 and the payload response both echo the request origin in `Access-Control-Allow-Origin` (small file and the LFS-shaped resolve chain both observed). |

Conclusion: **GitHub release asset bytes cannot be downloaded by
any web page today**, on either route. That part stands as the
diagnosis of record.

Resolution (2026-12-09): JD chose the Hugging Face Hub mirror
from the candidates below. The mirror is live and hash-verified
(see "Hugging Face mirror" above), and the page's hosted route
now fetches the manifest, the tokenizer and the shards from it,
with every verification unchanged. The candidates as recorded
before the decision: a dedicated Pages-served weights mirror
(Pages payloads are CORS-clean; costs a second repo carrying
~800 MB of binaries in git and stays under Pages' size guidance
only for the one wired model), a Hugging Face Hub weights shelf
(CORS-clean, the standard browser-model host), or a first-party
relay under JD's own domain (full control; one more moving part
to run). The local-file source remains the working offline way
to bind the pack in a browser.

## Model 1: Qwen3-1.7B, UDEC8

- Release page: https://github.com/wetwaferworks/TensorBeing-Web/releases/tag/weights-qwen3-1.7b-udec8-v1
- Base URL: `https://github.com/wetwaferworks/TensorBeing-Web/releases/download/weights-qwen3-1.7b-udec8-v1/`
- Manifest: `2e1ce7a368ff50c1.manifest.json` (at base URL + filename)
- Shards: 63 files, `2e1ce7a368ff50c1-s0000.nq2s` ... `2e1ce7a368ff50c1-s0062.nq2s`
- Generation: `2e1ce7a368ff50c1`
- Pack SHA-256: `f4bbc2818130a0df9028dc6b17d28e2a385332cd3e5ca2f2bb8f0681a2ed6841`
- Total hosted bytes: 1,747,521,568 (shards) + manifest
- Format: UDEC8 .nq2 (flag 32, 8 bits), 310 tensors, 1,720,574,976 weights
- Source model: `Qwen/Qwen3-1.7B`, (c) Qwen / Alibaba, Apache License 2.0

## Model 2: Qwen2.5-1.5B-Instruct, U4

- Release page: https://github.com/wetwaferworks/TensorBeing-Web/releases/tag/weights-qwen2.5-1.5b-u4-v1
- Base URL: `https://github.com/wetwaferworks/TensorBeing-Web/releases/download/weights-qwen2.5-1.5b-u4-v1/`
- Mirror: https://huggingface.co/JaydeeWetwork/tensorbeing-packs (the browser fetch route; see "Hugging Face mirror")
- Mirror base URL: `https://huggingface.co/JaydeeWetwork/tensorbeing-packs/resolve/main/`
- Manifest: `5ffe91cf6e137a3d.manifest.json` (at base URL + filename)
- Shards: 25 files, `5ffe91cf6e137a3d-s0000.nq2s` ... `5ffe91cf6e137a3d-s0024.nq2s`
- Generation: `5ffe91cf6e137a3d`
- Pack SHA-256: `c057dfd7c81ebd794a7ecd43fc267cb63819172b69d26ce99d4f80720bb95239`
- Tokenizer: `tokenizer-qwen2.5.qwt1` (asset in the same release, added 2026-12-09), 3,170,792 bytes, SHA-256 `1af4fd6101d914bc1344eef98d1bcd0436418f9eae5bec919d36d6db0186bdbc`. The QWT1 table the page's forward needs. The hosted load path fetches it from the Hugging Face mirror (whose copy was uploaded from this repository's `engine-wasm/test/tok-vectors/qwen25.qwt` and hub-verified against this SHA-256) and verifies its length and SHA-256, so a visitor needs no local file; the release asset remains the canonical published copy.
- Total hosted bytes: 796,049,688 (shards) + manifest + tokenizer
- Format: U4 .nq2 (uniform family, flag 8, 4 bits), 338 tensors, 1,543,714,304 weights
- Source model: `Qwen/Qwen2.5-1.5B-Instruct`, (c) Qwen / Alibaba, Apache License 2.0

## Model 3: Nemotron-Flash-1B, UDEC8

- Release page: https://github.com/wetwaferworks/TensorBeing-Web/releases/tag/weights-nemotron-flash-1b-udec8-v1
- Base URL: `https://github.com/wetwaferworks/TensorBeing-Web/releases/download/weights-nemotron-flash-1b-udec8-v1/`
- Manifest: `6f44f14867f37eff.manifest.json` (at base URL + filename)
- Shards: 34 files, `6f44f14867f37eff-s0000.nq2s` ... `6f44f14867f37eff-s0033.nq2s`
- Generation: `6f44f14867f37eff`
- Pack SHA-256: `6dd883360d909fb705eaeabf67316194d5692b4f52880c44d025fc40a9337f4d`
- Total hosted bytes: 986,888,448 (shards) + manifest
- Format: UDEC8 .nq2 (flag 32, 8 bits), 155 tensors, 965,389,440 weights
- Source model: `nvidia/Nemotron-Flash-1B`, (c) NVIDIA, **CC BY-NC 4.0** (non-commercial)

## Status

Weights converted with NTSE's own quantizers, validated with NTSE
`pk_check` (container verify + generation recompute), decode spot-checked
against the original bf16 checkpoints, sharded with `split_nq2`, and every
shard SHA-256 verified against its manifest. The in-browser engine runs
the Qwen2.5 architecture (Model 2 is the wired web model); the Qwen3 and
Nemotron-Flash packs are hosted for the native stack, and their
architectures are not in the web forward. The loader side uses the
route recorded above: the manifest, the tokenizer and the shards are
fetched from the Hugging Face mirror of the Model 2 release, every
piece SHA-256 verified, because GitHub release storage cannot serve
asset bytes to a browser (the CORS diagnosis above).
