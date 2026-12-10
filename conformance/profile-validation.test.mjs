// Regression tests for the URI and date-time deviations found by the official JSON Schema suite
// (OFFICIAL_CONFORMANCE_REPORT.md section 3.1). They run malformed values through the REAL issuance and
// verification paths, not only through the format helpers. Requirements: SPEC-003, SPEC-008 (URI) and
// SPEC-009 (RFC 3339 with timezone). No new normative restriction: every rejected value is invalid under
// RFC 3986 or RFC 3339; every accepted-but-surprising value is valid under them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DataIntegrityProof } from "@digitalbazaar/data-integrity";
import * as keys from "@digitalbazaar/ed25519-multikey";
import { cryptosuite } from "@digitalbazaar/eddsa-rdfc-2022-cryptosuite";
import * as vc from "@digitalbazaar/vc";
import {
  BitstringStatusList,
  createCredential,
} from "@digitalbazaar/vc-bitstring-status-list";
import {
  createIssuer,
  createKeyHistory,
  createOfflineResolver,
  createSqliteIssuanceStore,
  createSqlitePublicationStore,
  issueCredential,
  verifyCredentialWrapper,
} from "@volunteer-protocol/sdk";
import {
  isRfc3339DateTime,
  isRfc3339Timestamp,
  isRfc3986Uri,
  validateSemantics,
} from "@volunteer-protocol/core";
import { createShapeValidator } from "@volunteer-protocol/core/schema";
import { manifest, root } from "./vectors/portable/lib.mjs";

const schema = JSON.parse(
  readFileSync(join(root, "spec/v0.1/schemas/credential.schema.json"), "utf8"),
);
const validateShape = createShapeValidator(schema);

// ---- values --------------------------------------------------------------------------------------
const VALID_URIS = [
  "urn:uuid:11111111-1111-4111-8111-111111111111",
  "https://issuer.example.org/issuer#key-1",
  "https://[::1]:8443/a?b=c#d",
  "https://[2001:db8::7]/",
  "https://[::ffff:192.0.2.1]/",
  "urn:x:y", // opaque URN that is not a UUID: valid (the profile does not require urn:uuid:)
  // RFC 3986 reg-name syntax admits digits and dots, so a leading-zero "IPv4" is a valid URI even
  // though other URL specifications reject it. The JSON Schema suite's contrary expectation is not a
  // requirement of this profile.
  "https://01.2.3.4/x",
];
const INVALID_URIS = [
  "https://example.org:abc/x", // non-numeric port
  "https://::1/x", // IPv6 without brackets
  "https://[::1/x", // unterminated IP-literal
  "https://[1:2:3:4:5:6:7:8:9]/", // too many IPv6 groups
  "https://h/a[b]", // brackets in a path segment
  "https://a@b@c/", // two userinfo delimiters
  "http://%zz/", // bad percent-encoding
  "https://a b/", // space
  "example.org/x", // no scheme
  "/x/y", // relative reference
  "",
];
const VALID_TS = [
  "2025-01-01T00:00:00Z",
  "2024-02-29T12:00:00Z",
  "2025-01-01T00:00:00.123456789Z",
  "2025-01-01T00:00:00+05:30",
  "2025-12-31T23:59:59-05:00",
];
const INVALID_TS = [
  "2025-02-29T00:00:00Z", // 2025 is not a leap year (rolls over in Date.parse)
  "2025-02-30T00:00:00Z",
  "2025-04-31T00:00:00Z", // April has 30 days (rolls over in Date.parse)
  "2025-01-01T24:00:00Z", // hour 24 (Date.parse rolls to the next day)
  "2025-01-01T00:60:00Z",
  "2025-01-01T00:00:00+24:00",
  "2025-01-01T00:00:00+01", // offset without minutes
  "2025-01-01T00:00:00", // no offset
  "2025-01-01",
  "2025-01-01 00:00:00Z",
];

test("URI syntax helper: accepts RFC 3986 URIs, rejects malformed ones", () => {
  for (const u of VALID_URIS) assert.equal(isRfc3986Uri(u), true, u);
  for (const u of INVALID_URIS) assert.equal(isRfc3986Uri(u), false, u);
  assert.equal(isRfc3986Uri(42), false);
});

test("timestamp helper: calendar-valid RFC 3339 with offset only", () => {
  for (const t of VALID_TS) assert.equal(isRfc3339Timestamp(t), true, t);
  for (const t of INVALID_TS) assert.equal(isRfc3339Timestamp(t), false, t);
});

