# Interoperability evaluation — Tiwizi Protocol v0.1

Branch `feat/standards-conformance`, updated on `feat/conformance-remediation`. Private repository, synthetic data only.

> **Remediation update.** The one discrepancy recorded below (`tampered-undefined-property`) has been
> remediated **in the Python evaluation harness** (§3.2). The 26-check result below is the accepted baseline; the
> current run has 42 checks and no known discrepancy. This is the same engineering effort checking its own
> harness, not independent third-party approval, and Gate D remains BLOCKED.

**Gate D (independent interoperability) remains BLOCKED.** This document records what was demonstrated, how
independent it really is, and what is still required. Nothing here is an independent third-party review.

## 1. Two different things called "independent"

| Term                               | Meaning                                                                                                                                                                                                | Status here                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| **Implementation independence**    | A second verifier/issuer written separately: different code base, language and (ideally) RDF/crypto libraries. Shows that the specification and vectors, not one library's quirks, determine outcomes. | **Partly demonstrated** (Python, §3).    |
| **Independent third-party review** | A party with no stake in Tiwizi builds or reviews an implementation from the published specification and reports the result.                                                                           | **Does not exist.** Required for Gate D. |

The Python implementation in §3 was written by the Tiwizi engineering effort. It is useful evidence about the
specification and the vectors. It is not evidence that anyone outside the project can implement the
specification from its text.

## 2. Existing evidence (reviewed, not resumed)

| Evidence                                                                                                                                                                                    | What it shows                                                                                    | Why it does not close Gate D                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deno: [`conformance/interop/herculas.ts`](../conformance/interop/herculas.ts), `jsr:@herculas/vc-suite-eddsa@0.5.7`, lock `conformance/interop/deno.lock`, runs in the `cross-suite` CI job | A different **signature library** verifies one synthetic proof and rejects a tampered copy.      | One direction only; uses Digital Bazaar `jsonld` and `rdf-canonize` transitively, so canonicalization is the **same stack**. Does not check key authorization or status. Package last pushed 2025-03-17 (repository metadata).                                                                                                                                                                                                                                                                                         |
| Rust (`origin/feat/rust-core`, **paused, not modified, not resumed**)                                                                                                                       | Two-way synthetic proof experiment; official RDFC vectors run against `ssi-rdf` (62 of 64 pass). | Recorded in `RELEASE_GATES.md` Gate D and `STANDARDS_CONFORMANCE_REPORT.md`: `ssi-rdf` 0.1.1 fails RDFC test060 and skips the poison test; `cargo audit` reports two RustSec vulnerabilities (crypto-bigint, curve25519-dalek) reachable through `ssi` version ranges and nine unmaintained crates; a candidate (`affinidi` 0.10.0) lacks a loader for the `urn:` profile context. No Rust toolchain is installed in this environment, so those findings were **not** re-run; they are taken from the earlier reports. |

Decision: do not resume Rust. Its blockers are dependency-level, and the independent evidence is better
obtained from candidates with a maintained RDFC/JSON-LD processor (§4).

## 3. Demonstrated: Tiwizi (Node) ↔ separately written Python implementation

Code: [`conformance/interop/independent/`](../conformance/interop/independent/). Run:
`node conformance/interop/independent/run.mjs` (needs `npm run build`, Python ≥ 3.9; installs
`requirements.txt` with `pip --require-hashes`, then runs offline; every unknown URL is refused).

| Component               | Tiwizi reference                                   | Independent implementation                      |
| ----------------------- | -------------------------------------------------- | ----------------------------------------------- |
| Language                | TypeScript on Node 24                              | Python 3 (`tiwizi_independent.py`, ≈ one file)  |
| JSON-LD / canonization  | `jsonld`, `rdf-canonize` (Digital Bazaar, JS)      | PyLD 2.0.4 (BSD-3-Clause)                       |
| Ed25519                 | `@digitalbazaar/ed25519-multikey` over `@noble/*`  | PyNaCl 1.6.2 (libsodium; Apache-2.0)            |
| Status list, key checks | `@digitalbazaar/vc-bitstring-status-list`, own SDK | Written from the specification in the same file |

