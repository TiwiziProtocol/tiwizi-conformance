# Engineering evidence — tiwizi-conformance

## Share of the 507 internal engineering test executions

Recorded at the accepted source commit (`d174bb5`):

| Suite                                                                 | Command / CI job                                                                        | Executions |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------: |
| Profile validation                                                    | `npm test` (`validate`)                                                                 |         14 |
| RDFC profile                                                          | `npm test` (`validate`)                                                                 |          5 |
| Test-only W3C interface adapter                                       | `npm test` (`validate`)                                                                 |          4 |
| Review bundle                                                         | `npm test` (`validate`)                                                                 |          2 |
| Developer-preview examples (incl. Docker and the documentation guard) | `node --test examples/developer-preview/tests/examples.test.mjs` (`developer-examples`) |          5 |
| **Total here**                                                        |                                                                                         |     **30** |

Elsewhere: tiwizi-sdk-js 93, tiwizi-cli 70, tiwizi-server 139, tiwizi-verifier 136, docs 39 (total 507).

## Other evidence carried here

| Evidence                                       | Command / CI job                                   | Recorded result                                                                                                                                             |
| ---------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Official standards cases                       | `npm run test:official` (`standards-conformance`)  | 4,405 library-level cases: 3,382 passed, 291 recorded failures (classified in `PROFILE_IMPACT_MATRIX.md`), 730 not applicable, 2 not executed; 0 unexpected |
| W3C interface suites via the test-only adapter | `npm run test:interface` (`standards-conformance`) | 23 interface test files: 22 not executed, 1 not applicable; per-test outcomes in `conformance/official/results/w3c-interface-adapter.json`                  |
| Interoperability (Node ↔ Python)               | `npm run test:interop` (`standards-conformance`)   | 42 checks pass                                                                                                                                              |
| Portable vectors                               | `npm run test:vectors` (`validate`)                | byte-for-byte reproduction; all evaluations pass                                                                                                            |
| Cross-suite (Deno)                             | `cross-suite`                                      | one-way synthetic proof verified                                                                                                                            |
| Cross-repository validation                    | `node integration/run.mjs` (`integration`)         | see `release/coordinated-release.json` and the migration report                                                                                             |

These are library-level results and specification vectors. **They are not a W3C conformance claim**, and
the 291 failures are recorded, not hidden.

## Upstream material and licences

- The official suites are **not redistributed**: `conformance/official/fetch.mjs` downloads each suite at the
  revision pinned in `conformance/official/pins.json` and refuses any tarball whose SHA-256 differs.
  Upstream licences stay with the upstream repositories (see `conformance/official/INVENTORY.md`); the
  interface adapter runs only BSD-3-Clause / W3C-licensed suites.
- Redistributed here: the W3C VC 2.0 context (portable vectors) and the extracted Appendix B examples of the
  W3C Data Integrity EdDSA Recommendation (the source and licence are named in the file). Their notice form is
  listed for counsel review in governance `publication/PUBLICATION_APPROVAL_MATRIX.md` (row 4).
- The W3C interface adapter is test-only: it is not part of any runtime package or image, and
  `conformance/interface-adapter.test.mjs` checks the runtime packages and Dockerfiles of tiwizi-sdk-js,
  tiwizi-cli, tiwizi-server and tiwizi-verifier for it.

## Changes made for the split

No assertion was weakened and nothing was replaced by a mock.

- `conformance/interface-adapter.test.mjs`: the isolation test reads the verified source snapshots in
  `.sources/` instead of the former `packages/` and `web/verifier/Dockerfile`; the package and Dockerfile
  lists are explicit so that a missing snapshot fails instead of passing.
- `conformance/profile-validation.test.mjs`, `conformance/rdfc-profile.test.mjs`,
  `conformance/official/run-json-schema.mjs`, `conformance/official/interface-adapter/adapter.mjs`: import
  `@volunteer-protocol/core` and `@volunteer-protocol/core/schema` (package exports) instead of
  `packages/core/dist/...` paths.
- Developer-preview examples: the CLI and HTTP API examples run the CLI and the server from the verified
  snapshots (`TIWIZI_CLI_ROOT`, `TIWIZI_SERVER_ROOT` override); the Docker example uses the server snapshot's
  `deploy/`. The documentation guard also walks `.sources/` and skips `.venv` and `.cache`.
- `scripts/build-review-bundle.mjs`: index sections list files in this repository; documents in the other
  repositories are listed by repository and path; vendored snapshot archives are scanned member by member for
  key material (one identified synthetic fixture: tiwizi-server `packages/api/tests/verification.test.mjs`).
- `scripts/review-bundle/reproduce.sh`: verifies vendored artifacts, checks the spec pin; the dependency
  inventory check moved out with the monorepo inventory (private archive).
- `conformance/official/classify-impact.mjs` and the generated `PROFILE_IMPACT_MATRIX.md` are unchanged; the
  file paths they cite as evidence (for example `packages/core/src/schema.ts`) are paths in tiwizi-sdk-js.
- Reports and reviewer documents: links to documents that moved to other repositories name the repository and
  path; links to documents kept in the private archive say so.

Limits: synthetic data only; Node 24 only; no independent security audit; no W3C conformance claim.