const semantics = (start, end, from = "2025-01-01T00:00:00Z") => ({
  validFrom: from,
  credentialSubject: {
    contribution: { start, end, approvedMinutes: 60 },
  },
});
test("validateSemantics alone rejects values Date.parse would roll over", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  // Before the fix these three returned no issues.
  for (const [s, e] of [
    ["2025-04-31T00:00:00Z", "2025-05-02T00:00:00Z"],
    ["2025-02-29T09:00:00Z", "2025-03-02T09:00:00Z"],
    ["2025-01-10T09:00:00Z", "2025-01-10T24:00:00Z"],
  ])
    assert.ok(
      validateSemantics(semantics(s, e), now).some(
        (i) => i.code === "INTERVAL_INVALID",
      ),
      `${s} / ${e}`,
    );
  assert.deepEqual(
    validateSemantics(
      semantics("2025-01-10T09:00:00Z", "2025-01-10T12:00:00Z"),
      now,
    ),
    [],
  );
});

function credentialWith(mutate) {
  const c = {
    "@context": [
      "https://www.w3.org/ns/credentials/v2",
      "urn:volunteer-protocol:v0.1:context",
    ],
    id: `urn:uuid:${randomUUID()}`,
    type: ["VerifiableCredential", "VolunteerContributionCredential"],
    issuer: "https://issuer.example.org/issuer",
    validFrom: "2025-01-01T00:00:00Z",
    credentialSubject: {
      id: `urn:uuid:${randomUUID()}`,
      contribution: {
        activityId: `urn:uuid:${randomUUID()}`,
        start: "2025-01-10T09:00:00Z",
        end: "2025-01-10T12:00:00Z",
        approvedMinutes: 150,
        role: "Probe",
        approvalMethod: "manual_review",
      },
    },
    credentialStatus: {
      id: "https://issuer.example.org/status/1#7",
      type: "BitstringStatusListEntry",
      statusPurpose: "revocation",
      statusListIndex: "7",
      statusListCredential: "https://issuer.example.org/status/1",
    },
    proof: {
      type: "DataIntegrityProof",
      cryptosuite: "eddsa-rdfc-2022",
      proofPurpose: "assertionMethod",
      verificationMethod: "https://issuer.example.org/issuer#k",
      proofValue: "z1",
    },
  };
  mutate(c);
  return c;
}
test("shape validator rejects malformed URIs in id, subject and activityId", () => {
  assert.deepEqual(validateShape(credentialWith(() => {})), []);
  for (const bad of ["https://example.org:abc/x", "https://::1/x"]) {
    assert.ok(validateShape(credentialWith((c) => (c.id = bad))).length, bad);
    assert.ok(
      validateShape(credentialWith((c) => (c.credentialSubject.id = bad)))
        .length,
      bad,
    );
    assert.ok(
      validateShape(
        credentialWith(
          (c) => (c.credentialSubject.contribution.activityId = bad),
        ),
      ).length,
      bad,
    );
  }
  for (const good of VALID_URIS)
    assert.deepEqual(
      validateShape(
        credentialWith(
          (c) => (c.credentialSubject.contribution.activityId = good),
        ),
      ),
      [],
      good,
    );
});

// ---- real issuance and verification paths ------------------------------------------------------
const ISSUER = "https://issuer.example.org/issuer";
const STATUS = "https://issuer.example.org/status/1";
const TENANT = "tenant-validation";
const key = await keys.generate({ controller: ISSUER });
const publicKey = await key.export({ publicKey: true, includeContext: true });
const pinned = new Map([
  [
    ISSUER,
    {
      "@context": [
        "https://www.w3.org/ns/did/v1",
        "https://w3id.org/security/multikey/v1",
      ],
      id: ISSUER,
      assertionMethod: [publicKey],
    },
  ],
  [publicKey.id, publicKey],
  ...Object.entries(manifest.contexts).map(([id, c]) => [
    id,
    JSON.parse(
      readFileSync(join(root, "conformance/vectors/portable", c.file), "utf8"),
    ),
  ]),
]);
const loader = createOfflineResolver({ pinnedDocuments: pinned });
const dir = mkdtempSync(join(tmpdir(), "tiwizi-validation-"));
const history = createKeyHistory({
  path: join(dir, "h.sqlite"),
  tenantId: TENANT,
  issuer: ISSUER,
  authorize: (a) => a === "operator",
});
await history.register("operator", "reg", publicKey);
history.activate("operator", "act", publicKey.id);
const cfg = {
  schema,
  statusListCredential: STATUS,
  keyHistory: history,
  tenantId: TENANT,
  documentLoader: loader,
  maxAgeMs: 3_600_000,
};
const store = createSqliteIssuanceStore(
  join(dir, "i.sqlite"),
  (r) => r.approved === true,
  cfg,
);
const publisher = createSqlitePublicationStore(join(dir, "p.sqlite"));
const suite = new DataIntegrityProof({ signer: key.signer(), cryptosuite });
const loaderForSigning = async (u) =>
  pinned.has(u)
    ? { document: pinned.get(u), documentUrl: u, contextUrl: null }
    : vc.defaultDocumentLoader(u);
