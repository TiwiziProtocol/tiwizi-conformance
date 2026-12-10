#!/usr/bin/env bash
# Developer Preview example — CLI: init, validate, issue, export, verify, correct, revoke.
#
# Synthetic data only; everything lives in a temporary directory that is removed on exit.
# Run from the repository root after `bash scripts/prepare-sources.sh --build` (which extracts and builds the
# verified tiwizi-cli snapshot into .sources/tiwizi-cli; set TIWIZI_CLI_ROOT to use another checkout):
#
#   bash examples/developer-preview/cli/walkthrough.sh
#
# The CLI is a LOCAL operator tool: the `approved` field in the request file is asserted by the
# operator running the command. It is not an approval workflow (the HTTP API's trusted
# authorization registry is). Exit codes: 0 ok, 1 usage/error, 2 validation failure,
# 3 verification not satisfied, 4 unauthorized.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
CLI_ROOT="${TIWIZI_CLI_ROOT:-$ROOT/.sources/tiwizi-cli}"
TIWIZI="node $CLI_ROOT/packages/cli/bin/tiwizi.js"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
CONFIG="$WORK/tiwizi.json"
json() { node -e 'const o=JSON.parse(require("fs").readFileSync(0,"utf8")); const v=eval("o"+process.argv[1]); console.log(typeof v==="string"?v:JSON.stringify(v))' "$1"; }
step() { printf '\n=== %s ===\n' "$*"; }

step "1. Initialize local stores and a synthetic issuer key"
$TIWIZI init --config "$CONFIG" --json >/dev/null
echo "initialized: $CONFIG"

step "2. Prepare a request (synthetic subject and contribution)"
SUBJECT="urn:uuid:$(node -e 'console.log(crypto.randomUUID())')"
ACTIVITY="urn:uuid:$(node -e 'console.log(crypto.randomUUID())')"
ISSUER=$(json '.issuer' < "$CONFIG")
cat > "$WORK/request.json" <<JSON
{
  "issuer": "$ISSUER",
  "tenantId": "default",
  "subject": "$SUBJECT",
  "sourceVersion": "shift-v1",
  "approved": true,
  "contribution": {
    "activityId": "$ACTIVITY",
    "start": "2025-01-10T09:00:00Z",
    "end": "2025-01-10T12:00:00Z",
    "approvedMinutes": 150,
    "role": "Food bank sorter",
    "approvalMethod": "manual_review"
  }
}
JSON
$TIWIZI validate --file "$WORK/request.json" --json

step "3. Issue and export"
ID=$($TIWIZI issue --config "$CONFIG" --request "$WORK/request.json" --json | json '.credentialId')
echo "issued: $ID"
$TIWIZI export --config "$CONFIG" --id "$ID" --request "$WORK/request.json" --json \
  | node -e 'const o=JSON.parse(require("fs").readFileSync(0,"utf8")); require("fs").writeFileSync(process.argv[1], JSON.stringify(o.credential ?? o))' "$WORK/credential.json"

verify() { # verify <credential file>  — prints the separate outcomes
  $TIWIZI status --config "$CONFIG" --json | json '.statusList' > "$WORK/status.json"
  set +e
  $TIWIZI verify --config "$CONFIG" --credential "$1" --status "$WORK/status.json"
  echo "exit code: $?"
  set -e
}

step "4. Verify offline (separate outcomes, no single 'verified' flag)"
verify "$WORK/credential.json"

step "5. Standalone revocation of a second credential"
cat "$WORK/request.json" | node -e 'const r=JSON.parse(require("fs").readFileSync(0,"utf8")); r.sourceVersion="shift-other"; r.subject="urn:uuid:"+crypto.randomUUID(); r.contribution.activityId="urn:uuid:"+crypto.randomUUID(); require("fs").writeFileSync(process.argv[1], JSON.stringify(r))' "$WORK/request-other.json"
OTHER=$($TIWIZI issue --config "$CONFIG" --request "$WORK/request-other.json" --json | json '.credentialId')
$TIWIZI export --config "$CONFIG" --id "$OTHER" --request "$WORK/request-other.json" --json \
  | node -e 'const o=JSON.parse(require("fs").readFileSync(0,"utf8")); require("fs").writeFileSync(process.argv[1], JSON.stringify(o.credential ?? o))' "$WORK/other.json"
$TIWIZI revoke --config "$CONFIG" --id "$OTHER" --request "$WORK/request-other.json" --json
echo "-- after revocation (exit code 3 = verification not satisfied):"
verify "$WORK/other.json"

step "6. Correct the first credential (request, publish revocation, read back, then report)"
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); r.sourceVersion="shift-v2"; r.contribution.approvedMinutes=160; require("fs").writeFileSync(process.argv[2], JSON.stringify(r))' "$WORK/request.json" "$WORK/request-v2.json"
$TIWIZI correct --config "$CONFIG" --id "$ID" --request "$WORK/request-v2.json" --json
echo "The CLI reports completion only after the original is revoked, the revocation is published and the replacement is active."
echo "If it is interrupted, it reports state=pending with exit code 1; re-run the same command to resume (the same replacement is reused)."
echo "-- the original credential is now revoked (exit code 3 = verification not satisfied):"
verify "$WORK/credential.json"
