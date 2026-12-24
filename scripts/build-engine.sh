#!/usr/bin/env bash
# Rebuild engine/engine.wasm from the pinned rhobuilder commit (engine/Cargo.toml).
#   build-engine.sh [output]     default: engine/engine.wasm
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="$(realpath -m "${1:-$root/engine/engine.wasm}")"
cargo_home="${CARGO_HOME:-$HOME/.cargo}"
cd "$root/engine"
RUSTFLAGS="--remap-path-prefix=$cargo_home=/cargo --remap-path-prefix=$root=/src" \
  cargo build --locked --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/visual_rhobuilder_engine.wasm "$out"
sha256sum "$out"