const list = await createCredential({
  id: STATUS,
  list: new BitstringStatusList({ length: 131072 }),
  statusPurpose: "revocation",
});
Object.assign(list, {
  issuer: ISSUER,
  validFrom: new Date(Date.now() - 1000).toISOString(),
  validUntil: new Date(Date.now() + 3_600_000).toISOString(),
});
await publisher.compareAndSwap(
  STATUS,
  null,
  await vc.issue({ credential: list, suite, documentLoader: loaderForSigning }),
);
const issuer = createIssuer({
  store,
  signer: key.signer(),
  schema,
  statusListCredential: STATUS,
  keyHistory: history,
  tenantId: TENANT,
  publisher,
  documentLoader: loader,
  maxAgeMs: 3_600_000,
});
const request = (contribution = {}, top = {}) => ({
  issuer: ISSUER,
  tenantId: TENANT,
  subject: `urn:uuid:${randomUUID()}`,
  sourceVersion: `s-${randomUUID()}`,
  approved: true,
  contribution: {
    activityId: `urn:uuid:${randomUUID()}`,
    start: "2025-01-10T09:00:00Z",
    end: "2025-01-10T12:00:00Z",
    approvedMinutes: 150,
    role: "Validation probe",
    approvalMethod: "manual_review",
    ...contribution,
  },
  ...top,
});
async function issues(req) {
  try {
    await issueCredential(issuer, req, await publisher.read(STATUS));
    return true;
  } catch {
    return false;
  }
}
test("issuance path: control request is issued", async () => {
  assert.equal(await issues(request()), true);
});
test("issuance path rejects malformed URIs (SPEC-003, SPEC-008)", async () => {
  // Before the fix the first two were issued: the library `uri` check accepted them.
  for (const bad of [
    "https://example.org:abc/x",
    "https://::1/x",
    "https://h/a[b]",
    "example.org/x",
  ]) {
    assert.equal(
      await issues(request({ activityId: bad })),
      false,
      `activityId ${bad}`,
    );
    assert.equal(
      await issues(request({}, { subject: bad })),
      false,
      `subject ${bad}`,
    );
  }
});
test("issuance path accepts every RFC 3986-valid URI the profile does not forbid", async () => {
  for (const good of ["urn:x:y", "https://01.2.3.4/x", "https://[::1]:8443/a"])
    assert.equal(await issues(request({ activityId: good })), true, good);
});
test("issuance path rejects invalid RFC 3339 timestamps (SPEC-009)", async () => {
  for (const bad of INVALID_TS) {
    assert.equal(
      await issues(request({ start: bad, end: "2025-03-01T12:00:00Z" })),
      false,
      `start ${bad}`,
    );
    assert.equal(
      await issues(request({ start: "2024-12-01T00:00:00Z", end: bad })),
      false,
      `end ${bad}`,
    );
  }
});

