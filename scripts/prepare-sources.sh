#!/usr/bin/env bash
# Prepares the other Tiwizi repositories that the conformance and cross-repository tests read or run.
#
#   bash scripts/prepare-sources.sh            extract and verify the vendored source snapshots
#   bash scripts/prepare-sources.sh --build    ... and install + build tiwizi-cli and tiwizi-server
#
# Each vendor/<repository>-source/ holds a `git archive` of one commit of that repository and a
# PROVENANCE.json with the archive digest and the commit's git TREE id. extract-snapshot.mjs checks the
# digest before extraction and recomputes the tree from the extracted files afterwards, so .sources/<repo>
# is byte-for-byte the pinned commit. Builds use each repository's own committed lockfile and its own
# digest-verified vendored artifacts (npm ci), never the registry's copy of a Tiwizi package.
#
# TIWIZI_SOURCES_DIR=<dir> uses already prepared checkouts (for example git clones at the coordinated
# release manifest's commits, see integration/run.mjs) and skips extraction.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
build=0
[ "${1:-}" = "--build" ] && build=1
if [ -n "${TIWIZI_SOURCES_DIR:-}" ]; then
  dest="$TIWIZI_SOURCES_DIR"
  echo "using prepared sources in $dest"
else
  dest="$here/.sources"
  mkdir -p "$dest"
  for repo in tiwizi-sdk-js tiwizi-cli tiwizi-server tiwizi-verifier; do
    stamp="$dest/.$repo.extracted"
    prov="$here/vendor/$repo-source/PROVENANCE.json"
    # Re-extract when the pinned snapshot changed; an existing extraction of the same tree is reused.
    if [ -f "$stamp" ] && cmp -s "$stamp" "$prov" && [ -d "$dest/$repo" ]; then
      echo "$repo: already extracted from the pinned snapshot"
      continue
    fi
    node "$here/scripts/extract-snapshot.mjs" "$repo-source" "$dest/$repo"
    cp "$prov" "$stamp"
  done
fi
if [ "$build" = 1 ]; then
  for repo in tiwizi-cli tiwizi-server; do
    if [ -f "$dest/$repo/.built" ]; then
      echo "$repo: already built"
      continue
    fi
    (
      cd "$dest/$repo"
      node scripts/verify-vendor.mjs
      npm ci --ignore-scripts --no-audit --no-fund
      npm run build
      touch .built
    )
  done
fi
echo "sources ready in $dest"
