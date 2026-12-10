# Credential lifecycle (reviewer summary)

Describes what the reference implementation does, from the code in `packages/issuer`, `packages/sdk` and
`packages/api`, and the statements in tiwizi-server `docs/API_SECURITY_MODEL.md` and
tiwizi-server `docs/OPERATOR_GUIDE.md`. Synthetic data only. Frozen rules are in
`spec/v0.1/specification.md`; pending changes are in `FOUNDER_DECISION_REGISTER.md`.

## 1. Stored states

`issuance.state` in the issuer's SQLite store (`packages/issuer/src/sqlite.ts`):

| State                | Meaning                                                                            |
| -------------------- | ---------------------------------------------------------------------------------- |
| `reserved`           | A status index and request digest are reserved; no active credential yet           |
| `active`             | Signed credential stored and confirmed; says nothing about current external status |
| `correction_pending` | A revocation or correction is in the publication outbox and not yet confirmed      |
| `revoked`            | The status-list revocation was published, read back and verified                   |

An `active` database state is internal only; the verifier's status result comes from the signed list.

## 2. Issue

1. The request passes strict field validation and the shared profile validation (schema with RFC 3986 URI and
   RFC 3339 timestamp checks, then semantic rules such as interval and `approvedMinutes`).
2. The approval policy is consulted; the API never takes approval from the caller.
3. Reservation (`reserve()`): idempotent on `sourceVersion` plus request digest (same digest returns
   `duplicate`; different digest is `IDEMPOTENCY_CONFLICT`); overlap with another non-revoked credential of
   the same issuer and subject is rejected (`OVERLAP`, HTTP 409 `CONTRIBUTION_OVERLAP`). Overlap definition and
   outcome are decision DP-1.
4. The credential is signed with the active key (`eddsa-rdfc-2022` Data Integrity proof), stored, and the state
   becomes `active`.
5. Retrieval goes through the SDK export operation, which re-checks eligibility.

## 3. Revoke and correct

Both use the same durable outbox (`publication_outbox`, `publication_versions`):

1. Authorization: permission, `allowedIssuers`, tenant ownership.
2. The original moves `active` to `correction_pending`; for a correction a replacement is reserved and
   associated (`corrections` table) so recovery can never create a second replacement.
3. A new signed status list is produced from the current list, published by compare-and-swap, read back and
   verified with the issuer's active key.
4. Only then the original becomes `revoked` and the replacement `active`. Anything less is reported as pending
   (HTTP 202), never as complete.
5. One operation per credential (`lifecycle_operations` primary key); in-process serialization per issuer;
   outbox ordering prevents concurrent races. Signed credentials are never modified or deleted.

## 4. Recovery

Authorized decisions, validated SDK requests, replacement associations and list digests are recorded before and
during SDK calls. After a crash, recovery resumes from the outbox without re-deciding authorization. One
process owns an issuer storage directory at a time (exclusive transaction on `writer.lock`).

## 5. Status list publication

Every publication passes through an append-only checkpoint store; an older list or the same `validFrom` with
different content is refused (rollback and equivocation). Refresh is an explicit operator command, refuses while
publications are pending or a recorded revocation bit is missing, and keeps revocations.

## 6. Verification

Order: shape and semantic validation (and JSON-LD safe mode) before canonicalization; proof; issuer
authorization (`current` or `historical`); status freshness and rollback observation; issuer trust. Each is its
own result. See `docs/reviewer/TRUST_AND_AUTHORIZATION_MODEL.md`.

## 7. Backup and restore

`BACKUP_AND_RECOVERY.md`: backups carry a manifest digest; restore fails closed and is atomic. Private signing
material handling is described there; a reviewer should treat backup content as sensitive even when synthetic.
