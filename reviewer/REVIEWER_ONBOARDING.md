# External reviewer onboarding (synthetic data only)

Status: draft for the Developer Preview preparation. The Developer Preview is **not launched**. Nothing here invites public review.

## 1. Scope

You are reviewing a synthetic-only, experimental reference implementation of Tiwizi Protocol (the TiwiziProtocol repositories listed below; former working name OpenVolunteer): protocol core, SDK, CLI, HTTP API, Reference Server, Web Verifier, documentation portal and examples. Review is **not** a certification, and your findings do not by themselves close any release gate. Read the project's [known limitations](https://github.com/TiwiziProtocol/governance/blob/main/KNOWN_LIMITATIONS.md) first: they state what exists, what is partial and what is out of scope.

Out of scope: production operation, real volunteer data, any partner integration, legal questions (licences, trademark, privacy law), and anything that needs a public deployment.

## 2. Getting access

- Clone the repositories anonymously from <https://github.com/TiwiziProtocol> once they are public; before then, access is granted individually by the founder.
- Review the commits named in the coordinated release manifest (`release/coordinated-release.json` in this repository) or the review bundle named in your invitation; a reproducible bundle is described in `REPRODUCE_EVIDENCE.md` in this folder.

Where the code is (the single development repository was split for publication preparation):

| Former path                                   | Repository           | Path there            |
| --------------------------------------------- | -------------------- | --------------------- |
| `spec/`                                       | `tiwizi-spec`        | `v0.1/`, `proposals/` |
| `packages/{core,issuer,verifier,sdk}`         | `tiwizi-sdk-js`      | same                  |
| `packages/cli`                                | `tiwizi-cli`         | same                  |
| `packages/api`, `deploy/`, `Dockerfile`       | `tiwizi-server`      | same                  |
| `web/verifier`                                | `tiwizi-verifier`    | repository root       |
| `conformance/`, `examples/developer-preview/` | `tiwizi-conformance` | same                  |
| `web/docs`                                    | `docs`               | repository root       |
| decision register, release gates, ADRs, RFCs  | `governance`         | see its README        |

- Confidentiality terms: **PENDING COUNSEL.** No NDA or reviewer agreement exists yet. Do not begin until the founder confirms the terms in writing.

## 3. Prerequisites

| Need                           | Version                           | Notes                                                                                              |
| ------------------------------ | --------------------------------- | -------------------------------------------------------------------------------------------------- |
| Node.js                        | 24 (`.nvmrc`, `engines >=24 <25`) | Node 26 works for most local runs; CI uses 24                                                      |
| npm                            | 10 or later                       |                                                                                                    |
| Docker with Compose v2         | recent                            | only for the quickstarts                                                                           |
| Linux with `ip netns` and sudo | optional                          | only for the real-HTTPS suites, which CI runs in an isolated network namespace; they fail on macOS |

## 4. Build and test commands

Each repository builds and tests on its own from a clean checkout (`npm ci --ignore-scripts`; Tiwizi
packages come from digest-verified vendored artifacts, never from npm). Counts are those measured on
2026-12-09; each repository's `EVIDENCE.md` has the authoritative table.

```bash
# tiwizi-sdk-js
npm ci --ignore-scripts && npm run build
npm test                  # SDK unit tests: 76 pass
npm run test:consumer     # packed-tarball SDK consumer: 17 pass
npm run demo:lifecycle    # 16-stage synthetic lifecycle; ends "16/16 steps verified"
npm run lint && npm run typecheck && npm run format:check

# tiwizi-server
node scripts/verify-vendor.mjs && npm ci --ignore-scripts && npm run build
npm run test:api          # HTTP API: 92 pass

# tiwizi-verifier
npm ci --ignore-scripts
npm run test:unit         # 70 pass
npm run typecheck && npm run lint

# tiwizi-conformance (this repository)
node scripts/verify-vendor.mjs && npm ci --ignore-scripts
npm test                  # conformance: 25 pass (+ 5 example tests: npm run test:examples)
```

The CLI's `npm run test:cli` (tiwizi-cli) runs 34 tests; on a machine without CI's isolated network namespace 27 pass and the 7 real-HTTPS runtime tests fail. That is expected locally and not a defect. The browser acceptance suite (61 tests, tiwizi-verifier) and the Docker quickstarts (tiwizi-server) run in CI; the quickstarts also run locally with Docker.

## 5. Try it with the CLI (synthetic)

In a tiwizi-cli checkout:

```bash
node scripts/verify-vendor.mjs && npm ci --ignore-scripts && npm run build
D=$(mktemp -d)
node packages/cli/bin/tiwizi.js init --config "$D/tiwizi.json"
node packages/cli/bin/tiwizi.js demo --config "$D/tiwizi.json" --json
```

