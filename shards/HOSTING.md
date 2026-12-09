# Hosted .nq2 weights for Tensor Beings Web

Converted model weights live as **GitHub Release assets** on
`wetwaferworks/TensorBeing-Web` (never in git... the shard size policy keeps
every file far under GitHub's limits, and release assets keep the repo
light). This file records where each model's shards live and the exact
loader configuration the site needs.

## Loader configuration (the whole contract)

`loader.js` `UrlSource` takes one base URL per model. It fetches the
manifest from `base + "<generation>.manifest.json"` and each shard from
`base + "<generation>-sNNNN.nq2s"`, verifying every shard's SHA-256
against the manifest before any tensor is read.

```js
import { UrlSource, ShardLoader } from "./shards/loader.js";

// pick one model:
const source = new UrlSource(MODEL.baseUrl);
const manifest = await (await fetch(MODEL.baseUrl + MODEL.manifest)).json();
const loader = new ShardLoader(manifest, [source]);
```

Release asset URLs follow GitHub's fixed pattern:
`https://github.com/wetwaferworks/TensorBeing-Web/releases/download/<tag>/<filename>`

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
- Manifest: `5ffe91cf6e137a3d.manifest.json` (at base URL + filename)
- Shards: 25 files, `5ffe91cf6e137a3d-s0000.nq2s` ... `5ffe91cf6e137a3d-s0024.nq2s`
- Generation: `5ffe91cf6e137a3d`
- Pack SHA-256: `c057dfd7c81ebd794a7ecd43fc267cb63819172b69d26ce99d4f80720bb95239`
- Tokenizer: `tokenizer-qwen2.5.qwt1` (asset in the same release, added 2026-12-09), 3,170,792 bytes, SHA-256 `1af4fd6101d914bc1344eef98d1bcd0436418f9eae5bec919d36d6db0186bdbc`. The QWT1 table the page's forward needs; the hosted load path fetches and verifies it from the release, so a visitor needs no local file.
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
shard SHA-256 verified against its manifest. The in-browser engine does
not yet run the Qwen3, Qwen2.5, or Nemotron-Flash architectures...
generation support is the follow-on work; the loader side needs only the
base URL above.
