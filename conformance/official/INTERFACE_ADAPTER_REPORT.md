# W3C interface suites through the test-only adapter: result

**Internal engineering evidence. Not a W3C conformance claim, not an implementation report, not independent verification.** The design is in [W3C_INTERFACE_ADAPTER_DESIGN.md](W3C_INTERFACE_ADAPTER_DESIGN.md). The machine-readable result, per test, is [results/w3c-interface-adapter.json](results/w3c-interface-adapter.json); CI re-runs the adapter and fails if that file differs.

## 1. What was run

| Suite                                                      | Pinned revision (`pins.json`) | Licence in pinned tree | Executed          | Tests enumerated |
| ---------------------------------------------------------- | ----------------------------- | ---------------------- | ----------------- | ---------------: |
| `w3c-vcdm-2.0`                                             | `62836458636b…`               | BSD-3 / W3C            | yes               |               59 |
| `w3c-di-eddsa`                                             | `1e86cc4ca16d…`               | BSD-3 / W3C            | yes               |               44 |
| `w3c-bitstring-status-list`                                | `960ab9a3ad27…`               | **none**               | **no**            |                — |
| `vc-test-suite-implementations` (registry the suites load) | `e39022e80851…`               | BSD-3 / W3C            | used as a library |                — |

The Bitstring Status List suite was **not downloaded into a work copy, not run and not redistributed**, because its pinned tree has no licence file. The registry is pinned too (previously the suites installed it from the tip of `main`). Upstream test files are copied unmodified from the digest-verified tarballs into a throw-away directory; only that copy's package metadata is edited so the pinned registry is used. A mocha root hook only reports the current test title to the adapter; it changes no test.

The adapter calls the real SDK (`issueCredential`, `exportCredential`, `verifyCredentialWrapper`) with the profile's own validation and an ephemeral synthetic key. It has no permissive mode; it can only refuse more than the SDK. It starts only with `TIWIZI_INTERFACE_ADAPTER=1`, never with `NODE_ENV=production`, only on loopback, and is in no package, file list or image (tests: `conformance/interface-adapter.test.mjs`).

## 2. Result (Node 24, as in CI)

| Class                      | `w3c-vcdm-2.0` | `w3c-di-eddsa` | Meaning                                                                                                                                                         |
| -------------------------- | -------------: | -------------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PASS_DIAGNOSTIC`          |              0 |              0 | Profile-valid input accepted by the real SDK path. **None of the upstream tests sends one.**                                                                    |
| `PASS_NON_DIAGNOSTIC`      |             13 |             11 | Passed only because the profile refuses input outside it. Says nothing about the property under test.                                                           |
| `PASS_NO_INTERACTION`      |              0 |              2 | Passed without any adapter request.                                                                                                                             |
| `FAIL_PROFILE_RESTRICTION` |             46 |             15 | Every input was outside the profile (other type, DID subject, one context, multiple proofs, presentations) and refused. A deliberate restriction, not a defect. |
| `NOT_RUN_HOOK_FAILURE`     |              0 |             16 | The suite's before-all hook issues a generic credential, the profile refuses it, so the tests did not run.                                                      |
| `FAIL_DEFECT_CANDIDATE`    |              0 |              0 | A profile-valid input was mishandled, or the adapter errored.                                                                                                   |
| `FAIL_UNCLASSIFIED`        |              0 |              0 | Needs manual investigation.                                                                                                                                     |
| **Tests**                  |         **59** |         **44** |                                                                                                                                                                 |

Adapter-level setup requests: 1 and 8, none accepted.

## 3. What this does and does not show

- The prediction in the design held: the suites send generic credentials, so the run is dominated by profile restrictions. **No implementation defect candidate was found, and no property of the profile was positively confirmed by these suites.** The 24 passes are not conformance evidence.
- The profile-valid behaviours (issue, verify, tamper detection, status) are covered by the portable vectors, the independent-implementation checks and the specification's own Appendix B vectors, not by this run.
- Nothing was relaxed to improve the numbers. Making the passes diagnostic would require the profile to accept generic credentials, which is a founder decision (DP-9) and not done.
- `eddsa-jcs-2022`, `did:key` issuers, presentations, multiple proofs and `previousProof` are outside the profile.

## 4. Reproduce

```bash
npm ci --ignore-scripts && npm run build
npm run test:interface        # Node 24 only
git diff --exit-code -- conformance/official/results
```

Node 24 is required: on Node 26 the registry's nested `undici` 6 is incompatible with the built-in `fetch` and the Data Integrity suite cannot reach the adapter (it reports hook failures), so the committed result is the Node 24 one. `TIWIZI_KEEP_WORK=1` keeps the throw-away suite copy for debugging.
