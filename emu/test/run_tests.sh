#!/bin/sh
# run_tests.sh - build and run the NES core verification batteries.
# Native harness first; then, if node is available, the wasm module is
# instantiated and checked against the native framebuffer hash.
set -e
cd "$(dirname "$0")"
CC=${CC:-cc}
"$CC" -std=gnu11 -O1 -Wall -I.. -I../nes \
    -o /tmp/tpemu_test_nes test_nes.c \
    ../nes/cpu.c ../nes/ppu.c ../nes/apu.c ../nes/cart.c ../nes/nes.c
/tmp/tpemu_test_nes
if command -v node >/dev/null 2>&1; then
    if [ ! -f ../nes/build/nes.wasm ]; then
        (cd ../nes && ./build.sh)
    fi
    echo "[wasm check]"
    node wasm_check.mjs ../nes/build/nes.wasm
fi
