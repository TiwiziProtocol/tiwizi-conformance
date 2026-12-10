# tiwizi-conformance

Open standards and infrastructure for verifiable volunteering and human contributions. ⵜⵉⵡⵉⵣⵉ — Founded in Morocco. Built for the world.

> **Status: v0.1.0-alpha.1 — Public Developer Preview (experimental).** Not suitable for production
> credentials, real personal data, regulated deployments or operational reliance. No independent security
> audit, legal production approval or independent interoperability verification has been completed. Use
> synthetic data and keys only.
>
> **Licence:** Apache-2.0. Copyright 2026 Jawad Benhammou. Path-level SPDX identifiers are in `REUSE.toml`;
> third-party material keeps its own licence (`THIRD_PARTY_NOTICES.md`). The licences grant no rights in
> the Tiwizi Protocol names or logos.

**Where this fits.** The most downstream repository: it pins exact commits of tiwizi-spec, tiwizi-sdk-js, tiwizi-cli, tiwizi-server and tiwizi-verifier in the coordinated release manifest and validates them together. Repository directory: [TiwiziProtocol](https://github.com/TiwiziProtocol).

Conformance, interoperability and cross-repository validation for Tiwizi Protocol. No Tiwizi package is
published to npm.

## What is here

| Path                               | What                                                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `conformance/vectors/portable/`    | Portable, byte-reproducible interoperability vectors (synthetic test keys, published on purpose)                                                                   |
| `conformance/official/`            | Runners for the official standards suites at pinned upstream revisions, expected-failure records, profile impact analysis, the **test-only** W3C interface adapter |
| `conformance/interop/`             | Independent Python implementation harness (Node ↔ Python) and the Deno cross-suite check                                                                           |
| `conformance/*.test.mjs`           | Conformance and regression tests (25)                                                                                                                              |
| `examples/developer-preview/`      | Executable SDK, CLI, HTTP API and Docker examples, tested against the real implementation                                                                          |
| `integration/`                     | Cross-repository validation and the coordinated release manifest generator                                                                                         |
| `release/coordinated-release.json` | The exact commits of tiwizi-spec, tiwizi-sdk-js, tiwizi-cli, tiwizi-server and tiwizi-verifier validated together                                                  |
| `reports/`, `reviewer/`            | Conformance reports and reviewer material                                                                                                                          |
| `vendor/`                          | Digest-verified SDK tarballs and source snapshots of the upstream repositories (see below)                                                                         |
| `spec/v0.1/`                       | Byte-pinned copies of the frozen context and schema (`spec/SPEC_PIN.json`)                                                                                         |

## Dependencies without a registry

This repository is the most downstream one. It consumes, without npm:

- `vendor/tiwizi-sdk-js/`: the `@volunteer-protocol/{core,issuer,verifier,sdk}` tarballs built by tiwizi-sdk-js
  (`PROVENANCE.json`: source commit and tree, SHA-256, npm integrity and content digest of each tarball);
- `vendor/<repository>-source/`: `git archive` snapshots of tiwizi-spec, tiwizi-sdk-js, tiwizi-cli,
  tiwizi-server and tiwizi-verifier at the commits in `release/coordinated-release.json`.

`node scripts/verify-vendor.mjs` checks every digest before `npm ci`. `scripts/prepare-sources.sh` extracts the
snapshots into `.sources/` and recomputes each commit's git tree from the extracted files; `--build` also
installs and builds tiwizi-cli and tiwizi-server from their own lockfiles and vendored artifacts.

## Commands (Node 24)

```bash
node scripts/verify-vendor.mjs && npm ci --ignore-scripts
npm test                    # 25 conformance tests (extracts the verified snapshots first)
npm run test:vectors        # portable vectors
npm run test:official       # official suites at pinned revisions (downloads, digest-checked)
npm run test:interface      # W3C interface suites through the test-only adapter
npm run test:interop        # Node <-> Python (needs python3 with venv)
npm run test:examples       # developer-preview examples (Docker example: TIWIZI_EXAMPLES_DOCKER=1)
npm run test:integration    # cross-repository validation (see integration/run.mjs for suites and modes)
```

`node integration/run.mjs --suites artifacts,unit,online,browser,docker` runs every repository's own suites
from the pinned commits (the online and browser suites need Linux network namespaces and sudo; docker needs
Docker Compose). `--mode git` clones the repositories at the manifest commits instead of using the snapshots. Public
repositories are cloned anonymously over HTTPS; only while repositories are private does it need
`TIWIZI_CROSS_REPO_TOKEN` (read-only), passed by environment variable and never written to a URL, file or log.

See `EVIDENCE.md` for counts and the changes made when this repository was split out.

## Known limitations

- Official suites are run at library level: 3,382 of 4,405 cases pass, 291 failures are recorded and classified; protocol-interface suites are not executed (no VC-API endpoints). No W3C conformance is claimed.
- The 42 interoperability checks compare against one independent Python implementation of the cryptography; there is no independent implementation of the Tiwizi protocol yet.
- Upstream test material is downloaded at run time by digest and keeps its own licence.

The project-wide list is in [KNOWN_LIMITATIONS.md](https://github.com/TiwiziProtocol/governance/blob/main/KNOWN_LIMITATIONS.md).

## Contributing

Contributions to software are made under the Developer Certificate of Origin 1.1 (`git commit -s`). External
pull requests are not accepted yet, until a Code of Conduct contact is designated and the specification patent
commitment is approved; issues and discussions are welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md) and the [governance repository](https://github.com/TiwiziProtocol/governance).

## Security

Report vulnerabilities privately through GitHub private vulnerability reporting (the repository's
**Security** tab), never in a public issue. See [`SECURITY.md`](SECURITY.md).

## Licence

Apache-2.0. Copyright 2026 Jawad Benhammou. See [`LICENSE`](LICENSE), [`NOTICE`](NOTICE)
and [`REUSE.toml`](REUSE.toml) for path-level SPDX identifiers. Third-party material keeps its own licence:
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). Names and logos are covered by the
[trademark policy](https://github.com/TiwiziProtocol/governance/blob/main/policies/TRADEMARK_POLICY.md), not by these licences.
