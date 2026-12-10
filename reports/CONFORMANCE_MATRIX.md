# Conformance matrix — internal development evidence

| Requirement                                                | Evidence                                      | Status                                                   |
| ---------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------- |
| Valid credential, missing fields, unsupported proof        | `conformance/proof.test.mjs`                  | VERIFIED for exercised examples                          |
| Interval, minutes, expiry                                  | semantic tests                                | PARTIAL: full RFC 3339 edge cases need independent tests |
| Signature, tamper, unauthorized key                        | synthetic Digital Bazaar signing/verification | VERIFIED within one library stack                        |
| Unknown context, oversized document                        | local negative tests                          | VERIFIED for exercised inputs                            |
| Malicious network resolver input                           | network disabled                              | PARTIAL: secure online resolution not implemented        |
| Revocation, stale/unavailable status                       | TODO tests                                    | NOT IMPLEMENTED                                          |
| Duplicate issuance, unapproved claims, correction recovery | contracts only; TODO tests                    | NOT IMPLEMENTED                                          |
| Key rotation and historical authorization                  | TODO test                                     | NOT IMPLEMENTED                                          |
| Cross-library verification                                 | none                                          | BLOCKED pending compatible independent implementation    |
| Conformance claim                                          | no full suite or independent verification     | BLOCKED                                                  |

## Continuation evidence

| Requirement                                               | Actual evidence                                             | Status                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------- |
| Signed list, revoked, stale, tampered, unavailable        | `conformance/status.test.mjs`; actual EdDSA-RDFC signatures | PARTIAL: full independent conformance not established             |
| Rollback                                                  | test with injected in-memory atomic observer                | PARTIAL: no persistent production observer or cache               |
| Durable reservations, approval, overlap, restart          | `conformance/issuance.test.mjs`; SQLite file                | PARTIAL: no multi-process tests, signer integration or correction |
| Unknown targets and resource bounds                       | `conformance/resolver.test.mjs`                             | VERIFIED offline; online resolver NOT IMPLEMENTED                 |
| Rotation, historical keys, correction, remote DNS attacks | prior TODO tests remain                                     | NOT IMPLEMENTED                                                   |

## Engineering closure continuation

| Requirement                         | Evidence                                                                       | Status                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Persistent status history/cache     | signed status test, restart, expiry, equal-time equivocation, two-process race | PARTIAL: trusted backup/first-observation limitation; cache bounded, observations retained |
| Multi-process issuance reservation  | two process test                                                               | PARTIAL: activation and recovery remain unimplemented                                      |
| Historical key policy               | separate evidence-policy unit tests                                            | PARTIAL: no trusted evidence provider or verifier integration                              |
| Cross-suite proof                   | pinned Deno Herculas fixture and tamper test                                   | PARTIAL: one direction and shared Digital Bazaar canonicalization libraries                |
| Full synthetic correction lifecycle | `npm run demo:correction`; `conformance/issuance-lifecycle.test.mjs`           | LOCAL PASS: signed publication readback, recovery and isolation; final commit CI required  |

## Task 01 issuance evidence

| Requirement                                                                                                  | Evidence                                                            | Status                                    |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ----------------------------------------- |
| Approval, tenant authorization, schema/semantic validation                                                   | `conformance/issuance-lifecycle.test.mjs`                           | VERIFIED for tested synthetic inputs      |
| Signed-byte proof, authorized key, identifier, subject, contribution and status allocation before activation | same test; mismatched claims are re-signed by an authorized key     | VERIFIED for tested synthetic inputs      |
| Signed active status required at activation and export                                                       | same test; absent, tampered, revoked and rollback evidence rejected | VERIFIED for tested synthetic inputs      |
| Immutable drafts, crash retry, restart, multi-process duplicate issuance                                     | same test and `conformance/issuance.test.mjs`                       | VERIFIED for tested scenarios             |
| Synthetic separate-process restart demonstration                                                             | `npm run demo:issuance`                                             | VERIFIED locally; final CI must also pass |

