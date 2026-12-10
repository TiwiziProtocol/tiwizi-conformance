# Official conformance report — Tiwizi Protocol v0.1 (standards preparation)

Branch `feat/standards-conformance` (accepted baseline `2fd20e14e4102d228697aa7bd20a2f0e90fafd9b`), updated on
`feat/conformance-remediation` (accepted baseline `bf844fc1a6d7b14b0e822c3bf52bb3b45798fc6e`).
Private repository, synthetic data only. Final commit SHA and CI URL are recorded in
`DEVELOPER_PREVIEW_READINESS.md` (private archive) §"Standards and interoperability preparation"
(a report cannot contain the SHA of the commit that contains it).

## 0. Result units kept separate (conformance remediation, updated at the release candidate)

These are different kinds of test unit. **They are never added together and no conformance percentage is
computed from them.**

| #   | Unit                                            | Accepted baseline `bf844fc`                                         | Accepted remediation `1c44f6b`                                                                                         | What it is evidence of                                                                   |
| --- | ----------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | Library-level official cases (§3)               | 4,405: 3,374 passed, 299 failed, 730 not applicable, 2 not executed | 4,405: **3,379 passed, 294 failed**, 730 not applicable, 2 not executed                                                | Behaviour of third-party libraries (`jsonld`, `rdf-canonize`, `ajv`, `@digitalbazaar/*`) |
| 2   | Official protocol-interface test **files** (§5) | 23: 22 not executed, 1 not applicable                               | 23: 22 not executed, 1 not applicable (unchanged)                                                                      | Nothing yet: no W3C interface suite has been run                                         |
| 3   | Internal engineering test executions            | 474                                                                 | 474 preserved **+ 19 new regression tests** (conformance 77→95, CLI 31→32 per run; see DEVELOPER_PREVIEW_READINESS.md) | Tiwizi's own behaviour, written by the project                                           |
| 4   | Interoperability checks (Node↔Python)           | 26, one documented discrepancy                                      | **42, 0 discrepancies** (36 checks + 6 negative controls)                                                              | One independent code base, same project: not third-party approval                        |

**Release-candidate update.** The accepted remediation state (`1c44f6b`, a commit of the private development repository) is the table above: 3,379
passed / 294 failed, 494 internal executions, 42 interoperability checks, 299 baseline failures classified. The
release-candidate branch then fixed three further `format-date-time` cases (the schema's `date-time` format now
implements RFC 3339 exactly; see `SECURITY_REVIEW_REFRESH.md` SRR-02) and added the interface adapter:

| #   | Unit                                  | Release candidate                                                                                                                                                                                                |
| --- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Library-level official cases (§3)     | 4,405: **3,382 passed, 291 failed**, 730 not applicable, 2 not executed                                                                                                                                          |
| 2   | Official interface suites (§5)        | per-test run through the adapter: 59 + 44 tests, 0 diagnostic passes, 0 defect candidates ([report](../conformance/official/INTERFACE_ADAPTER_REPORT.md)); Bitstring Status List suite not executed (no licence) |
| 3   | Internal engineering test executions  | **507** = 494 + 13 (conformance 95→103, API 91→92, CLI 32→34 per run, run twice); confirmed only by the CI run in `RELEASE_CANDIDATE_READINESS.md`                                                               |
| 4   | Interoperability checks (Node↔Python) | 42, unchanged                                                                                                                                                                                                    |

The 299 baseline failures are classified in
[`conformance/official/PROFILE_IMPACT_MATRIX.md`](../conformance/official/PROFILE_IMPACT_MATRIX.md) (machine-readable:
`impact-classification.json`): at the accepted remediation 5 directly affected the profile (remediated), 10
potentially affected it, 20 are intentional security restrictions and 264 are outside the profile; after the
date-time fix 8 direct (all remediated) and 7 potential (mitigated or shown to have no exposure). None needs
further investigation.

## 1. Claim

**No W3C conformance claim is made, and none is supported by this report.**

- Every result below is either a result of a **third-party library** that Tiwizi depends on, or a result
  against **specification example vectors**. It describes those libraries, not the Tiwizi protocol.