**Limits of this independence (do not overstate).**

1. **Same organisation upstream.** PyLD is maintained by Digital Bazaar, who also maintain the JavaScript
   libraries. The _code bases_ are separate; the _maintainers_ overlap. A shared misreading of the
   specification by that organisation would not be caught.
2. **Same authors for the glue.** The Python adapter and the Tiwizi reference were written by the same
   effort.
3. **URDNA2015, not RDFC-1.0.** PyLD 2.0.4 implements the algorithm under its earlier name; results are
   identical on these inputs, which have no symmetric blank-node structure. This was not tested against the
   RDFC-1.0 official suite. The repository metadata shows a later PyLD release tag (`v3.3.0`, 2026-09-02); it
   was **not evaluated** and may change both points.
4. **No JSON-LD safe mode in PyLD.** PyLD drops terms that no context defines. At baseline the Python verifier
   therefore could not detect an injected undefined property (discrepancy, §3.1). The harness now implements an
   equivalent check itself (§3.2); PyLD is unchanged.
5. Only the Tiwizi profile is exercised, with Tiwizi's pinned contexts and its fixed `now`.

### 3.1 Baseline results (26 checks, all agree except one recorded discrepancy)

Raw output: `conformance/interop/independent/results/latest.json`.

| Demonstration requested                                     | Where                                                                                                                        | Result                 |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Tiwizi-issued credential verified by another implementation | `tiwizi-issued-verified-by-independent / authentic-active` (a credential issued **in the run** by the SDK, with a fresh key) | pass                   |
| Independently issued credential verified by Tiwizi          | `independent-issued-verified-by-tiwizi / authentic-active`                                                                   | pass                   |
| Tampered credential rejected                                | `…-independent / tampered-rejected`, `…-by-tiwizi / tampered-rejected`, plus 7 `tampered-*` portable vectors                 | pass (both directions) |
| Signed status-list verification                             | portable status-list vectors (valid, unauthorized signer, tampered bits, stale) and publication-completed check              | pass                   |
| Revoked credential detected                                 | `revoked-detected` (both directions) and portable `revoked`, `correction-original-revoked`                                   | pass                   |
| Rollback / equivocation handling                            | 4 portable sequences (rollback hides revocation, older list, same-time different content, forward progress)                  | pass                   |

Totals from the run: 26 passed, 0 failed, **14 cross-implementation agreements on the full outcome triple**
(proof, issuer authorization, status) for the portable single vectors, and **1 known discrepancy**:
`tampered-undefined-property`. Tiwizi rejects it (JSON-LD safe mode plus schema validation); the Python
implementation accepts the proof because the undefined term is silently dropped before signing and
verification. That is a real interoperability finding: **a verifier without safe mode cannot be considered
conformant on this vector**, and the specification should require safe mode or equivalent (see
`SPECIFICATION_REVISION_PROPOSAL.md`, verifier responsibilities).

### 3.2 Remediation of the discrepancy (conformance remediation branch)

**Cause.** JSON-LD expansion silently discards a property whose term no active context defines. A discarded
property is not part of the RDF dataset, hence not part of the signed bytes, so it can be added after signing
without breaking the proof. The TypeScript stack refuses this through JSON-LD safe mode (and the schema's
`additionalProperties: false`); PyLD 2.0.4 has no safe mode.

**Harness fix** (`conformance/interop/independent/tiwizi_independent.py`, `assert_all_properties_defined`): before
every canonicalization the document is expanded with the pinned offline loader, and the number of properties
in the input (anywhere in the tree, excluding `@context` and the `id`/`type` aliases) is compared with the
number that survive expansion. Any shortfall raises `UndefinedPropertyError`, reported as
`PROOF_ERROR:UndefinedPropertyError`: the document is never "valid". It applies to the credential and to the
proof configuration, which is canonicalized separately.

