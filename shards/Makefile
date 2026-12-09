# TensorBeing-Web shard tools: build and test.
# The NTSE headers (u_pack.h, u_dec.h) are needed only to build the
# synthetic-pack fixture (mk_synth_pack validates its output with NTSE's
# own readers). NTSE_PLUSONE points at that header directory
# (main/tools/plusone inside a NanoTensorStreamEngine-o2 checkout).
# Resolution order:
#   1. an explicit override:  make NTSE_PLUSONE=/path/to/plusone test
#   2. the bench staging clone under $(HOME)/workspace/bench-tmp, if present
#   3. a sibling checkout of NanoTensorStreamEngine-o2 next to this repo
NTSE_BENCH := $(HOME)/workspace/bench-tmp/tpweb-src/NanoTensorStreamEngine-o2/main/tools/plusone
NTSE_SIBLING := $(abspath $(CURDIR)/../../NanoTensorStreamEngine-o2/main/tools/plusone)
ifeq ($(wildcard $(NTSE_BENCH)/u_pack.h),)
NTSE_PLUSONE ?= $(NTSE_SIBLING)
else
NTSE_PLUSONE ?= $(NTSE_BENCH)
endif
CC ?= gcc
CFLAGS ?= -O2 -std=c11 -Wall -Wextra
TMP := tests/tmp

all: split_nq2 tests/mk_synth_pack

split_nq2: split_nq2.c sha256.h
	$(CC) $(CFLAGS) -o $@ split_nq2.c

tests/mk_synth_pack: tests/mk_synth_pack.c
	@test -f "$(NTSE_PLUSONE)/u_pack.h" && test -f "$(NTSE_PLUSONE)/u_dec.h" || { \
		echo "make: NTSE headers not found at $(NTSE_PLUSONE)"; \
		echo "make: mk_synth_pack needs u_pack.h and u_dec.h from the NTSE repo"; \
		echo "make: (NanoTensorStreamEngine-o2, directory main/tools/plusone)."; \
		echo "make: point NTSE_PLUSONE at them:  make NTSE_PLUSONE=/path/to/plusone test"; \
		exit 1; }
	$(CC) $(CFLAGS) -I$(NTSE_PLUSONE) -o $@ tests/mk_synth_pack.c -lm

test: all
	rm -rf $(TMP) && mkdir -p $(TMP)/uniform $(TMP)/udec
	tests/mk_synth_pack $(TMP)/synth-uniform.nq2 $(TMP)/synth-udec.nq2
	./split_nq2 $(TMP)/synth-uniform.nq2 $(TMP)/uniform --target 4096 --max 8192
	./split_nq2 $(TMP)/synth-udec.nq2 $(TMP)/udec --target 2048 --max 4096
	node tests/test_loader.mjs $(TMP)/synth-uniform.nq2 $(TMP)/uniform $(TMP)/synth-udec.nq2 $(TMP)/udec

clean:
	rm -f split_nq2 tests/mk_synth_pack
	rm -rf $(TMP)

.PHONY: all test clean
