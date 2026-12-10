#!/usr/bin/env bash
# Test build of the demo without Vite (CI smoke test / environments without npm registry access).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/apps/demo/dist-esbuild}"
ESBUILD="${ESBUILD:-npx esbuild}"
THREE_DIR="${THREE_DIR:-$ROOT/node_modules/three}"
mkdir -p "$OUT"
NODE_PATH="${NODE_PATH:-$ROOT/node_modules}" $ESBUILD "$ROOT/apps/demo/src/main.tsx" --bundle --format=esm --target=es2022 --jsx=automatic \
  --alias:@isl/sigml-core="$ROOT/packages/sigml-core/src/index.ts" \
  --alias:@isl/avatar-three="$ROOT/packages/avatar-three/src/index.ts" \
  --alias:@isl/react="$ROOT/packages/react/src/index.ts" \
  --alias:three="$THREE_DIR/build/three.module.js" --alias:three/addons="$THREE_DIR/examples/jsm" \
  --define:import.meta.env.VITE_API_BASE='""' --define:import.meta.env.VITE_MODEL_BASE='"models"' \
  --define:import.meta.env.VITE_LEXICON_URL='"lexicon"' --define:process.env.NODE_ENV='"production"' --minify \
  --outfile="$OUT/main.js" --log-level=warning
sed 's#/src/main.tsx#main.js#; s#</head>#<link rel="stylesheet" href="main.css" /></head>#' "$ROOT/apps/demo/index.html" > "$OUT/index.html"