`init` creates local SQLite stores and a synthetic key (mode 0600) under `$D`. The demo issues, exports and verifies one synthetic credential. Delete `$D` afterwards. Known CLI limits: `correct` is partial (it cannot complete), `validate` runs full schema and semantic validation on credential documents and a reduced field check on bare contribution files, and `issue` trusts an `approved: true` field in the local operator's request file.

## 6. Docker quickstarts

In a tiwizi-server checkout (the web quickstart also needs a tiwizi-verifier checkout next to it, or `TIWIZI_WEB_VERIFIER_CONTEXT`):

```bash
bash deploy/quickstart.sh          # reference server, 24 checks, removes everything at the end
WEB=1 bash deploy/quickstart.sh    # adds the Web Verifier, 31 checks
```

They generate a synthetic CA, certificates and tokens inside volumes. Nothing leaves your machine; nothing real is used. They are verified in CI (tiwizi-server `reference-deployment`, tiwizi-verifier `web-verifier-deployment`).

## 7. Where the evidence lives

| Question                                       | Document                                                                                                              |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| What exists and how well                       | `CAPABILITY_MATRIX.md` (private archive)                                                                              |
| Documentation errors found and fixed           | `DOCUMENTATION_AUDIT.md` (private archive)                                                                            |
| Spec versus implementation                     | tiwizi-spec `v0.1/SPECIFICATION_REVIEW.md`                                                                            |
| Release gates and who must approve             | governance `release/RELEASE_GATES_v0.1.md`, `publication/PUBLICATION_APPROVAL_MATRIX.md`                              |
| Standards test results                         | `reports/STANDARDS_CONFORMANCE_REPORT.md`, `reports/CONFORMANCE_MATRIX.md` (this repository)                          |
| Internal security assessment (not independent) | `INTERNAL_SECURITY_ASSESSMENT.md`, `SECURITY_REVIEW_CHECKLIST.md` (private archive)                                   |
| Threat model (unreviewed proposal)             | `docs/research/THREAT_MODEL.md` (private archive)                                                                     |
| Reference server operations                    | tiwizi-server `docs/`: `REFERENCE_SERVER.md`, `OPERATOR_GUIDE.md`, `BACKUP_AND_RECOVERY.md`, `DEPLOYMENT_SECURITY.md` |
| Web Verifier controls                          | tiwizi-verifier `docs/WEB_VERIFIER.md`, `docs/WEB_VERIFIER_SECURITY.md`                                               |
| Historical reports (do not edit)               | private archive (they link to private CI runs)                                                                        |

## 8. Rules

1. **Synthetic data only.** Never put real names, volunteer records, partner data or production keys into the repository, an issue or a report.
2. **No real keys or secrets.** If you find one in history, stop and report it privately; do not copy it.
3. **No public disclosure.** Do not publish findings, source, screenshots or the existence of unfixed issues until the founder agrees a disclosure plan. Do not test any system you do not own; testing is limited to processes you start yourself from this repository.
4. No denial-of-service testing against shared infrastructure; local load is fine.
5. Report through the private channel: **PLACEHOLDER: the founder designates it at engagement** (not a public issue tracker).

## 9. Finding template

```text
ID:            REV-<initials>-<nn>
Title:
Area:          core | sdk | cli | api | reference-server | web-verifier | docs | examples | spec
Severity:      critical | high | medium | low | informational
Status claimed: reproduced | source-inspection only | suspected
Affected:      file(s) and commit SHA
Description:
Reproduction:  commands, synthetic inputs only
Impact:        what an attacker or user gains
Suggested fix: (optional)
Evidence you did NOT collect: (be explicit about limits)
```

Severity guide: critical = forged acceptance or key disclosure; high = bypass of a documented control; medium = fail-open under an unusual configuration; low = hardening or documentation gap; informational = observation.

## 10. Checklist by area

- **Core and spec:** each MUST in the specification review has a test; unknown context, unpinned document and malformed status fail closed; unknown status is never `active`.
- **Verifier outcomes:** no combined "verified" result anywhere in SDK, CLI, API or web; presenter identity and claim accuracy are always `not_checked`.
- **Resolver:** SSRF, redirect, DNS rebinding, size and decompression limits; offline is the default.
- **Issuer lifecycle:** idempotency, overlap handling, correction and revocation crash recovery, single-writer lock, checkpoint rollback detection.
- **API:** authentication, permission checks, tenant isolation, request bounds, no caller-supplied approvals or policy.
- **Reference Server:** backup and restore fail-closed; non-root image; secrets not in images or logs.
- **Web Verifier:** origin policy, proxy assumptions, body deadline, cancellation, access gate fails closed, no secrets in browser bundles (`npm run check:bundles`), CSP, no storage or third parties.
- **Documentation:** every command runs as written; no claim of compliance, conformance, certification or npm availability.
- **Not reviewable here:** production key custody, HA, legal terms (counsel), independent interoperability (needs a second implementation).
