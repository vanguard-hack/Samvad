#!/usr/bin/env bash
# Bundles a TypeScript test file with esbuild and runs it with node:test (no ts-node needed).
set -euo pipefail
ESBUILD="${ESBUILD:-npx esbuild}"
out="$(mktemp -d)/test.mjs"
$ESBUILD "$1" --bundle --platform=node --format=esm --target=node20 --outfile="$out" --log-level=warning
node --test "$out"