async function verify(mutate) {
  const c = credentialWith((x) => {
    delete x.proof;
    x.credentialStatus.id = `${STATUS}#7`;
    x.credentialStatus.statusListCredential = STATUS;
    mutate(x);
  });
  const signed = await vc.issue({
    credential: c,
    suite,
    documentLoader: loaderForSigning,
  });
  return verifyCredentialWrapper({
    credential: signed,
    statusDocument: await publisher.read(STATUS),
    documentLoader: loader,
    schema,
    authorizationPolicy: { mode: "current", history, tenantId: TENANT },
    statusPolicy: { maxAgeMs: 3_600_000 },
    now: new Date(),
  });
}
test("verification path: a correctly signed control credential is valid and active", async () => {
  const r = await verify(() => {});
  assert.equal(r.proof, "valid");
  assert.equal(r.status, "active");
});
test("verification path refuses a validly signed credential with a malformed URI", async () => {
  // Before the fix a non-numeric port and an unbracketed IPv6 host verified as valid/active.
  for (const bad of ["https://example.org:abc/x", "https://::1/x"]) {
    for (const where of ["id", "activityId"]) {
      const r = await verify((c) => {
        if (where === "id") c.id = bad;
        else c.credentialSubject.contribution.activityId = bad;
      });
      assert.notEqual(r.status, "active", `${where} ${bad}`);
      assert.notEqual(r.proof, "valid", `${where} ${bad}`);
      assert.ok(
        r.issues.some((i) => (i.code ?? i) === "CREDENTIAL_INVALID"),
        `${where} ${bad}`,
      );
    }
  }
});
test("verification path refuses validly signed invalid timestamps", async () => {
  for (const bad of [
    "2025-04-31T00:00:00Z",
    "2025-02-29T00:00:00Z",
    "2025-01-10T24:00:00Z",
  ]) {
    const r = await verify((c) => {
      c.credentialSubject.contribution.start = bad;
      c.credentialSubject.contribution.end = "2025-06-01T00:00:00Z";
    });
    assert.notEqual(r.status, "active", bad);
  }
});

test("a valid RFC 3339 timestamp whose fraction rounds to 60 is not rejected as a leap second", async () => {
  // Ajv's date-time check parses seconds as a float: 59.999999999999999 becomes 60. Before the fix the
  // shape validator rejected this valid timestamp (JSON Schema suite: "a second fraction of fifteen nines").
  const fraction = "2025-01-10T00:59:59.999999999999999Z";
  assert.equal(isRfc3339Timestamp(fraction), true);
  assert.deepEqual(
    validateShape(
      credentialWith((c) => {
        c.credentialSubject.contribution.start = fraction;
      }),
    ),
    [],
  );
});

// Official suite required.json / properties.json deviations: Ajv treats inherited Object.prototype names
// differently from the suite. The Tiwizi schema declares fixed property names, none an Object.prototype
// name, and sets additionalProperties:false, so such keys are unknown properties and must be refused.
test("keys named like Object.prototype members are refused as unknown properties", () => {
  const base = () =>
    JSON.parse(
      readFileSync(
        join(root, "conformance/vectors/portable/credentials/authentic.json"),
        "utf8",
      ),
    );
  for (const name of [
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
  ]) {
    for (const where of ["top", "subject", "contribution", "status", "proof"]) {
      const c = base();
      const target = {
        top: c,
        subject: c.credentialSubject,
        contribution: c.credentialSubject.contribution,
        status: c.credentialStatus,
        proof: c.proof,
      }[where];
      Object.defineProperty(target, name, {
        value: "x",
        enumerable: true,
        configurable: true,
        writable: true,
      });
      assert.ok(validateShape(c).length > 0, `${name} in ${where}`);
    }
  }
  assert.deepEqual(validateShape(base()), []);
});

// Security refresh: the schema's date-time format must be exactly RFC 3339 section 5.6. It applies to
// proof.created, which the semantic layer does not re-check.
test("schema date-time is exactly RFC 3339 (proof.created cannot carry a non-RFC 3339 value)", () => {
  for (const v of [
    "2025-01-01T00:00:00Z",
    "2025-01-01t00:00:00z",
    "2016-12-31T23:59:60Z", // leap second at 23:59:60 UTC
    "2016-12-31T18:59:60-05:00",
    "2025-01-10T00:59:59.999999999999999Z",
    "2025-01-01T00:00:00+05:30",
  ])
    assert.equal(isRfc3339DateTime(v), true, v);
  for (const v of [
    "2025-01-01T00:00:00+0100", // offset without colon
    "2025-01-01 00:00:00Z", // space separator
    "2025-01-01T24:00:00Z",
    "2025-01-01T00:60:00Z",
    "2025-01-01T00:00:61Z",
    "2016-12-31T22:59:60Z", // leap second not at 23:59 UTC
    "2025-02-29T00:00:00Z",
    "2025-01-01T00:00:00",
    "2025-01-01",
  ])
    assert.equal(isRfc3339DateTime(v), false, v);
  for (const bad of [
    "2025-01-01T00:00:00+0100",
    "2025-01-01 00:00:00Z",
    "yesterday",
  ])
    assert.ok(
      validateShape(
        credentialWith((c) => {
          c.proof.created = bad;
        }),
      ).length > 0,
      bad,
    );
  assert.deepEqual(
    validateShape(
      credentialWith((c) => {
        c.proof.created = "2025-01-01T00:00:00Z";
      }),
    ),
    [],
  );
});
