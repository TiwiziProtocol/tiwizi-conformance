# Portable interoperability vectors (synthetic)

Synthetic, reproducible test vectors for Tiwizi Protocol v0.1 credentials, signed status lists and
verifier behaviour, usable by an implementation on **any** stack. They are **not** an official
conformance suite, they carry **no** conformance claim, and they are separate from the older
`conformance/vectors/vectors.json` (which pins official W3C vector revisions).

**Synthetic only.** All identifiers are derived from fixed labels; there are no real volunteer
identities, organisations, or production keys. `keys/test-seeds.json` holds **TEST ONLY — synthetic**
private seeds so the vectors can be regenerated and so you can issue your own credentials under the
same keys; they protect nothing and must never be reused.

## Layout

| Path                                             | Content                                                                                            |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `manifest.json`                                  | Fixed `now`, status policy, pinned-context digests, public material, all vectors and expectations  |
| `contexts/*.jsonld`                              | Pinned JSON-LD contexts (VC 2.0 and the frozen v0.1 profile context); sha256 recorded in manifest  |
| `keys/controller.json`                           | Issuer controller document listing the authorized assertion key                                    |
| `keys/key-history.json`                          | Public key-history snapshot (authorized key `active`; unauthorized key absent)                     |
| `keys/*.public.json`                             | Multikey public verification methods (authorized, unauthorized)                                    |
| `credentials/*.json`                             | Signed credentials (authentic, correction pair, tampered variants, unauthorized-key)               |
| `status-lists/*.json`                            | Signed Bitstring Status List credentials (active, revoking, equivocal, stale, tampered, wrong key) |
| `verify-vectors.mjs`, `lib.mjs`                  | Self-check against the Tiwizi reference verifier (runs in CI)                                      |
| `../../../scripts/generate-portable-vectors.mjs` | Deterministic generator (`--check` proves the files are byte-reproducible)                         |

## How to use them on another implementation

1. Load **only** the documents above (contexts, controller, public keys). Resolve nothing from the
   network; an unknown URL must fail. Use `manifest.now` (`2026-01-15T12:00:00Z`) as the verification
   time and `statusPolicy.maxAgeMs` (1 h) as the maximum status-list age.
2. For each entry in `manifest.vectors`, verify `credential` against `statusList` and compare the
   result with `expected` on three dimensions: **proof**, **issuerAuthorization**, **status**.
   `issuerTrust` is always `not_checked`. Reason codes in `issues` are the reference verifier's;
   other implementations may name them differently but must agree on the three dimensions
   (an implementation may report a failed signature as `invalid` where the reference reports
   `unknown`; both mean "do not rely on this credential").
3. Authorization profile `current` (default): the signing key must be listed in `controller.json`
   **and** `active` in `key-history.json`. Entries carrying `expectedControllerOnly` also state the
   outcome when only the controller document is consulted.
4. For each entry in `manifest.sequences`, start with an empty **rollback memory** and process
   `steps` strictly in order, sharing the memory across steps. The memory records, per status-list
   id, the greatest `validFrom` seen and the digest (SHA-256 of the exact list JSON) at that time. A
   list with a smaller `validFrom`, or the same `validFrom` but a different digest, MUST yield
   `status: unknown` (`STATUS_ROLLBACK`) — never `active`. A larger `validFrom` is accepted and
   replaces the memory.
5. Fresh status lists carry `validUntil: 2099-12-31T23:59:59Z` on purpose: the Digital Bazaar status
   check compares `validUntil` with the wall clock rather than the injected `now`, so a fixed
   historical window would expire in real time. Freshness is therefore decided by `validFrom +
maxAge` versus `now`.

## Vector summary

- `authentic-active`, `revoked`, `correction-original-revoked`, `correction-replacement-active`
- `tampered-*`: changed value, subject, status pointer, validity, proof bytes, removed proof, and an
  injected **undefined property** in the credential (`tampered-undefined-property`, `-top-level`,
  `-in-subject`, `-in-status`) or the proof (`-in-proof`). These require a JSON-LD processor running in
  _safe mode_ (or an equivalent check) plus schema validation: without them the dropped term does not change
  the canonical form and the signature still verifies. Marked `requiresJsonLdSafeMode`.
  `tampered-defined-unsigned-property` adds a term the context defines (`name`); it fails on its signature
  with or without safe mode.
- `unauthorized-signing-key`: valid signature by a key outside the controller and the key history.
- `status-list-unauthorized-signer`, `status-list-tampered-bits`, `status-list-stale`.
- Sequences: `rollback-hides-revocation`, `rollback-older-list-for-unrevoked`,
  `equivocation-same-time-different-content`, `forward-progress-accepted` (control).

## Commands

```sh
npm ci --ignore-scripts && npm run build
node conformance/vectors/portable/verify-vectors.mjs   # asserts the reference verifier matches manifest.json
node scripts/generate-portable-vectors.mjs --check     # asserts the committed files are byte-reproducible
```

Regenerating needs the pinned `@digitalbazaar/*` versions in `package-lock.json`. The status-list
bitstrings are gzip output; a different zlib build could in principle change the bytes without
changing meaning, so a `--check` failure on a different platform means _inspect_, not _tamper_.
