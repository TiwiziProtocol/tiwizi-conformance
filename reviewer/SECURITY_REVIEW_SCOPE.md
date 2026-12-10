# Security review scope (proposed)

For an **independent** reviewer engaged by the founder. The project's own assessments
(`INTERNAL_SECURITY_ASSESSMENT.md` (private archive), `SECURITY_REVIEW_REFRESH.md` (private archive)) are
**not** independent audits and must not be cited as one. Synthetic data only; see the rules in
[`REVIEWER_ONBOARDING.md`](REVIEWER_ONBOARDING.md).

## In scope

Paths in this table are the former single-repository paths. `packages/{core,issuer,verifier,sdk}` are in
tiwizi-sdk-js, `packages/cli` in tiwizi-cli, `packages/api` and `deploy/` in tiwizi-server, `web/verifier`
at the root of tiwizi-verifier and `spec/v0.1` in tiwizi-spec (see the map in
[`REVIEWER_ONBOARDING.md`](REVIEWER_ONBOARDING.md)).

| Area                         | Primary code                                                                    | What to try to break                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Credential validation        | `packages/core/src/{schema,uri,index}.ts`, `spec/v0.1/schemas`                  | Malformed URIs and timestamps through issuance and verification; unknown properties; Object.prototype keys |
| JSON-LD and canonicalization | `packages/core`, `@digitalbazaar/*` use                                         | Unpinned context, safe-mode bypass, undefined-property injection, blank-node and work-factor limits        |
| Proof and key authorization  | `packages/verifier/src/{verify,key-policy,key-history,historical-evidence}.mjs` | Accepting a credential signed by an unauthorized, retired or compromised key; backdating                   |
| Status lists                 | `packages/issuer`, `packages/sdk` (status checks)                               | Rollback, equivocation, stale list accepted, bit-index confusion                                           |
| HTTPS retrieval              | `packages/sdk` resolver, `packages/cli`, verifier runtime                       | SSRF, redirect, DNS rebinding, size and time limits, TLS validation                                        |
| HTTP API                     | `packages/api/src`                                                              | Tenant isolation, permission bypass, idempotency, request bounds                                           |
| Issuer lifecycle             | `packages/issuer`, `packages/api/src/lifecycle.ts`                              | Crash recovery, double issuance, lost revocation, non-atomic publication                                   |
| Backup and restore           | `BACKUP_AND_RECOVERY.md`, CLI and API commands                                  | Path traversal, partial restore, secrets in backups                                                        |
| Web Verifier                 | `web/verifier`                                                                  | Origin policy, gate, body limits, CSP, secrets in bundles                                                  |
| Supply chain and build       | `package-lock.json`, `.github/workflows`, Dockerfiles, `scripts`                | Unpinned or mutable inputs, privilege in CI, secret leakage                                                |

## Out of scope

Production key custody and HSMs, high availability, legal questions (licences, trademark, privacy law),
partner integrations, real data, denial-of-service testing against shared infrastructure, anything
needing a public deployment, and the protocol decisions that are pending the founder
(governance `pending/FOUNDER_DECISION_REGISTER.md`) except to comment on their security
implications.

## Known limitations to read first

`RELEASE_CANDIDATE_READINESS.md` (private archive) section "Known limitations", the CLI limits in
`CAPABILITY_MATRIX.md` (private archive), and the trust limits in
[`TRUST_AND_AUTHORIZATION_MODEL.md`](TRUST_AND_AUTHORIZATION_MODEL.md).

## Deliverables requested

Findings using [`FINDING_TEMPLATE.md`](FINDING_TEMPLATE.md), a statement of what was **not** examined, and a
retest of remediations using [`REMEDIATION_TEMPLATE.md`](REMEDIATION_TEMPLATE.md).
