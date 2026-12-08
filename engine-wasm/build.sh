#!/bin/sh
# build.sh - build engine-wasm/build/engine.wasm (the TensorPets-Web engine).
#
# Stock clang --target=wasm32 + wasm-ld. NO Emscripten anywhere: no emcc, no
# EM_ASM/EM_JS, no vendor headers or macros (the project's standing rule).
# The libc/libm surface is the in-house shim in shim/ (LithoRoot doctrine).
#
# Toolchain: an LLVM with clang + wasm-ld. Point LLVM at it if the default
# bench location is not yours:
#   LLVM=/path/to/llvm ./build.sh
set -e
cd "$(dirname "$0")"
LLVM=${LLVM:-"$HOME/workspace/bench-tmp/llvm"}
CLANG="$LLVM/bin/clang"
WASMLD="$LLVM/bin/wasm-ld"
[ -x "$CLANG" ] || { echo "build.sh: no clang at $CLANG (set LLVM=...)"; exit 1; }
mkdir -p build

# -ffp-contract=off is NTSE doctrine (a fused multiply-add may not change a
# single bit). -msimd128 turns on the v128 paths (marked in PORT-INVENTORY).
CFLAGS="-target wasm32 -O2 -std=gnu11 -ffreestanding -nostdlib -ffp-contract=off -msimd128 -Wall -Wno-unused-function -Ishim/include -Ishim -Isrc -Isrc/ntse -Isrc/pchie/include"
OBJ=""
compile() { # file, extra flags
    o="build/$(echo "$1" | tr '/.' '__').o"
    "$CLANG" $CFLAGS -fno-builtin $2 -c "$1" -o "$o"
    OBJ="$OBJ $o"
}
compile_libm() { # tpw_libm.c needs __builtin_sqrt (the f64.sqrt instruction)
    o="build/$(echo "$1" | tr '/.' '__').o"
    "$CLANG" $CFLAGS -c "$1" -o "$o"
    OBJ="$OBJ $o"
}

# platform shim (in-house libc/libm over a memory file system)
compile shim/tpw_libc.c
compile shim/tpw_memfs.c
compile shim/tpw_stdio.c
compile shim/tpw_rt.c
compile_libm shim/tpw_libm.c

# vendored sources (byte-identical copies; see PORT-INVENTORY.md)
for f in sha256 common chain pillars metacognate nq2_stream pet_seat pet_session pet_engine_setup interleave_text; do
    compile "src/pchie/$f.c"
done

# the port's own code: in-process adapter + exported API
compile src/tpw_adapter.c
compile src/tpw_api.c

EXPORTS="memory tpw_alloc tpw_free tpw_memfs_add tpw_memfs_size tpw_memfs_read tpw_last_error
tpw_udec_open tpw_udec_close tpw_udec_bits tpw_udec_tensors tpw_udec_gen tpw_udec_deep_check
tpw_udec_load_tensor tpw_udec_decode_row tpw_udec_dtc_apply
tpw_upack_open tpw_upack_close tpw_upack_deep_check tpw_upack_load_tensor tpw_upack_decode_row tpw_u8dtc_dot_all
tpw_pet_open tpw_pet_close tpw_pet_seat tpw_pet_seat_udec tpw_pet_verify tpw_pet_journal_write tpw_pet_journal_verify
tpw_test_make_udec_pack tpw_test_make_uniform_pack tpw_selftest
exp log sin cos tanh pow atan2 sqrt floor"
EXARGS=""
for e in $EXPORTS; do EXARGS="$EXARGS --export=$e"; done

# Only two symbols may stay undefined: the host imports (module "env").
"$WASMLD" --no-entry --export-memory $EXARGS --allow-undefined -z stack-size=1048576 \
    $OBJ -o build/engine.wasm
echo "built build/engine.wasm"
ls -la build/engine.wasm
