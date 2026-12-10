#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ESBUILD="${ESBUILD:-npx esbuild}"
THREE_DIR="${THREE_DIR:-$ROOT/node_modules/three}"
$ESBUILD "$ROOT/apps/lab/lab.ts" --bundle --format=esm --target=es2022 \
  --alias:@isl/sigml-core="$ROOT/packages/sigml-core/src/index.ts" \
  --alias:@isl/avatar-three="$ROOT/packages/avatar-three/src/index.ts" \
  --alias:three="$THREE_DIR/build/three.module.js" --alias:three/addons="$THREE_DIR/examples/jsm" \
  --outfile="$ROOT/apps/lab/lab.js" --log-level=warning
