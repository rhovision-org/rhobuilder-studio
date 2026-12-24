#!/usr/bin/env bash
# Rebuild runner/pkg from the pinned rholo commit (runner/Cargo.toml).
#   build-runner.sh [output directory]     default: runner/pkg
# Needs protoc, and wasm-bindgen at the version in runner/Cargo.toml.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="$(realpath -m "${1:-$root/runner/pkg}")"
cargo_home="${CARGO_HOME:-$HOME/.cargo}"
cd "$root/runner"
RUSTFLAGS="--cfg getrandom_backend=\"wasm_js\" --remap-path-prefix=$cargo_home=/cargo --remap-path-prefix=$root=/src" \
  cargo build --locked --release --target wasm32-unknown-unknown
target="${CARGO_TARGET_DIR:-$root/runner/target}"
wasm-bindgen --target web --no-typescript --out-name runner --out-dir "$out" \
  "$target"/wasm32-unknown-unknown/release/visual_rhobuilder_runner.wasm
sha256sum "$out"/*