The issuer's internal `active` state is not a statement of current external status. Fresh signed status must be presented and checked on every export. The remaining conformance TODOs concern status lifecycle, correction, key rotation and online resolution, not duplicate issuance.

### Task 02 synthetic correction and revocation

The lifecycle tests exercise signed outbox publication, verified readback, standalone revocation, correction activation, retry and crash recovery, multiple-process contention, tenant/issuer boundaries, stale and altered evidence, rollback, and prior revocation preservation. The demo performs the 120-minute to 90-minute synthetic correction across a separate process restart. Local acceptance passes; final-commit CI remains required before declaring Task 02 verified. The publisher, authorization callback, signer, SQLite state and pinned document loader are trusted reference boundaries. Earlier tables describe historical checkpoints. Separate trust, identity and claim-accuracy outcomes remain `not_checked`.

### Task 03 HTTPS resolver reference

The opt-in resolver has local tests for URL and DNS policy, public-address classification, rebinding and mixed answers, real TLS pinning and certificate/hostname verification, redirect and encoding rejection, response limits and timeouts, cache bounds, pinned contexts and offline isolation. The synthetic HTTPS demo checks verified proof and signed status, invalid and stale evidence, rollback and unavailability. These are local results; final-commit CI remains required for verification. The earlier offline-only entries are retained as historical checkpoints. The six broad TODOs remain until their full acceptance criteria, including production-grade and independent review where stated, are met.

### Task 04 synthetic key lifecycle reference

`conformance/key-policy.test.mjs` covers strict public methods and controllers, scoped history, concurrent updates, rollback checkpoints and authority key independence. `conformance/issuance-lifecycle.test.mjs` exercises actual Ed25519 evidence, signature verification, rotation, missing and altered evidence, key compromise and revocation, tenant binding, restart and signed-status compatibility. `npm run demo:key-rotation` demonstrates the principal scenario. Local results pass in the reference scope; final-commit CI is required for verification. The six broader TODOs remain until their complete criteria are met. Earlier matrix entries are retained as historical checkpoints.

## Task 05: Core Foundation Closure

| Requirement                        | Evidence                                                                                                                                                                                                                                      | Status                                           |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Integrated lifecycle 16 stages     | `npm run demo:lifecycle` 67 pass demo; `examples/lifecycle-demo.mjs` 14-22 steps covering issuer/key, approval, issuance, export, offline/HTTPS verification, correction, outage/recovery, rotation, historical evidence, compromise, restart | LOCAL PASS; final CI required                    |
| Revoked/stale/unavailable status   | `conformance/status.test.mjs` 7 tests + lifecycle revoked/active                                                                                                                                                                              | VERIFIED synthetic                               |
| Correction consistency             | `conformance/issuance-lifecycle.test.mjs` 24 tests + `proof.test.mjs` now 6 executable (was todo)                                                                                                                                             | VERIFIED synthetic                               |
| Key rotation + historical evidence | `conformance/key-policy.test.mjs` 7 + lifecycle historical evidence with synthetic authority + compromise                                                                                                                                     | VERIFIED synthetic; production timestamp BLOCKED |
| DNS rebinding + remote resolution  | `conformance/resolver.test.mjs` 8 tests + SSRF/rebinding controls                                                                                                                                                                             | VERIFIED synthetic; pen-test BLOCKED             |
| Standards conformance              | `STANDARDS_CONFORMANCE_REPORT.md` pinned revisions, 67 applicable passed, Rust RDFC 62/63 fail test060                                                                                                                                        | PARTIAL                                          |
| Developer foundation               | `packages/*/package.json` exports, `eslint.config.js` TS lint, `.nvmrc` 24, `npm audit` 0 vuln, pinned CI                                                                                                                                     | VERIFIED synthetic                               |

Earlier matrices retained as historical checkpoints. 6 former TODOs in `proof.test.mjs` now executable (67 pass 0 todo).
