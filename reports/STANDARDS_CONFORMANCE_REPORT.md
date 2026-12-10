> **Historical checkpoint.** This report records the earlier standards review and is superseded by [`OFFICIAL_CONFORMANCE_REPORT.md`](OFFICIAL_CONFORMANCE_REPORT.md), which pins the official suite revisions, reports exact per-suite counts and states what is and is not claimed. Where the two differ, the newer report governs. The body below is unchanged.

# Standards Conformance Report — v0.1

Commit `d4bf7d84832d16f3dc3fee00e511917ee69e414b`; generated 2026-12-07
Toolchain: Node 24 (CI) / 26.13.1 local, TypeScript 5.9.3, `npm ci --ignore-scripts` reproducible, `tsc -p tsconfig.json` pass, `typescript-eslint 8.74.0` pass
Dependencies: see package-lock.json integrity pins; Deno lock `conformance/interop/deno.lock` v5 pinned jsr/npm
No claim of full W3C compliance based on dependency documentation alone — this report uses local adapters and recorded test-suite results.

## Normative references

- W3C Verifiable Credentials Data Model 2.0 — REC 15 May 2025
- W3C Verifiable Credential Data Integrity 1.0 — REC 15 May 2025
- W3C Data Integrity EdDSA Cryptosuites v1.0 — eddsa-rdfc-2022
- RDF Dataset Canonicalization 1.0 (RDFC-1.0) / URDNA2015
- W3C JSON-LD 1.1 Processing
- W3C Bitstring Status List v1.0
- RFC 3339 date-time, RFC 8174 MUST language
- JSON Schema 2020-12 (Ajv 8.20.0 + ajv-formats 3.0.1)

## Official test suites — pinning and adapters

| Standard                                | Official suite revision pinned                                                                                               | Local adapter                                                                                                                                 | Scope vendored                                                                                                                          | Result                                               |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| VC Data Model 2.0                       | Not vendored                                                                                                                 | `packages/core/src/schema.ts` Ajv2020 + `validateSemantics`                                                                                   | Empty `conformance/positive` `conformance/negative` (0 files)                                                                           | NOT EXECUTED — no W3C suite files present            |
| VC Data Integrity 1.0                   | Not vendored                                                                                                                 | `packages/verifier/src/verify.mjs` jsigs + DataIntegrityProof                                                                                 | Via `proof.test.mjs` + `status.test.mjs` with DB vc suites transitively                                                                 | PARTIAL — selected examples only                     |
| eddsa-rdfc-2022                         | Not vendored                                                                                                                 | `@digitalbazaar/eddsa-rdfc-2022-cryptosuite` 1.3.0 + `@digitalbazaar/data-integrity` 2.5.0                                                    | `conformance/fixtures/synthetic-proof.json` + `conformance/interop/herculas.ts` one-way Herculas 0.5.7                                  | PARTIAL — one direction synthetic only               |
| RDFC 1.0 (RDF Dataset Canonicalization) | W3C `rdf-canon` commit 5ffaaa13c0e19a2a2f9e60d0ecd9efaf3edab633 used in Rust branch `crates/ovp-crypto/examples/w3c_rdfc.rs` | Node side uses `rdf-canonize` 5.0.0 transitively (via eddsa-rdfc)                                                                             | Rust runner exits nonzero: 62/63 SHA-256 pass, 1 fail (test060 N-Quads escaping), skips SHA-384 test075, poison test074, identifier-map | FAILED (Rust) / NOT EXECUTED (Node)                  |
| JSON-LD Processing                      | Not vendored                                                                                                                 | `jsonld` 9.0.0 + `rdf-canonize` 5.0.0 via Digital Bazaar                                                                                      | `spec/v0.1/contexts/contribution.jsonld` @protected true                                                                                | PARTIAL — pinned contexts only; no remote retrieval  |
| Bitstring Status List v1.0              | Not vendored                                                                                                                 | `@digitalbazaar/vc-bitstring-status-list` 2.0.1 + `vc-bitstring-status-list-context` 1.1.0; `packages/verifier/src/status.mjs` verifyStatus   | `conformance/status.test.mjs` 7 tests + `conformance/issuance-lifecycle.test.mjs` status allocation                                     | PARTIAL — synthetic signed lists only                |
| RFC 3339                                | Not vendored (suite is documentation)                                                                                        | `packages/core/src/index.ts` timestamp regex + Date.parse checks; `ajv-formats` date-time; `validateSemantics` end>start validUntil>validFrom | `conformance/proof.test.mjs` invalid interval, excess minutes, expired, invalid calendar dates                                          | PARTIAL — full edge cases noted CONFORMANCE_MATRIX:6 |
| JSON Schema 2020-12                     | Draft 2020-12 https://json-schema.org/draft/2020-12/schema pinned in `credential.schema.json`                                | Ajv2020 `createShapeValidator` no remote schemas                                                                                              | Schema itself is the test target; `proof.test.mjs` missing field/unknown suite                                                          | VERIFIED for exercised examples                      |

