# W3C interface-suite adapter: design and feasibility

Status: **implemented in release-candidate preparation** (`conformance/official/interface-adapter/`). The
design below was written first and is kept as written; the measured outcome is in
[`INTERFACE_ADAPTER_REPORT.md`](INTERFACE_ADAPTER_REPORT.md). Where this document says "will", the adapter now
does it; where it makes a prediction (section 4), the report records whether the prediction held.

## 1. What the suites require

The three suites are mocha programs that talk to an implementation over HTTP. They read implementations from
`vc-test-suite-implementations` (installed from its `main` branch by each suite's `pretest` script; commit
`e39022e808515d3095180032bb3fcf2e1bd754e2` was `main` on 2026-09-01) or from a `localConfig.cjs`.

| Suite (pinned in `pins.json`)         | Test files |                                  `it` blocks | Needs                                                                                            |
| ------------------------------------- | ---------: | -------------------------------------------: | ------------------------------------------------------------------------------------------------ |
| `vcdm20-test-suite`                   |         14 |                                     about 69 | `POST /credentials/issue`, `POST /credentials/verify`, `POST /presentations/verify`; tag `vc2.0` |
| `vc-di-eddsa-test-suite`              |          6 | few (tests are generated per implementation) | issuer and verifier for `eddsa-rdfc-2022` and `eddsa-jcs-2022`, `did:key` issuers                |
| `vc-bitstring-status-list-test-suite` |          3 |                                           27 | issuer and verifier tagged `BitstringStatusList`                                                 |

Request and response shapes are those of the VC API: issue takes `{credential, options}` and returns
`{verifiableCredential}`; verify takes `{verifiableCredential, options}` and returns success or an error
status. Most inputs are generic credentials (`did:example` subjects, no Tiwizi type, one context).

## 2. Why a naive run would mostly fail, and why that is not a defect

The Tiwizi profile deliberately issues and verifies one credential type with two pinned contexts, an opaque
URI subject, `eddsa-rdfc-2022` only, and no `eddsa-jcs-2022`, no presentations and no envelopes
(`spec/v0.1`). A generic suite input such as `credential-ok.json` is refused by profile validation. That is
correct behaviour. The adapter must therefore **never** make the profile accept it.

Each suite outcome is classified before it is reported:

| Class                    | Definition                                                                                                                                                               | Counted as                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Profile restriction      | The input is outside the profile (other type, context, issuer form, cryptosuite, presentation, envelope) and the implementation refuses it the way the profile requires. | not a defect; reported as "restricted by profile", with the profile rule cited |
| Implementation defect    | The input is inside the profile and the implementation mishandles it (wrongly rejects, wrongly accepts, wrong proof, wrong status result).                               | defect; must have a regression test                                            |
| Suite/harness limitation | The test cannot address the implementation (needs `did:key` resolution, a live registry, unavailable network).                                                           | not executed, with reason                                                      |
| Needs profile decision   | The only way to pass is a change to a frozen requirement.                                                                                                                | recorded, **not** acted on; goes to the pending decision papers                |

A pass is reported as a pass. No result is converted into a conformance percentage.

## 3. Adapter architecture (test-only)

```text
mocha suite (upstream, unmodified, pinned tarball)
        |  HTTP, 127.0.0.1 only
        v
conformance/official/interface-adapter/   <- separate directory, separate process, not a workspace package
        |  in-process calls
        v
@volunteer-protocol/sdk  (issueCredential, verifyCredentialWrapper) with the profile's own validation
```

Rules:

1. **Never in the production reference server.** `packages/api` and `packages/cli` get no new route, flag or
   import. The adapter is outside every published `files` list and every Docker image; a test (step 3 below) will assert that
   `packages/api` contains no `/credentials/issue` or `/credentials/verify` route.
2. **No bypass.** The adapter calls the same SDK functions as production, with the same schema, semantic and
   key-policy checks. It has no "permissive" option, no schema override, no extra contexts, no relaxed
   resolver. Rejections are translated into the VC API error shape, never swallowed.
3. **Ephemeral and synthetic.** Keys are generated per run and held in memory; the issuer is a synthetic
   `https://issuer.example` controller document served by the adapter; the status list is generated in memory.
   Binds to loopback only; exits when the suite exits.
4. **Upstream tests unmodified.** The only injected file is the git-ignored `localConfig.cjs` that the suites
   document for this purpose. Pinned tarball hashes are verified by `fetch.mjs` before use.
5. **Pin the registry.** Because `pretest` installs `vc-test-suite-implementations` from `main`, the harness
   runs `mocha` directly (skipping `pretest`) against a registry checked out at a pinned commit that is added
   to `pins.json`. Until that pin exists a run is not reproducible and must not be reported as evidence.
6. **Translate, do not extend.** Verify maps the SDK outcome (`proof`, `issuerAuthorization`, `status`,
   `issues`) to the suite's response. Status "unknown", "stale" or "revoked" is an error response, as in
   production policy.

## 4. Expected outcome (prediction, to be tested, not a result)

- `vcdm20-test-suite`: most issuer tests send inputs outside the profile and would be classed "profile
  restriction". The tests whose inputs are profile-valid (required properties, validity period, status entry,
  proof presence) are the meaningful ones.
- `vc-di-eddsa-test-suite`: `eddsa-jcs-2022` tests and `did:key` issuer tests are outside the profile
  (restriction). `eddsa-rdfc-2022` verification of tampered proofs is in scope and overlaps with the portable
  tamper vectors.
- `vc-bitstring-status-list-test-suite`: in scope for the status entry and list algorithm; the profile's
  stricter freshness and equivocation handling would show as differences classed by section 2.

## 5. Licensing

- `vcdm20-test-suite` and `vc-di-eddsa-test-suite` carry the W3C 3-clause BSD / W3C Test Suite License. They
  are downloaded at run time from the pinned tarball, verified by hash and not modified.
- `vc-bitstring-status-list-test-suite` has no `LICENSE` file in the pinned tree. Its code and data are
  **not copied into this repository**, not redistributed and not committed; a run would use a fresh download
  only, and results record counts and test titles only. This is the existing evidence position in
  `OFFICIAL_CONFORMANCE_REPORT.md` and `INVENTORY.md`; this design does not change it.
- The adapter is Tiwizi code and carries the repository's licence. Nothing here is final relicensing.

## 6. What a result would mean

A self-run of these suites by the project is internal engineering evidence. It is not independent
verification, not a W3C interoperability report, not listing in any W3C implementation report, and does not
close any external gate in `RELEASE_GATES.md`. Wording is fixed in advance: "ran the pinned W3C suites
against the profile-faithful adapter; N passed, N profile restrictions, N defects, N not executed".

## 7. Work plan (done, with one deviation)

1. Pin the registry commit; extend `fetch.mjs` and `pins.json`.
2. Adapter skeleton with the two endpoints and a loopback guard; unit tests for the error translation.
3. Test asserting the reference server has no generic issuance route.
4. Classifier mapping each suite test to a class in section 2, with the profile rule as evidence, in the same
   style as `PROFILE_IMPACT_MATRIX.md`.
5. ~~A manually dispatched CI job.~~ Deviation: the run is a step of the existing `standards-conformance` job
   (`npm run test:interface`), and its deterministic result file is diffed against the committed copy, so the
   ten required jobs are unchanged and the evidence cannot drift silently. Item 4 became the classifier in
   `interface-adapter/run.mjs`; the Bitstring Status List suite is not run (section 5, no licence).

Stop condition: any step that would need a profile change, a licence decision or public disclosure is
recorded and not performed.
