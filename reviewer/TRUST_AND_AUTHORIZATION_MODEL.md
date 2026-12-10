# Trust and authorization model (reviewer summary)

Experimental, synthetic-only reference implementation. This page consolidates statements that are made, with
evidence, in tiwizi-server `docs/API_SECURITY_MODEL.md`, governance `decisions/adr/0002-key-history-and-evidence.md`,
tiwizi-server `docs/REFERENCE_SERVER.md` and the frozen tiwizi-spec `v0.1/specification.md`.
It adds no new claim. Where those sources and the code disagree, the code and tests are what was run; report
the disagreement as a finding. This is an engineering description, not an independent security opinion.

## 1. Who is trusted to do what

| Party                               | Trusted for                                                                                                                                | Not trusted for                                                           |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Issuer operator (tenant)            | Deciding that a contribution is approved; holding the active signing key; publishing status lists                                          | Cross-tenant data; deciding authorization of another tenant's credentials |
| Authenticated API principal         | Only the permissions, tenant and `allowedIssuers` the server's `Authenticator` attaches to it                                              | Supplying tenant, issuer, approval or policy in a request body (rejected) |
| Verifier operator                   | The verifier runtime configuration: authorized issuer identifiers, trusted key history, URL/origin allowlists, CA bundle, status freshness | Anything the credential asserts about itself                              |
| Credential holder / presenter       | Nothing: credentials are bearer files; holder binding and presenter identity are `not_checked`                                             | Truth of the claim                                                        |
| Evidence authority (reference)      | Signing independent evidence of when a signed credential existed (ADR 0002)                                                                | Being a public time-stamp service; key must differ from every issuer key  |
| The network and any remote document | Nothing. Resolution uses pinned contexts and exact-URL HTTPS allowlists; redirects are failures                                            |                                                                           |

## 2. Verification outcomes are separate questions

The verifier reports independent dimensions and never a combined "verified": proof, issuer authorization,
issuer trust, status (`active`, `revoked`, `unknown`), plus `not_checked` for presenter identity and claim
accuracy. `unknown` is never treated as `active`. See `spec/v0.1/specification.md` and
`spec/v0.1/SPECIFICATION_REVIEW.md`.

## 3. Issuer key authorization

- A signing key must be **active in the tenant's key history** and appear in the issuer's controller
  document; appearing in the controller document alone is not enough.
- History is scoped, append-only and hash-chained (`packages/verifier/src/key-history.mjs`); only one key is
  active per tenant and issuer; retirement, revocation and compromise close the authorization interval.
- `current` mode evaluates authorization at verification time; `historical` mode requires independently
  authenticated evidence of when the exact credential bytes existed (`packages/verifier/src/key-policy.mjs`,
  `historical-evidence.mjs`). `proof.created` and `validFrom` are never that evidence. Missing, stale or
  unauthenticated evidence yields `unknown`.
- Limits stated by the project: a first observation, stale checkpoint or joint rollback of history and
  checkpoint cannot prove earlier state; the operator, authority key and clock are trusted; evidence is not
  renewed after retirement (ADR 0002).

## 4. API authorization layers

1. Authentication through the pluggable `Authenticator`; protected routes and `/ready` fail closed without it.
2. Per-route permissions (`credentials:issue|read|verify|revoke|correct`).
3. The server-configured issuer must be in the principal's `allowedIssuers`; the tenant comes from the
   principal, not the request.
4. Issuance additionally requires the separately configured `TrustedContributionApproval` policy: possessing
   an API key and the issue permission does not approve a contribution.
5. Credentials of another tenant are `404`, indistinguishable from unknown ids.
6. Durable idempotency records bind tenant, principal, action, issuer, key and request digest.

## 5. Verifier runtime trust configuration (server-controlled)

`POST /v1/credentials/verify` accepts only `credential`; the principal's tenant selects exactly one runtime
built from immutable configuration: exact HTTPS issuer identifiers, operator-provisioned key history opened
with a deny-all mutation callback, per-issuer exact-URL and origin allowlists, a CA bundle replacing the system
store, pinned contexts, `maxStatusAgeMs`, and a persistent rollback store. Policies containing private
material are rejected. A credential from any other issuer completes as `issuerTrust: "untrusted"` with no
network activity.

## 6. Documented limits (do not read as guarantees)

Not covered: production key custody, high availability, real identity of an organization, holder binding,
replay protection, cross-issuer duplicate detection, independent interoperability, legal terms. Several
behaviours are reference choices pending founder decisions (`FOUNDER_DECISION_REGISTER.md`).