- The three W3C **interface** suites (the only ones that exercise issuer/verifier _behaviour_) were **not
  executed** (§5). Tiwizi therefore has **no** official protocol-level result from any W3C suite.
- Every failure is recorded as **Failed**. A failure appearing in `conformance/official/expected-failures.json`
  means only that it has been reviewed and given a reason; it is still counted as failed. Upstream test vectors
  are fetched from pinned tarballs and are never edited.

Protocol conformance (what Tiwizi guarantees) and library conformance (what its dependencies pass) are kept
apart on purpose, in two layers:

| Layer        | Question answered                                                                                             | Evidence                                                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Library**  | Do the JSON-LD, canonicalization, schema and signing libraries Tiwizi uses behave as their standards require? | §3–§4 (vector suites run against the same libraries Tiwizi imports)                                                                                                                                                               |
| **Protocol** | Does a Tiwizi issuer/verifier behave as an official W3C harness expects?                                      | §5: **not executed**. Tiwizi's own behavioural checks: `npm test` (95), portable vectors, independent-stack interop (see [`INTEROPERABILITY_EVALUATION.md`](INTEROPERABILITY_EVALUATION.md)); none of these is an official suite. |

## 2. Pinned official material

Resolved 2026-12-09. Pins (commit, tarball SHA-256) are in [`conformance/official/pins.json`](../conformance/official/pins.json);
`node conformance/official/fetch.mjs` downloads each tarball, refuses on digest mismatch and never creates
symbolic links. Source URLs, licences and applicability are in [`conformance/official/INVENTORY.md`](../conformance/official/INVENTORY.md).

| Suite                                 | Repository                                                         | Commit                                     | Licence (read from pinned tree)                           |
| ------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------ | --------------------------------------------------------- |
| VC Data Model 2.0 test suite          | `w3c/vc-data-model-2.0-test-suite`                                 | `62836458636bd1b8309214626ec8fc85de43f8bd` | W3C 3-clause BSD or W3C Test Suite licence                |
| Data Integrity EdDSA test suite       | `w3c/vc-di-eddsa-test-suite`                                       | `1e86cc4ca16d77eb76cd15e3905a624bc16c0879` | BSD-3-Clause                                              |
| Bitstring Status List test suite      | `w3c/vc-bitstring-status-list-test-suite`                          | `960ab9a3ad275bb5e56dd3f300939f83cba759b7` | **none found in the pinned tree** (treated as unlicensed) |
| RDF Dataset Canonicalization tests    | `w3c/rdf-canon` (`tests/`)                                         | `5ffaaa13c0e19a2a2f9e60d0ecd9efaf3edab633` | W3C Test Suite licence or W3C 3-clause BSD                |
| JSON-LD 1.1 API tests                 | `w3c/json-ld-api` (`tests/`)                                       | `fd4f7eb41f679fb73a54923143c473c3a1d06093` | W3C dual test-suite licensing                             |
| JSON Schema Test Suite                | `json-schema-org/JSON-Schema-Test-Suite`                           | `e2a68a15cd490750fd6b95e604e4054d7d978d1f` | MIT                                                       |
| eddsa-rdfc-2022 specification vectors | W3C Recommendation 2025-05-15, Appendix B (spec text, not a suite) | page SHA-256 `d404f372…b5716eb`            | W3C document licence                                      |

There is **no** standalone "W3C Verifiable Credential Data Integrity" suite (the repository
`w3c/vc-data-integrity-test-suite` does not exist); Data Integrity is exercised only through per-cryptosuite
suites, here the EdDSA one.

## 3. Results — library layer

Reproduce: `node conformance/official/run-all.mjs` (exit 0 = no failure outside `expected-failures.json`;
exit 1 = unreviewed failure; exit 2 = infrastructure error). Raw per-test results are in
[`conformance/official/results/`](../conformance/official/results/); the machine-readable roll-up is
`results/SUMMARY.json`.

