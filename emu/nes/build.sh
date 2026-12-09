#!/bin/sh
# build.sh - build emu/nes/build/nes.wasm (the clean-room NES core).
#
# Stock clang --target=wasm32 + wasm-ld. NO Emscripten anywhere: no emcc,
# no EM_ASM/EM_JS, no vendor headers (the project's standing rule, same
# discipline as engine-wasm/build.sh). The module imports only the two
# EMU-STANDARD host functions and exports the tpemu_* interface.
#
# Toolchain resolution mirrors engine-wasm: $LLVM, else the bench LLVM
# at $HOME/workspace/bench-tmp/llvm, else clang + wasm-ld on PATH.
set -e
cd "$(dirname "$0")"
if [ -n "$LLVM" ]; then
    CLANG="$LLVM/bin/clang"; WASMLD="$LLVM/bin/wasm-ld"
elif [ -x "$HOME/workspace/bench-tmp/llvm/bin/clang" ]; then
    CLANG="$HOME/workspace/bench-tmp/llvm/bin/clang"
    WASMLD="$HOME/workspace/bench-tmp/llvm/bin/wasm-ld"
elif command -v clang >/dev/null 2>&1 && command -v wasm-ld >/dev/null 2>&1; then
    CLANG=$(command -v clang); WASMLD=$(command -v wasm-ld)
else
    echo "build.sh: no LLVM toolchain found: set LLVM=/path/to/llvm" >&2; exit 1
fi
mkdir -p build
CFLAGS="-target wasm32 -O2 -std=gnu11 -ffreestanding -nostdlib -ffp-contract=off -Wall -Wno-unused-function -Ishim -I. -I.."
OBJ=""
for f in cpu ppu apu cart nes emu_rt; do
    o="build/$f.o"
    "$CLANG" $CFLAGS -fno-builtin -c "$f.c" -o "$o"
    OBJ="$OBJ $o"
done
EXPORTS=""
for s in tpemu_abi_version tpemu_create tpemu_destroy tpemu_load_rom \
         tpemu_reset tpemu_run_frame tpemu_framebuffer tpemu_audio_ptr \
         tpemu_set_input tpemu_state_size tpemu_state_save tpemu_state_load \
         tpemu_sram_size tpemu_sram_read tpemu_sram_write \
         tpemu_scratch_ptr tpemu_scratch_capacity; do
    EXPORTS="$EXPORTS --export=$s"
done
"$WASMLD" --no-entry --allow-undefined $EXPORTS \
    --initial-memory=16777216 --max-memory=268435456 \
    -o build/nes.wasm $OBJ
echo "built build/nes.wasm"
