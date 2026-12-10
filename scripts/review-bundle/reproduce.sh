#!/usr/bin/env bash
# Reproduce the deterministic evidence in a clean container. Does not write into the checkout.
# Usage: bash scripts/review-bundle/reproduce.sh            (from the repository root)
#        IMAGE=node:24 bash scripts/review-bundle/reproduce.sh
set -euo pipefail
IMAGE="${IMAGE:-node:24}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
command -v docker >/dev/null || { echo "docker is required (or run the commands in reviewer/REPRODUCE_EVIDENCE.md with Node 24 yourself)"; exit 2; }
docker run --rm -v "$ROOT":/src:ro "$IMAGE" bash -euo pipefail -c '
  mkdir /w && cd /src && tar --exclude=./node_modules --exclude=./.git --exclude=./conformance/official/.cache --exclude=./target --exclude=./.sources -cf - . | tar -xf - -C /w
  cd /w
  node --version; npm --version
  node scripts/verify-vendor.mjs
  npm ci --ignore-scripts
  npm run check:spec
  npm run lint
  npm run format:check
  npm test
  npm run test:vectors
  npm run check:links
  npm run test:official
  diff -r /src/conformance/official/results /w/conformance/official/results && echo "official results identical to committed"
  echo "REPRODUCTION COMPLETE"
'