| Suite                                  | Total | Passed | Failed | Not applicable | Not executed |
| -------------------------------------- | ----: | -----: | -----: | -------------: | -----------: |
| RDFC-1.0 (stack default)               |    86 |     68 |     18 |              0 |            0 |
| RDFC-1.0 (`maxWorkFactor: 3`, same 86) |    86 |     86 |      0 |              0 |            0 |
| JSON-LD expand                         |   389 |    379 |     10 |              0 |            0 |
| JSON-LD compact                        |   247 |    243 |      4 |              0 |            0 |
| JSON-LD flatten                        |    58 |     55 |      3 |              0 |            0 |
| JSON-LD fromRdf                        |    54 |     47 |      7 |              0 |            0 |
| JSON-LD toRdf                          |   468 |    449 |     15 |              2 |            2 |
| JSON-LD html                           |    50 |      0 |      0 |             50 |            0 |
| JSON-LD remote-document                |    18 |      0 |      0 |             18 |            0 |
| JSON Schema 2020-12                    | 2,927 |  2,034 |    235 |            658 |            0 |
| eddsa-rdfc-2022 spec vectors (App. B)  |    22 |     18 |      2 |              2 |            0 |

Library-layer subtotal: **4,405** executions of **4,319** distinct test cases (the 86 RDFC tests are run in two
configurations): 3,382 passed, 291 failed, 730 not applicable, 2 not executed (the 24 "not executed" in
`SUMMARY.json`'s overall total include the 22 interface units of §5). All 291 failures are in
`expected-failures.json` with a reason; **0 unreviewed failures**. At the accepted baseline there were 299; the
5 that were fixed (4 URI, 1 date-time) were removed from the file and still appear, with their classification,
in `impact-classification.json`.

### 3.1 What the failures are

These are not hidden by the reason text; each failing test id and its reason is in
`conformance/official/expected-failures.json`.

- **RDFC-1.0, 18 failures with the stack default: intentional security restriction, retained.** All are the
  work-factor limit of `rdf-canonize` (default `maxWorkFactor = 1`): canonicalization of symmetric blank-node
  graphs is aborted rather than attempted. With `maxWorkFactor: 3` all 86 pass. The limit is **not** raised.
  `conformance/rdfc-profile.test.mjs` shows a schema-valid Tiwizi credential cannot reach it: 600 randomized
  schema-valid documents (credential and proof configuration) produce at most one blank node and canonize with
  `maxWorkFactor: 0` (no deep comparison allowed); the schema forbids every shape that could produce more than
  one (`additionalProperties: false`, pinned contexts, `_:` identifiers rejected); and a symmetric ten-node
  ring is still refused at the default, so the limit still fails closed on a hostile graph. The same file
  asserts that the library versions exercised are those in `package-lock.json`.
- **JSON-LD, 39 failures** (expand 10, compact 4, flatten 3, fromRdf 7, toRdf 15) in the `jsonld` library, now
  analysed against the frozen contexts (`PROFILE_IMPACT_MATRIX.md`). The stack calls only `toRDF` (canonization
  input) and `frame` (verification-method and controller documents); `compact`, `flatten` and `fromRDF` are
  never called on the issue or verify path. The pinned contexts use none of `@nest`, `@direction`, `@index`,
  `@list`, `@base`, `@language`, a context-level `@vocab`, or an `"@id": "@type"` definition. Result: 37
  outside the profile (some "guarded": the library fails to reject an invalid construct, but the schema and the
  two pinned context URLs refuse the document before JSON-LD sees it), and 2 entries (`tc038`, scoped contexts;
  expand and toRdf) classed "potentially affects" because the VC v2 context contains scoped contexts; the
  failing Bibframe pattern does not occur there and canonical bytes agree between `jsonld` and PyLD on all
  portable vectors. No claim is made that the library is right or wrong against the specification text.
- **JSON Schema 2020-12, 235 failures** (240 at baseline) in Ajv (`Ajv2020`): incomplete
  `$dynamicRef`/`$dynamicAnchor` (25+), `unevaluated*` edge cases (17), `$id` resolution (8), format
  validators where ajv-formats is stricter or looser than the suite (mostly `idn-hostname`, `hostname`,
  `email`, `iri`), and big-number comparisons (13). The profile schema uses the keywords `type`,
  `additionalProperties`, `required`, `properties`, `prefixItems`, `const`, `minItems`, `maxItems`, `minimum`,
  `minLength`, `maxLength`, `enum`, `pattern` and the formats `uri` and `date-time` only (computed from
  `spec/v0.1/schemas`). The only relevant failures were the **format** ones, and they were real:
  - `format-uri.json` (4): a non-numeric port, `http://[::ffff:01.2.3.4]`, brackets in a path segment and an
    unbracketed IPv6 host were accepted as URIs, so malformed identifiers passed issuance and verification.
    **Fixed:** the profile's single Ajv configuration (`createProfileAjv`) now also applies a strict RFC 3986
    check (`packages/core/src/uri.ts`); `01.2.3.4` stays valid because RFC 3986 admits it as a `reg-name`
    (the suite's contrary expectation is not a profile requirement).
  - `format-date-time.json` (4): the fifteen-nines-fraction case was **fixed** (a float parse rejected a valid
    timestamp); the other three (numeric offset without minutes, hour 24 with a leap second, invalid minute with offset) are
    still accepted by Ajv's format check but are refused by `validateSemantics`/`isRfc3339Timestamp` before
    signing and before verification. A standalone `validateSemantics` call and the CLI `validate` command did
    have gaps (calendar rollover such as 31 April and 29 February in a non-leap year, hour 24, and no
    start/end checks); both were **fixed**. Leap seconds and lowercase `t`/`z` remain rejected, as before: an
    existing fail-closed restriction, not changed. No new normative restriction was added: every rejected value
    is invalid under RFC 3986 or RFC 3339 (SPEC-003, SPEC-008, SPEC-009).
  - `required.json` / `properties.json` (5): Ajv treats inherited `Object.prototype` names differently. Verified
    not exploitable: keys named `__proto__`, `constructor`, `toString`, `hasOwnProperty` are refused at every
    level of a credential as unknown properties.
    Regression tests: `conformance/profile-validation.test.mjs` (13; 6 of the first 11 failed on the pre-fix
    code), `conformance/rfc3339.test.mjs`, and CLI test "3b".
- **eddsa-rdfc-2022 vectors, 2 failures** (B.1, B.2 `verify-vc-layer`): `@digitalbazaar/vc` rejects the
  specification's example credentials because their `issuer` is not the controller of the signing key
  (`Credential issuer must match the verification method controller`). The data-integrity proofs themselves
  verify, and signing reproduces the published `proofValue` byte for byte (the other 18 checks pass).
  This is a stricter application-layer policy in the library, recorded as a failure, not as a pass.

### 3.2 Not applicable (731 overall; 730 at library level) — justification

- **JSON-LD html (50), remote-document (18):** Tiwizi never reads JSON-LD embedded in HTML and never
  dereferences remote documents (all contexts are pinned and loaded offline).
- **JSON Schema (658):** 601 tests are excluded by the suite's own `compatibility` rule for the 2020-12
  dialect (applicable to other drafts only), 19 are tagged `format-annotation` (Tiwizi enables format
  _assertion_), and 38 are `proposals/` for features in no released dialect.
- **JSON-LD toRdf (2):** `CompoundLiteral` (`rdfDirection`) is not used by Tiwizi.
- **eddsa vectors (2):** B.3 is `eddsa-jcs-2022` and B.4 is `Ed25519Signature2020`; neither is in the Tiwizi
  profile.

### 3.3 Not executed (24) — explanation

- **JSON-LD toRdf (2)** — `t0118`, `te075`: generalized RDF with blank-node predicates cannot be parsed by
  `rdf-canonize`, so this adapter cannot perform the dataset-isomorphism comparison. Executing them needs a
  different comparison method; no result is claimed.
- **Interface suites (22)** — §5.

## 4. Results — specification vectors versus Tiwizi's own signing

The Appendix B `eddsa-rdfc-2022` vectors check that the Digital Bazaar stack Tiwizi signs with reproduces the
specification's intermediate hashes and `proofValue`. That is **library** evidence about the signing stack
(§3, last row). It is not a statement that Tiwizi credentials are "W3C conformant"; Tiwizi issues a restricted
profile (`VolunteerContributionCredential`) under a pinned context and schema.

## 5. Results — protocol layer (official interface suites)

| Suite                     | Test units | Passed | Failed | Not applicable | Not executed |
| ------------------------- | ---------: | -----: | -----: | -------------: | -----------: |
| W3C VC Data Model 2.0     |         14 |      0 |      0 |              0 |           14 |
| W3C Data Integrity EdDSA  |          6 |      0 |      0 |              1 |            5 |
| W3C Bitstring Status List |          3 |      0 |      0 |              0 |            3 |

"Test units" are the upstream **test files**; the individual test cases are generated at run time from
endpoint registrations and were **not enumerated**, so these are not comparable with the counts in §3.

**Update (release-candidate preparation).** A test-only adapter now runs the two licensed suites against the
real SDK; the table above counts upstream **files** and is kept as the baseline record. The per-test result is
in [`conformance/official/INTERFACE_ADAPTER_REPORT.md`](../conformance/official/INTERFACE_ADAPTER_REPORT.md):
`w3c-vcdm-2.0` 59 tests (0 diagnostic passes, 13 non-diagnostic passes, 46 profile restrictions);
`w3c-di-eddsa` 44 tests (0 diagnostic passes, 11 non-diagnostic, 2 without interaction, 15 profile
restrictions, 16 not run because the suite's setup issuance is outside the profile); no defect candidates. The
Bitstring Status List suite was **not executed** (no licence file in the pinned tree). The suites send generic
credentials, so these results are **not** evidence that the profile satisfies the properties under test.

**Why the baseline had no result.** These suites POST generic credentials to VC-API-style endpoints
(`/credentials/issue`, `/credentials/verify`, `/presentations/verify`) of an implementation registered in
`w3c/vc-test-suite-implementations`. Tiwizi exposes no such endpoints (its Reference Server API is `/v1/…`),
issues only one credential type under a pinned schema, and has no presentations. The `60-jcs-interop` file
targets `eddsa-jcs-2022`, outside the profile. The adapter adds the endpoints in a separate, test-only process
([design](../conformance/official/W3C_INTERFACE_ADAPTER_DESIGN.md)).

**Consequence.** The honest protocol-layer statement is: _the licensed official interface suites were run through a profile-faithful adapter; no property of the profile was positively confirmed by them, and no defect candidate appeared. No conformance claim follows._

## 6. Limitations

1. No official W3C behavioural suite has been run against Tiwizi (§5). No W3C conformance claim of any kind.
2. Library results describe `jsonld`, `rdf-canonize`, `ajv`, `@digitalbazaar/*`, not Tiwizi. They would
   change if those libraries are upgraded; the lock file pins the versions exercised.
3. JSON-LD failures are classified by impact on the profile, not judged against the specification text.
4. The Bitstring Status List suite has no licence in the pinned tree; only its file inventory and the reason
   for not executing it are recorded here, and no code from it is redistributed in the repository.
5. Results are from one platform (macOS, Node 24) plus the CI job on Linux; counts are identical by
   construction because suites are deterministic.
6. RDFC-1.0 passes completely only at `maxWorkFactor: 3`; the stack default refuses 18 graphs (§3.1). This is
   deliberate denial-of-service protection and is not raised; a schema-valid credential cannot reach it.
7. Nothing here closes a release gate; Gate C remains **PARTIAL** (see `RELEASE_GATES.md`).

## 7. Reproduce

```bash
npm ci --ignore-scripts && npm run build
node conformance/official/fetch.mjs            # pinned download + digest check
node conformance/official/run-all.mjs          # all suites; writes results/SUMMARY.json
node conformance/official/extract-eddsa-vectors.mjs --check   # re-fetch spec, compare vectors
node conformance/official/classify-impact.mjs --check          # impact classification of every failure is current
```

CI runs the same commands in the `standards-conformance` job and fails on any failure not recorded in
`expected-failures.json` (stale entries are printed as notes and do not fail the run).