## Test results matrix (Task 05 local)

| Suite / file                                                 | Applicable                                               | Passed      | Failed             | Unsupported                      | Not executed   | Reason for exclusion                                    |
| ------------------------------------------------------------ | -------------------------------------------------------- | ----------- | ------------------ | -------------------------------- | -------------- | ------------------------------------------------------- |
| `conformance/proof.test.mjs` (18 tests incl. 6 former TODOs) | 12 proof/schema/semantic                                 | 18          | 0                  | 0                                | 0              | Former TODOs now executable after synthetic reference   |
| `conformance/status.test.mjs` (7)                            | status active/revoked/tampered/stale/rollback/cache/race | 7           | 0                  | 0                                | 0              | —                                                       |
| `conformance/resolver.test.mjs` (8)                          | offline + HTTPS policy/transport pinning/TLS             | 8           | 0                  | 0                                | 0              | —                                                       |
| `conformance/issuance.test.mjs` (3)                          | reservations duplicate/overlap/concurrent                | 3           | 0                  | 0                                | 0              | —                                                       |
| `conformance/key-policy.test.mjs` (7)                        | historical auth/compromise/history rotation              | 7           | 0                  | 0                                | 0              | —                                                       |
| `conformance/issuance-lifecycle.test.mjs` (24)               | issuance/correction/revocation/publication               | 24          | 0                  | 0                                | 0              | —                                                       |
| `conformance/interop/herculas.ts` (Deno)                     | one-way synthetic proof                                  | 1 pass (CI) | 0                  | reverse verification unsupported | 1 (reverse)    | Shares Digital Bazaar libs; not independent             |
| W3C RDFC official vectors (Rust)                             | 64 vectors (63 SHA-256 + poison)                         | 62          | 1 fail + 2 skipped | SHA-384                          | poison skip    | SSI ssi-rdf 0.1.1 not RDFC-1.0 identical per appendix B |
| VC Data Model / Data Integrity official suites               | W3C suites not vendored                                  | —           | —                  | —                                | 2 suites whole | No suite files present; dependency docs not sufficient  |
| Total local applicable (node --test)                         | 67                                                       | 67          | 0                  | 0                                | 0              | Todo 0 after fix                                        |

## Adapter notes

- Minimal local adapters shape is `Verifier` (`packages/verifier/src/index.ts`), `StatusResolver`, `IssuanceStore`, `KeyHistory`, `createShapeValidator`. No W3C adapter beyond mapping credential fields to schema/semantic checks.
- `conformance/interop/herculas.ts` is the sole cross-library adapter: verifies `conformance/fixtures/synthetic-proof.json` via `jsr:@herculas/vc-suite-eddsa@0.5.7` then rejects tampered approvedMinutes=149.
- No official suite runner for JSON-LD / Bitstring / VC Data Integrity is configured; CI runs `deno run --frozen --lock=conformance/interop/deno.lock` only for the Herculas check.

## Verified defects fixed without weakening spec

- Schema `credential.schema.json` issuer format `uri` alone does not enforce https — fixed by adding `validIssuer` https check in `key-history.mjs` and `validatePublicMethod`; schema left as generic URI per VC DM, enforcement moved to controller validation.
- `ErrorCode` catalog 8 values incomplete vs runtime string errors — documented as provisional, not used to weaken throw sites.
- First-observation rollback blind spot — kept as documented limitation, not suppressed; `SqliteStatusStore` explicitly rejects same-time digest change as equivocation.
- `JSON.stringify` evidence digest fragility — documented, not canonicalized to avoid breaking existing attestations; noted as backlog.

## Exclusions — exact reasons

- Full W3C conformance not claimed: dependency documentation / selected passing examples insufficient.
- Positive/negative conformance fixtures empty — kept empty to avoid false conformance claim.
- Online resolver fixtures not executed without `enabled: true` allowlist — offline is default.
- Rust canonicalization test060 failure and poison skip are not excluded as pass — they are recorded as FAILED.

## Commands to reproduce

```
npm ci --ignore-scripts
npm run build
npm run typecheck
npm run lint
npm test                 # 67 pass / 0 fail / 0 todo
npm run poc
npm run demo:issuance
npm run demo:correction
npm run demo:resolver
npm run demo:key-rotation
npm run demo:lifecycle
npm audit --audit-level=high   # 0 vuln
deno run --frozen --lock=conformance/interop/deno.lock --node-modules-dir=none --allow-read=conformance/fixtures,node_modules/@digitalbazaar/credentials-context/contexts,spec/v0.1/contexts conformance/interop/herculas.ts  # one-way Deno
```

CI actions pinned: `actions/checkout@11d5960a326750d5838078e36cf38b85af677262`, `actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020`, `denoland/setup-deno@22d081ff2d3a40755e97629de92e3bcbfa7cf2ed`, `actions/setup-go@40f1582b2485089dde7abd97c1529aa768e1baff` (gitleaks v8.24.3).