**Targeted regression vectors** (all `requiresJsonLdSafeMode`, expected `CREDENTIAL_INVALID`; added without
changing any existing vector): `tampered-undefined-top-level`, `-in-subject`, `-in-status`, `-in-proof`,
plus `tampered-defined-unsigned-property` (a term the VC 2.0 context _does_ define, added after signing: it
changes the canonical form, so it fails on its signature even without safe mode).

**Evidence it is the check that refuses them.** `run.mjs` section `independent-safe-mode` asserts the five
undefined-property vectors fail with `UndefinedPropertyError`; section `independent-safe-mode-negative-control`
runs the harness with the check switched off (`--negative-control-no-safe-mode`) and asserts the same five vectors
then verify (the original discrepancy) while the defined-but-unsigned property still fails.

**Current result:** 42 checks, 0 failed, 20 of 20 portable single vectors agree on the full outcome triple,
0 known discrepancies. The expected-disagreement allow-list in `run.mjs` is now empty, so any new
disagreement fails the run. The portable vectors grew from 27 to 32 files (30 evaluations, 150 assertions);
no existing vector file changed.

**What this does not show.** It does not make the Python code an independent third-party implementation
(same effort, and PyLD is maintained by the same organisation as the JavaScript libraries); the count heuristic
is a harness safeguard, not a normative statement of safe mode; and the specification text on safe mode is
still the pending decision (`SPECIFICATION_REVISION_PROPOSAL.md`).

Where the two implementations differ only in naming (a failed signature reported `unknown` versus `invalid`)
the portable-vector README treats both as "do not rely"; the run records the exact values in `latest.json`.

## 4. Candidate independent implementations

Selection criteria requested: VC 2.0 support, `eddsa-rdfc-2022`, RDFC-1.0, custom pinned JSON-LD contexts,
secure dependency status, licence compatibility, reproducibility. **Only the first two rows have been built
and run.** For every other row the entries below come from repository metadata fetched on 2026-12-09 (GitHub
API: licence, last push, archived flag, latest release) and from public documentation; **none of them has been
installed, audited with an advisory scanner, or run against the vectors.** Unknown items are marked unknown,
not assumed.

