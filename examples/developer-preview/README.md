# Developer Preview examples

Synthetic data only. No published packages: every example runs from a checkout of this repository
(Node 24, `npm ci --ignore-scripts`). The SDK comes from the digest-verified tarballs in
`vendor/tiwizi-sdk-js/`; the CLI and the reference server come from verified source snapshots of
tiwizi-cli and tiwizi-server that `bash scripts/prepare-sources.sh --build` extracts and builds into
`.sources/` (or set `TIWIZI_CLI_ROOT` / `TIWIZI_SERVER_ROOT` to other checkouts). Nothing here
installs from npm — no `@volunteer-protocol/*` package is published.

Each example is executed by `examples/developer-preview/tests/examples.test.mjs`
(`npm run test:examples`) against the real, built implementation.

| Example                                                                      | Covers                                                                                                       | How it is tested                                                                                               |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| [`sdk/issue-verify-correct-revoke.mjs`](sdk/issue-verify-correct-revoke.mjs) | SDK issuance, export, offline verification with separate outcomes, **correction** (complete), **revocation** | Run as a subprocess; outcomes asserted (CI job `examples`)                                                     |
| [`cli/walkthrough.sh`](cli/walkthrough.sh)                                   | `tiwizi` init, validate, issue, export, verify, **revocation**, and **correction**                           | Run as a subprocess; output asserted (CI job `examples`)                                                       |
| [`http-api/issuer-http.mjs`](http-api/issuer-http.mjs)                       | HTTP API integration: issue, retrieve, **correct**, **revoke**, public status list, auth refusal             | Spawns a real `tiwizi-api` issuer process on loopback; responses asserted (CI job `examples`)                  |
| [`docker/online-verification.sh`](docker/online-verification.sh)             | **Independent online verification** by a separate verifier container, incl. revoked and **tampered** copies  | Run against the live Compose deployment (CI job `developer-examples`)                                          |
| tiwizi-server `deploy/quickstart.sh`                                         | **Reference Server deployment** end to end (provision → issue → verify → correct/revoke → backup/restore)    | 24 checks (tiwizi-server `reference-deployment`; here `developer-examples`); `WEB=1`: 31 with the web verifier |

## Known behaviours the examples make visible

- **CLI correction completes end to end.** `tiwizi correct` reserves the replacement, publishes the
  original's revocation, reads the published status list back and reports `state: active` only when
  the original is revoked and the replacement is active. If interrupted it reports `pending` (exit 1);
  re-running the same command resumes with the same replacement. The CLI refuses further
  publications for the store (`PUBLICATION_QUEUE_BLOCKED`) while a correction is unfinished.
- **The CLI approval flag is operator-asserted.** `approved: true` in a CLI/SDK request is supplied
  by whoever runs the command. The HTTP API takes approvals only from the operator-managed
  authorization registry, never from the request.
- **Offline verification in the SDK and CLI examples is not independent verification.** It reads the
  issuer's own stores. Independent verification means a separate process with its own trust policy
  that fetches the issuer's documents over HTTPS — see the Docker example.
- Verification results are always separate outcomes; there is no `verified` boolean. Presenter
  identity and claim accuracy are always `not_checked`.

## Running them

```bash
npm ci --ignore-scripts && bash scripts/prepare-sources.sh --build
node examples/developer-preview/sdk/issue-verify-correct-revoke.mjs
bash examples/developer-preview/cli/walkthrough.sh
node examples/developer-preview/http-api/issuer-http.mjs
npm run test:examples                      # all of the above, asserted

# Docker (needs Docker Engine + Compose v2)
KEEP=1 bash .sources/tiwizi-server/deploy/quickstart.sh
bash examples/developer-preview/docker/online-verification.sh
docker compose -f .sources/tiwizi-server/deploy/compose.yaml -p tiwizi-quickstart --profile setup --profile tools --profile dr --profile web down -v --remove-orphans
```
