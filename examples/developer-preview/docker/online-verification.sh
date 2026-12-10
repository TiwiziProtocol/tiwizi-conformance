#!/usr/bin/env bash
# Developer Preview example — independent ONLINE verification against the Docker reference
# deployment, including a tampered copy.
#
# Prerequisite: the synthetic reference deployment is running, left up by the quickstart:
#
#   KEEP=1 bash .sources/tiwizi-server/deploy/quickstart.sh   # ~ several minutes; builds the pinned image
#   bash examples/developer-preview/docker/online-verification.sh
#   # clean up afterwards:
#   docker compose -f .sources/tiwizi-server/deploy/compose.yaml -p tiwizi-quickstart --profile setup --profile tools --profile dr --profile web down -v --remove-orphans
#
# The verifier container mounts NO issuer volume and holds no issuer key: it fetches the issuer's
# controller document and signed status list over HTTPS and applies ITS OWN trust policy. Synthetic
# data only. Each outcome is reported separately; there is no single "verified" answer.
set -euo pipefail
# The deployment comes from the verified tiwizi-server snapshot (scripts/prepare-sources.sh) unless
# TIWIZI_SERVER_ROOT names another checkout.
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "${TIWIZI_SERVER_ROOT:-$ROOT/.sources/tiwizi-server}/deploy"
PROJECT="${TIWIZI_PROJECT:-tiwizi-quickstart}"
WORK=/var/lib/tiwizi-client
compose() { docker compose -f compose.yaml -p "$PROJECT" "$@"; }
step() { printf '\n=== %s ===\n' "$*"; }
expect() { # expect <description> <pattern> <text>
  if ! grep -q -- "$2" <<<"$3"; then
    echo "EXAMPLE_FAILED: $1 (expected $2)" >&2
    echo "$3" >&2
    exit 1
  fi
  echo "ok: $1"
}

step "0. The deployment must be running (verifier healthy)"
compose ps --status running verifier | grep -q verifier \
  || { echo "EXAMPLE_FAILED: run 'KEEP=1 bash deploy/quickstart.sh' first" >&2; exit 1; }

step "1. Verify the active replacement credential over HTTPS"
out=$(compose run --rm client verify "$WORK/replacement.json")
echo "$out"
expect "proof valid" '"proof": "valid"' "$out"
expect "issuer authorization valid" '"issuerAuthorization": "valid"' "$out"
expect "status active" '"status": "active"' "$out"
expect "issuer trusted under THIS verifier's policy" '"issuerTrust": "trusted"' "$out"
expect "presenter identity is never established" '"presenterIdentity": "not_checked"' "$out"
expect "claim accuracy is never established" '"claimAccuracy": "not_checked"' "$out"

step "2. Verify a credential the issuer corrected (original) and one it revoked"
out=$(compose run --rm client verify "$WORK/original.json")
expect "corrected original is revoked" '"status": "revoked"' "$out"
out=$(compose run --rm client verify "$WORK/second.json")
expect "revoked credential is revoked" '"status": "revoked"' "$out"

step "3. Tamper with a copy (change the role text, still schema-valid) and verify it"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
chmod 755 "$TMP" # the client container runs as a non-root user and must be able to read the mount
compose run --rm --entrypoint cat client "$WORK/replacement.json" \
  | node -e 'const c=JSON.parse(require("fs").readFileSync(0,"utf8")); c.credentialSubject.contribution.role = "Site director"; require("fs").writeFileSync(process.argv[1], JSON.stringify(c))' "$TMP/tampered.json"
chmod 644 "$TMP/tampered.json"
out=$(compose run --rm -v "$TMP:/tmp/example:ro" client verify /tmp/example/tampered.json)
echo "$out"
if grep -q '"proof": "valid"' <<<"$out"; then
  echo "EXAMPLE_FAILED: a tampered credential must not report a valid proof" >&2
  exit 1
fi
expect "tampered credential does not verify" 'PROOF_INVALID' "$out"
echo
echo "EXAMPLE_COMPLETED"
