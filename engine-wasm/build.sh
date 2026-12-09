#!/bin/sh
# build.sh - build engine-wasm/build/engine.wasm (the TensorBeing-Web engine).
#
# Stock clang --target=wasm32 + wasm-ld. NO Emscripten anywhere: no emcc, no
# EM_ASM/EM_JS, no vendor headers or macros (the project's standing rule).
# The libc/libm surface is the in-house shim in shim/ (LithoRoot doctrine).
#
# Toolchain: an LLVM with clang + wasm-ld. Resolution order:
#   1. LLVM=/path/to/llvm ./build.sh   (explicit override)
#   2. the bench LLVM at $HOME/workspace/bench-tmp/llvm, when present there
#   3. clang + wasm-ld found on PATH (any distro LLVM with the wasm target)
# If none of these exist, fetch an LLVM tarball and use option 1;
# BUILD-REPORT.md ("Exact build commands") has the details.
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
    echo "build.sh: no LLVM toolchain found: set LLVM=/path/to/llvm (see BUILD-REPORT.md)"; exit 1
fi
[ -x "$CLANG" ] || { echo "build.sh: no clang at $CLANG (set LLVM=...)"; exit 1; }
[ -x "$WASMLD" ] || { echo "build.sh: no wasm-ld at $WASMLD (set LLVM=...)"; exit 1; }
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
for f in sha256 common chain pillars metacognate nq2_stream being_seat being_session being_engine_setup interleave_text reflect dream body being_gen art; do
    compile "src/pchie/$f.c"
done

# the generation campaign's own code: the Qwen tokenizer and forward pass
compile src/gen/qwen_tok.c
compile src/gen/qwen_fwd.c

# the port's own code: in-process adapter + exported API
compile src/tpw_adapter.c
compile src/tpw_api.c

EXPORTS="memory tpw_alloc tpw_free tpw_memfs_add tpw_memfs_size tpw_memfs_read tpw_last_error
tpw_udec_open tpw_udec_close tpw_udec_bits tpw_udec_tensors tpw_udec_gen tpw_udec_deep_check
tpw_udec_load_tensor tpw_udec_decode_row tpw_udec_dtc_apply
tpw_upack_open tpw_upack_close tpw_upack_deep_check tpw_upack_load_tensor tpw_upack_decode_row tpw_u8dtc_dot_all
tpw_being_open tpw_being_close tpw_being_seat tpw_being_seat_udec tpw_being_verify tpw_being_journal_write tpw_being_journal_verify
tpw_being_avatar_propose_default tpw_being_avatar_decide tpw_being_avatar_decide_default tpw_being_avatar_state
tpw_being_avatar_garment_vocab_count tpw_being_avatar_garment_vocab_name tpw_being_avatar_propose_garments
tpw_being_mirror tpw_being_mirror_form tpw_being_mirror_parts tpw_being_mirror_garments tpw_being_mirror_digest
tpw_being_mirror_has_self_image tpw_being_mirror_body_appearance_state tpw_being_mirror_body_pos_x
tpw_being_mirror_body_pos_y tpw_being_mirror_body_facing tpw_being_mirror_body_posture
tpw_being_mirror_body_activity tpw_being_mirror_body_animation tpw_being_mirror_body_frame
tpw_being_mirror_body_outfit_count tpw_being_mirror_body_outfit_name
tpw_being_mirror_body_accessory_count tpw_being_mirror_body_accessory_name
tpw_being_meditate tpw_being_meditate_journal_length tpw_being_meditate_journal_window tpw_being_meditate_emotion
tpw_being_contemplate tpw_being_contemplate_decide
tpw_being_rest tpw_being_sleep tpw_being_sleep_id tpw_being_dream tpw_being_dream_state tpw_being_dream_set_model
tpw_being_dream_id tpw_being_dream_sleep_id tpw_being_dream_fragments tpw_being_dream_fragment
tpw_being_dream_eligible tpw_being_dream_termination tpw_being_dream_generated
tpw_being_wake tpw_being_wake_dreamt tpw_being_wake_ponder_owed tpw_being_wake_dream_id tpw_being_wake_sleep_id
tpw_being_body_snapshot tpw_being_body_is_open tpw_being_body_appearance_state tpw_being_body_form tpw_being_body_digest
tpw_being_body_outfit_count tpw_being_body_outfit_name tpw_being_body_accessory_count tpw_being_body_accessory_name
tpw_being_body_pos_x tpw_being_body_pos_y tpw_being_body_facing tpw_being_body_posture tpw_being_body_activity
tpw_being_body_animation tpw_being_body_frame tpw_being_body_tick_lo tpw_being_body_tick_hi
tpw_being_body_clip_tick_lo tpw_being_body_clip_tick_hi
tpw_being_body_component_count tpw_being_body_comp_present tpw_being_body_comp_anchor_x tpw_being_body_comp_anchor_y
tpw_being_body_comp_part tpw_being_body_expr_top tpw_being_body_expr_top_value tpw_being_body_expr_eye
tpw_being_body_expr_mouth tpw_being_body_expr_head tpw_being_body_expr_posture_mod tpw_being_body_expr_arms
tpw_being_body_expr_indicator tpw_being_body_tick tpw_being_body_step tpw_being_body_apply tpw_being_body_update_expression
tpw_being_body_facing_name tpw_being_body_posture_name tpw_being_body_activity_name tpw_being_body_clip_name
tpw_being_body_eye_name tpw_being_body_mouth_name tpw_being_body_head_name tpw_being_body_posture_mod_name
tpw_being_body_arm_name tpw_being_body_indicator_name
tpw_being_gen_init tpw_being_gen_begin tpw_being_gen_begin_start tpw_being_gen_begin_push tpw_being_gen_next tpw_being_gen_output_text tpw_being_gen_state
tpw_being_gen_stop_reason tpw_being_gen_output_count tpw_being_gen_output_id tpw_being_gen_close
tpw_being_art_create tpw_being_art_width tpw_being_art_height tpw_being_art_op_count tpw_being_art_current_color
tpw_being_art_pixel_at tpw_being_art_select tpw_being_art_pixel tpw_being_art_line tpw_being_art_rect
tpw_being_art_circle tpw_being_art_fill tpw_being_art_erase tpw_being_art_undo tpw_being_art_redo
tpw_being_art_hash tpw_being_art_inspect tpw_being_art_save tpw_being_art_last_id tpw_being_art_name
tpw_being_art_record_count tpw_being_art_record tpw_being_art_record_title tpw_being_art_record_resident
tpw_being_art_record_origin tpw_being_art_record_revision tpw_being_art_record_slot tpw_being_art_record_archived
tpw_being_art_record_hash tpw_being_art_display tpw_being_art_remove_display tpw_being_art_archive
tpw_being_art_slot_artwork tpw_being_art_replay tpw_being_art_slot_count tpw_being_art_slot_name
tpw_being_art_slot_room tpw_being_art_slot_kind tpw_being_art_slot_x tpw_being_art_slot_y
tpw_test_make_udec_pack tpw_test_make_uniform_pack tpw_selftest
exp log sin cos tanh pow atan2 sqrt floor"
EXARGS=""
for e in $EXPORTS; do EXARGS="$EXARGS --export=$e"; done

# Only two symbols may stay undefined: the host imports (module "env").
"$WASMLD" --no-entry --export-memory $EXARGS --allow-undefined -z stack-size=1048576 \
    $OBJ -o build/engine.wasm
echo "built build/engine.wasm"
ls -la build/engine.wasm
