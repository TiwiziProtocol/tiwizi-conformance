# Reproducing the evidence without the original development environment

You need only Docker (or Node 24 and npm 10 or later) and the review bundle or a checkout of the tiwizi-conformance
revision named in your invitation. The other Tiwizi repositories are included as digest- and tree-verified
snapshots (`vendor/`), so one checkout is enough. No private key, token or account of the original
developers is used: every key and token is generated at run time or is a clearly named synthetic fixture.

## One command (Docker)

```bash
bash scripts/review-bundle/reproduce.sh
```

It starts a clean `node:24` container with the repository mounted read-only, copies the tracked files into the
container, verifies the vendored artifacts, runs `npm ci --ignore-scripts`, and runs the deterministic checks listed below. Nothing is
written to your checkout. Network access is needed for `npm ci` and for the pinned upstream test-suite
downloads, whose SHA-256 digests are verified before use (`conformance/official/pins.json`).

## What it checks, and the expected result

| Check                            | Command                                | Expected                                                             |
| -------------------------------- | -------------------------------------- | -------------------------------------------------------------------- |
| Vendored artifacts               | `node scripts/verify-vendor.mjs`       | every artifact matches its PROVENANCE.json                           |
| Lockfile install                 | `npm ci --ignore-scripts`              | completes, 0 vulnerabilities reported                                |
| Frozen specification copies      | `npm run check:spec`                   | match the pinned tiwizi-spec digests                                 |
| Lint, format                     | `npm run lint`, `npm run format:check` | pass                                                                 |
| Conformance and regression tests | `npm test`                             | 25 pass                                                              |
| Portable vectors                 | `npm run test:vectors`                 | byte-for-byte reproduction, all evaluations pass                     |
| Official library-level suites    | `npm run test:official`                | no unexpected failure; results files identical to the committed ones |
| Link check                       | `npm run check:links`                  | 0 broken                                                             |

Not reproduced by the one-command script: the Node/Python interoperability run (`npm run test:interop`, needs
`python3` with `venv` and pip access; expected: all checks pass, no known discrepancy), and the checks that need Linux namespaces, Docker-in-Docker or a browser:
the real-HTTPS CLI suites (tiwizi-cli), the reference and web quickstarts (tiwizi-server `bash
deploy/quickstart.sh`, `WEB=1 bash deploy/quickstart.sh`) and the Web Verifier browser acceptance (tiwizi-verifier).
Their CI job names and the commands are in [`REVIEWER_ONBOARDING.md`](REVIEWER_ONBOARDING.md) and each repository's
`.github/workflows/`. The cross-repository run (`npm run test:integration`) runs all of them from the pinned
commits.

## Verifying the bundle itself

`node scripts/build-review-bundle.mjs` builds `review-bundle/` and a deterministic archive from tracked files only,
with `MANIFEST.json` listing every file's SHA-256 and the exact source revision. Building twice from the same
revision gives the same archive digest. Compare the digest with the one recorded in `EVIDENCE.md`.

## If a result differs

Report it as a finding (see [`FINDING_TEMPLATE.md`](FINDING_TEMPLATE.md)) with your Node and npm versions and the
container image digest (`docker image inspect node:24`). The official-suite result files are deterministic for
a given lockfile; a difference is either a real dependency change or a defect.