| Candidate                                                                                                              | Stack / language | Licence (GitHub)          | Activity (metadata)                      | `eddsa-rdfc-2022`                                                                          | RDFC-1.0 / JSON-LD                                                                     | Custom pinned contexts | Assessment                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| **PyLD + PyNaCl** (built, §3)                                                                                          | Python           | BSD-3-Clause / Apache-2.0 | PyLD pushed 2026-12-07; release `v3.3.0` | Written in the adapter (not a library)                                                     | URDNA2015 in 2.0.4; no safe mode                                                       | Yes (offline loader)   | **Used.** Independent code, shared upstream maintainers.                                                      |
| **Herculas `vc-suite-eddsa`** (Deno, existing)                                                                         | TypeScript / JSR | MIT                       | Last push 2025-03-17                     | Yes (verified one proof)                                                                   | Uses Digital Bazaar `jsonld`/`rdf-canonize`                                            | Yes (loader)           | Not independent in canonicalization.                                                                          |
| **SUNET/vc** ([repo](https://github.com/SUNET/vc))                                                                     | Go               | BSD-2-Clause              | Pushed 2026-12-08; tag `lol-v0.1.0`      | Documented (`pkg/vc20/crypto/eddsa`, pkg.go.dev)                                           | Not checked                                                                            | Unknown                | **Promising, unverified.** Different language and maintainers. Evaluate first.                                |
| **trustbloc/vc-go** ([repo](https://github.com/trustbloc/vc-go))                                                       | Go               | Apache-2.0                | Last push 2026-01-29; `v1.3.6`           | Yes: package `dataintegrity/suite/eddsa2022`, `SuiteType = "eddsa-rdfc-2022"` (pkg.go.dev) | Not checked                                                                            | Unknown                | **Promising, unverified.** VC 2.0 profile coverage not confirmed.                                             |
| **Danubetech `data-integrity-java`** ([repo](https://github.com/danubetech/data-integrity-java)) over Titanium JSON-LD | Java             | Apache-2.0                | Pushed 2026-12-04; no GitHub release     | Listed in its README                                                                       | Titanium documents URDNA2015; RDFC-1.0 not confirmed; Titanium 2.0.0 tagged 2026-12-01 | Unknown                | **Promising, unverified.** Strongest JSON-LD 1.1 processor of the group in principle; needs a Java toolchain. |
| **filip26 `iron-eddsa-rdfc-cryptosuite-2022`**                                                                         | Java             | Apache-2.0                | **Archived**; last push 2026-07-05       | Yes (by name)                                                                              | Titanium                                                                               | Unknown                | **Rejected:** archived upstream.                                                                              |
| **SpruceID `ssi`** ([repo](https://github.com/spruceid/ssi))                                                           | Rust             | Apache-2.0                | Pushed 2026-12-04; no GitHub release     | Not confirmed from the sources reviewed                                                    | Earlier `ssi-rdf` 0.1.1 failed RDFC test060 (own run)                                  | Unknown                | **Do not resume blindly.** Re-evaluate only a current release and re-run advisories first.                    |
| **piprate `json-gold`** ([repo](https://github.com/piprate/json-gold))                                                 | Go               | Apache-2.0                | Release `v0.9.1` 2026-10-02              | None (JSON-LD only)                                                                        | JSON-LD 1.1 processor; RDFC not checked                                                | Unknown                | Possible JSON-LD building block for a Go verifier.                                                            |
| Digital Bazaar JavaScript/Deno libraries                                                                               | JS               | BSD-3-Clause              | —                                        | Yes                                                                                        | Yes                                                                                    | Yes                    | **Excluded:** same stack as the reference.                                                                    |

**Recommended next evaluation (not done):** take the Go candidates first (SUNET/vc and trustbloc/vc-go: a
different language, different maintainers, permissive licences, a Go toolchain is easy to pin in CI), then
Danubetech/Titanium. For each: pin by commit and module hash, run `govulncheck` or the Java equivalent,
confirm RDFC-1.0 behaviour with the official suite (§ `OFFICIAL_CONFORMANCE_REPORT.md`), load the portable
contexts offline, and run `conformance/vectors/portable`. The portable vectors are written so that this needs
no change to the vectors.

## 5. What Gate D still needs

1. At least one implementation whose **canonicalization and signature libraries come from a different
   maintainer** than the reference (the Go/Java candidates above), run on the portable vectors with the same
   expected outcomes.
2. A **third party**, not the Tiwizi engineering effort, to build or configure that implementation from the
   published specification and vectors and to report the result, including disagreements.
3. Founder approval of the revised specification text the vectors are written against
   (`SPECIFICATION_REVISION_PROPOSAL.md`): until then vector expectations that depend on open decisions
   (key authorization semantics, status freshness numbers) are Tiwizi's reference choices, not agreed
   protocol rules.
4. Decision on whether safe mode is normative (§3.2 fixes the harness only; the specification decision is pending).

None of these is satisfied. Gate D stays **BLOCKED**.

## 6. Reproduce

```bash
npm ci --ignore-scripts && npm run build
node scripts/generate-portable-vectors.mjs --check          # vectors are byte-reproducible
node conformance/vectors/portable/verify-vectors.mjs         # Tiwizi against the vectors (30 evaluations)
node conformance/interop/independent/run.mjs                 # Node <-> Python (42 checks)
deno run --frozen --lock=conformance/interop/deno.lock --node-modules-dir=none \
  --allow-env=NODE_V8_COVERAGE,JEST_WORKER_ID \
  --allow-read=conformance/fixtures,node_modules/@digitalbazaar/credentials-context/contexts,spec/v0.1/contexts \
  conformance/interop/herculas.ts                            # existing one-way Deno check
```
