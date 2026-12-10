// Generates the portable interoperability vectors in conformance/vectors/portable/.
//
// Synthetic and deterministic: every key is derived from a fixed label (no randomness), every
// timestamp is fixed (proof `created`, validity windows), and Ed25519 signatures are
// deterministic. Re-running this script on an unchanged dependency set rewrites byte-identical
// files; `--check` regenerates in memory and fails if anything on disk differs.
//
//   node scripts/generate-portable-vectors.mjs          # (re)write the vectors
//   node scripts/generate-portable-vectors.mjs --check  # verify the committed files are current
//
// TEST ONLY — synthetic. The private seeds written to test-seeds.json protect nothing.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import pako from "pako"; // JS gzip: identical bytes on every Node/zlib build (node:zlib output differs by version)
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataIntegrityProof } from "@digitalbazaar/data-integrity";
import * as keys from "@digitalbazaar/ed25519-multikey";
import { cryptosuite } from "@digitalbazaar/eddsa-rdfc-2022-cryptosuite";
import * as vc from "@digitalbazaar/vc";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "conformance/vectors/portable");
const check = process.argv.includes("--check");

const ISSUER = "https://issuer.example.org/issuer";
const STATUS_LIST = "https://issuer.example.org/status/1";
const TENANT = "portable-tenant";
const CONTEXT_URN = "urn:volunteer-protocol:v0.1:context"; // frozen v0.1 identifier
const NOW = "2026-01-15T12:00:00.000Z";
const CREATED = "2026-01-02T10:00:00Z";
const MAX_AGE_MS = 3_600_000;
// The Digital Bazaar status check compares validUntil with the WALL CLOCK, not with the verifier's
// injected `now`. Fixed historical windows would therefore start failing in real time, so every
// list carries a far-future validUntil; freshness is decided by validFrom + maxAge against `now`.
const LIST_VALID_UNTIL = "2099-12-31T23:59:59Z";

const sha256 = (data) => createHash("sha256").update(data).digest();
const seedFor = (label) => sha256(`tiwizi-portable-vectors/v1/seed/${label}`);
const uuidFor = (label) => {
  const h = sha256(`tiwizi-portable-vectors/v1/uuid/${label}`).toString("hex");
  return `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/** Ed25519 Multikey pair from a label. 0xed01 / 0x8026 are the multicodec prefixes. */
async function keyFromLabel(label) {
  const seed = seedFor(label);
  const probe = await keys.generate({
    controller: ISSUER,
    seed: new Uint8Array(seed),
  });
  const exported = await probe.export({ publicKey: true, secretKey: true });
  const publicKeyMultibase = exported.publicKeyMultibase;
  const id = `${ISSUER}#${publicKeyMultibase}`;
  const key = await keys.from({ ...exported, id, controller: ISSUER });
  const publicKey = await key.export({ publicKey: true, includeContext: true });
  return {
    label,
    key,
    publicKey,
    seedHex: seed.toString("hex"),
    secretKeyMultibase: exported.secretKeyMultibase,
  };
}

const authorized = await keyFromLabel("authorized-issuer-key-1");
const unauthorized = await keyFromLabel("unauthorized-key-1");

// ---- pinned contexts (copied byte-for-byte from the installed packages / spec) ----------------
const std = (id) => vc.defaultDocumentLoader(id);
const contextSources = {
  "https://www.w3.org/ns/credentials/v2": (
    await std("https://www.w3.org/ns/credentials/v2")
  ).document,
  [CONTEXT_URN]: JSON.parse(
    readFileSync(join(root, "spec/v0.1/contexts/contribution.jsonld"), "utf8"),
  ),
};
const contextFile = (id) =>
  `contexts/${id.replace(/^https?:\/\//, "").replace(/[^A-Za-z0-9]+/g, "_")}.jsonld`;

// ---- controller document and key history (public material) -------------------------------------
const controller = {
  "@context": [
    "https://www.w3.org/ns/did/v1",
    "https://w3id.org/security/multikey/v1",
  ],
  id: ISSUER,
  assertionMethod: [authorized.publicKey],
};
const keyHistory = {
  issuer: ISSUER,
  tenantId: TENANT,
  note: "Public key-history snapshot for the 'current' authorization profile. The unauthorized key is deliberately absent.",
  checkpoint: { seq: 2, digest: "0".repeat(64) },
  keys: [
    {
      key: authorized.publicKey,
      state: "active",
      authorizedFrom: "2026-01-01T00:00:00Z",
      authorizedUntil: null,
      compromisedFrom: null,
      compromiseUnknown: false,
      revokedFrom: null,
    },
  ],
};

// ---- offline loader used only while signing ---------------------------------------------------
const signingDocs = new Map([
  ...Object.entries(contextSources),
  [ISSUER, controller],
  [authorized.publicKey.id, authorized.publicKey],
  [unauthorized.publicKey.id, unauthorized.publicKey],
]);
const documentLoader = async (url) => {
  if (!signingDocs.has(url)) throw new Error(`UNPINNED_DOCUMENT ${url}`);
  return {
    document: structuredClone(signingDocs.get(url)),
    documentUrl: url,
    contextUrl: null,
  };
};
const suiteFor = (k) =>
  new DataIntegrityProof({
    signer: k.key.signer(),
    cryptosuite,
    date: CREATED,
  });

// ---- credentials -----------------------------------------------------------------------------
function credentialTemplate(label, index, overrides = {}) {
  return {
    "@context": ["https://www.w3.org/ns/credentials/v2", CONTEXT_URN],
    id: uuidFor(`credential/${label}`),
    type: ["VerifiableCredential", "VolunteerContributionCredential"],
    issuer: ISSUER,
    validFrom: "2026-01-01T00:00:00Z",
    credentialSubject: {
      id: uuidFor(`subject/${label}`),
      contribution: {
        activityId: uuidFor(`activity/${label}`),
        start: "2025-12-20T09:00:00Z",
        end: "2025-12-20T12:00:00Z",
        approvedMinutes: 150,
        role: "Synthetic community support",
        approvalMethod: "manual_review",
        ...overrides,
      },
    },
    credentialStatus: {
      id: `${STATUS_LIST}#${index}`,
      type: "BitstringStatusListEntry",
      statusPurpose: "revocation",
      statusListIndex: String(index),
      statusListCredential: STATUS_LIST,
    },
  };
}
const issueWith = (credential, k) =>
  vc.issue({ credential, suite: suiteFor(k), documentLoader });

const cred = {
  authentic: await issueWith(credentialTemplate("authentic", 1), authorized),
  revoked: await issueWith(credentialTemplate("revoked", 2), authorized),
  correctionOriginal: await issueWith(
    credentialTemplate("correction-original", 3, { approvedMinutes: 150 }),
    authorized,
  ),
  correctionReplacement: await issueWith(
    credentialTemplate("correction-replacement", 4, { approvedMinutes: 160 }),
    authorized,
  ),
  equivocationTarget: await issueWith(
    credentialTemplate("equivocation-target", 5),
    authorized,
  ),
  unauthorizedKey: await issueWith(
    credentialTemplate("unauthorized-key", 6),
    unauthorized,
  ),
};

// ---- tampered variants (signed credential edited after signing) -------------------------------
const mutate = (c, fn) => {
  const copy = structuredClone(c);
  fn(copy);
  return copy;
};
const flipProofChar = (value) => {
  const i = value.length - 3;
  return `${value.slice(0, i)}${value[i] === "A" ? "B" : "A"}${value.slice(i + 1)}`;
};
const tampered = {
  minutes: mutate(cred.authentic, (c) => {
    c.credentialSubject.contribution.approvedMinutes = 120;
  }),
  subject: mutate(cred.authentic, (c) => {
    c.credentialSubject.id = uuidFor("subject/someone-else");
  }),
  statusIndex: mutate(cred.authentic, (c) => {
    c.credentialStatus.statusListIndex = "7";
    c.credentialStatus.id = `${STATUS_LIST}#7`;
  }),
  validFrom: mutate(cred.authentic, (c) => {
    c.validFrom = "2025-06-01T00:00:00Z";
  }),
  proofValue: mutate(cred.authentic, (c) => {
    c.proof.proofValue = flipProofChar(c.proof.proofValue);
  }),
  proofRemoved: mutate(cred.authentic, (c) => {
    delete c.proof;
  }),
  undefinedProperty: mutate(cred.authentic, (c) => {
    c.credentialSubject.contribution.unmappedNote =
      "not defined by any context";
  }),
  // Targeted regressions for the undefined-property class (added in conformance remediation). Each adds
  // one property after signing. "Undefined" = no pinned context defines the term, so a processor that is
  // not in safe mode drops it silently and the signature still verifies.
  undefinedTopLevel: mutate(cred.authentic, (c) => {
    c.unmappedTopLevel = "not defined by any context";
  }),
  undefinedInSubject: mutate(cred.authentic, (c) => {
    c.credentialSubject.unmappedNickname = "not defined by any context";
  }),
  undefinedInStatus: mutate(cred.authentic, (c) => {
    c.credentialStatus.unmappedHint = "not defined by any context";
  }),
  undefinedInProof: mutate(cred.authentic, (c) => {
    c.proof.unmappedAnnotation = "not defined by any context";
  }),
  // A DEFINED term (VC 2.0 `name`) that was not signed: it changes the canonical form, so the signature
  // fails even without safe mode.
  definedUnsignedProperty: mutate(cred.authentic, (c) => {
    c.name = "added after signing";
  }),
};

// ---- signed status lists ---------------------------------------------------------------------
const LIST_BITS = 131072;
function encodedList(setBits) {
  const bytes = Buffer.alloc(LIST_BITS / 8);
  for (const i of setBits) bytes[i >> 3] |= 0x80 >> (i % 8); // leftmost bit = index 0
  return `u${Buffer.from(pako.gzip(bytes, { level: 9 })).toString("base64url")}`;
}
function unsignedList({ validFrom, validUntil, setBits }) {
  return {
    "@context": ["https://www.w3.org/ns/credentials/v2"],
    id: STATUS_LIST,
    type: ["VerifiableCredential", "BitstringStatusListCredential"],
    issuer: ISSUER,
    validFrom,
    validUntil,
    credentialSubject: {
      id: `${STATUS_LIST}#list`,
      type: "BitstringStatusList",
      statusPurpose: "revocation",
      encodedList: encodedList(setBits),
    },
  };
}
const lists = {
  a: await issueWith(
    unsignedList({
      validFrom: "2026-01-15T11:15:00Z",
      validUntil: LIST_VALID_UNTIL,
      setBits: [],
    }),
    authorized,
  ),
  b: await issueWith(
    unsignedList({
      validFrom: "2026-01-15T11:40:00Z",
      validUntil: LIST_VALID_UNTIL,
      setBits: [2, 3],
    }),
    authorized,
  ),
  bEquivocal: await issueWith(
    unsignedList({
      validFrom: "2026-01-15T11:40:00Z",
      validUntil: LIST_VALID_UNTIL,
      setBits: [2, 3, 5],
    }),
    authorized,
  ),
  stale: await issueWith(
    unsignedList({
      validFrom: "2026-01-15T09:00:00Z",
      validUntil: LIST_VALID_UNTIL,
      setBits: [],
    }),
    authorized,
  ),
  unauthorizedSigner: await issueWith(
    unsignedList({
      validFrom: "2026-01-15T11:40:00Z",
      validUntil: LIST_VALID_UNTIL,
      setBits: [1],
    }),
    unauthorized,
  ),
};
// List b edited after signing so that the authentic credential (index 1) looks revoked.
lists.tamperedBits = mutate(lists.b, (l) => {
  l.credentialSubject.encodedList = encodedList([1, 2, 3]);
});

// ---- manifest --------------------------------------------------------------------------------
const files = new Map(); // relative path -> string content
const put = (path, value) =>
  files.set(
    path,
    typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`,
  );

for (const [id, doc] of Object.entries(contextSources))
  put(contextFile(id), doc);
put("keys/authorized-issuer-key.public.json", authorized.publicKey);
put("keys/unauthorized-key.public.json", unauthorized.publicKey);
put("keys/controller.json", controller);
put("keys/key-history.json", keyHistory);
put("keys/test-seeds.json", {
  warning:
    "TEST ONLY — synthetic. These seeds exist only so the vectors can be regenerated and so an implementer can issue their own vectors under the same keys. They protect nothing.",
  derivation:
    "seed = SHA-256(UTF-8('tiwizi-portable-vectors/v1/seed/' + label)); Ed25519 private key = seed",
  keys: [authorized, unauthorized].map((k) => ({
    label: k.label,
    verificationMethod: k.publicKey.id,
    seedHex: k.seedHex,
    secretKeyMultibase: k.secretKeyMultibase,
  })),
});
const credFiles = {
  authentic: cred.authentic,
  revoked: cred.revoked,
  "correction-original": cred.correctionOriginal,
  "correction-replacement": cred.correctionReplacement,
  "equivocation-target": cred.equivocationTarget,
  "unauthorized-key": cred.unauthorizedKey,
  "tampered-minutes": tampered.minutes,
  "tampered-subject": tampered.subject,
  "tampered-status-index": tampered.statusIndex,
  "tampered-valid-from": tampered.validFrom,
  "tampered-proof-value": tampered.proofValue,
  "tampered-proof-removed": tampered.proofRemoved,
  "tampered-undefined-property": tampered.undefinedProperty,
  "tampered-undefined-top-level": tampered.undefinedTopLevel,
  "tampered-undefined-in-subject": tampered.undefinedInSubject,
  "tampered-undefined-in-status": tampered.undefinedInStatus,
  "tampered-undefined-in-proof": tampered.undefinedInProof,
  "tampered-defined-unsigned-property": tampered.definedUnsignedProperty,
};
for (const [name, doc] of Object.entries(credFiles))
  put(`credentials/${name}.json`, doc);
const listFiles = {
  "list-a-all-active": lists.a,
  "list-b-revokes-2-3": lists.b,
  "list-b-equivocal": lists.bEquivocal,
  "list-stale": lists.stale,
  "list-unauthorized-signer": lists.unauthorizedSigner,
  "list-tampered-bits": lists.tamperedBits,
};
for (const [name, doc] of Object.entries(listFiles))
  put(`status-lists/${name}.json`, doc);

const V = (id, description, credential, statusList, expected, extra = {}) => ({
  id,
  description,
  credential: `credentials/${credential}.json`,
  statusList: `status-lists/${statusList}.json`,
  expected,
  ...extra,
});
const ok = {
  proof: "valid",
  issuerAuthorization: "valid",
  issuerTrust: "not_checked",
};
const badProof = {
  proof: "unknown",
  issuerAuthorization: "unknown",
  issuerTrust: "not_checked",
  status: "unknown",
  issues: ["PROOF_INVALID"],
};
const badList = (issue) => ({
  ...ok,
  status: "unknown",
  issues: [issue],
});
const vectors = [
  V(
    "authentic-active",
    "Authentic credential, active in a fresh signed list.",
    "authentic",
    "list-a-all-active",
    { ...ok, status: "active", issues: [] },
  ),
  V(
    "revoked",
    "Authentic credential whose bit is set in the current signed list.",
    "revoked",
    "list-b-revokes-2-3",
    { ...ok, status: "revoked", issues: [] },
  ),
  V(
    "correction-original-revoked",
    "Correction: the superseded original is revoked once the replacement is published.",
    "correction-original",
    "list-b-revokes-2-3",
    { ...ok, status: "revoked", issues: [] },
  ),
  V(
    "correction-replacement-active",
    "Correction: the replacement credential is active in the same list.",
    "correction-replacement",
    "list-b-revokes-2-3",
    { ...ok, status: "active", issues: [] },
  ),
  V(
    "tampered-minutes",
    "approvedMinutes edited after signing (150 -> 120).",
    "tampered-minutes",
    "list-a-all-active",
    badProof,
    { tamper: "signed property value changed" },
  ),
  V(
    "tampered-subject",
    "credentialSubject.id replaced after signing.",
    "tampered-subject",
    "list-a-all-active",
    badProof,
    { tamper: "subject identifier changed" },
  ),
  V(
    "tampered-status-index",
    "credentialStatus index moved after signing (to dodge a revoked bit).",
    "tampered-status-index",
    "list-a-all-active",
    badProof,
    { tamper: "status pointer changed" },
  ),
  V(
    "tampered-valid-from",
    "validFrom back-dated after signing.",
    "tampered-valid-from",
    "list-a-all-active",
    badProof,
    { tamper: "validity window changed" },
  ),
  V(
    "tampered-proof-value",
    "One character of proofValue altered.",
    "tampered-proof-value",
    "list-a-all-active",
    badProof,
    { tamper: "signature bytes changed" },
  ),
  V(
    "tampered-proof-removed",
    "proof property deleted entirely.",
    "tampered-proof-removed",
    "list-a-all-active",
    {
      proof: "not_checked",
      issuerAuthorization: "not_checked",
      issuerTrust: "not_checked",
      status: "unknown",
      issues: ["CREDENTIAL_INVALID"],
    },
    { tamper: "proof removed" },
  ),
  V(
    "tampered-undefined-property",
    "A property that no pinned context defines is added after signing. A JSON-LD processor NOT running in safe mode silently drops it, so the signature still verifies; the reference verifier rejects the document (schema validation and JSON-LD safe mode).",
    "tampered-undefined-property",
    "list-a-all-active",
    {
      proof: "not_checked",
      issuerAuthorization: "not_checked",
      issuerTrust: "not_checked",
      status: "unknown",
      issues: ["CREDENTIAL_INVALID"],
    },
    { tamper: "undefined term injected", requiresJsonLdSafeMode: true },
  ),
  V(
    "tampered-undefined-top-level",
    "An undefined property is added at the top level of the credential after signing.",
    "tampered-undefined-top-level",
    "list-a-all-active",
    {
      proof: "not_checked",
      issuerAuthorization: "not_checked",
      issuerTrust: "not_checked",
      status: "unknown",
      issues: ["CREDENTIAL_INVALID"],
    },
    { tamper: "undefined top-level term", requiresJsonLdSafeMode: true },
  ),
  V(
    "tampered-undefined-in-subject",
    "An undefined property is added to credentialSubject after signing.",
    "tampered-undefined-in-subject",
    "list-a-all-active",
    {
      proof: "not_checked",
      issuerAuthorization: "not_checked",
      issuerTrust: "not_checked",
      status: "unknown",
      issues: ["CREDENTIAL_INVALID"],
    },
    {
      tamper: "undefined term in credentialSubject",
      requiresJsonLdSafeMode: true,
    },
  ),
  V(
    "tampered-undefined-in-status",
    "An undefined property is added to the credentialStatus entry after signing.",
    "tampered-undefined-in-status",
    "list-a-all-active",
    {
      proof: "not_checked",
      issuerAuthorization: "not_checked",
      issuerTrust: "not_checked",
      status: "unknown",
      issues: ["CREDENTIAL_INVALID"],
    },
    {
      tamper: "undefined term in credentialStatus",
      requiresJsonLdSafeMode: true,
    },
  ),
  V(
    "tampered-undefined-in-proof",
    "An unsigned, undefined property is added to the proof object. The proof configuration is canonicalized separately, so a processor outside safe mode drops it and the signature still verifies.",
    "tampered-undefined-in-proof",
    "list-a-all-active",
    {
      proof: "not_checked",
      issuerAuthorization: "not_checked",
      issuerTrust: "not_checked",
      status: "unknown",
      issues: ["CREDENTIAL_INVALID"],
    },
    { tamper: "undefined term in proof", requiresJsonLdSafeMode: true },
  ),
  V(
    "tampered-defined-unsigned-property",
    "A term that the VC 2.0 context DOES define (`name`) is added after signing. It changes the canonical form, so the signature fails with or without safe mode.",
    "tampered-defined-unsigned-property",
    "list-a-all-active",
    {
      proof: "not_checked",
      issuerAuthorization: "not_checked",
      issuerTrust: "not_checked",
      status: "unknown",
      issues: ["CREDENTIAL_INVALID"],
    },
    { tamper: "defined but unsigned term" },
  ),
  V(
    "unauthorized-signing-key",
    "Valid signature by a key that is NOT listed in the controller document and NOT in the key history.",
    "unauthorized-key",
    "list-a-all-active",
    {
      proof: "valid",
      issuerAuthorization: "invalid",
      issuerTrust: "not_checked",
      status: "active",
      issues: ["KEY_NOT_AUTHORIZED"],
    },
    {
      expectedControllerOnly: {
        proof: "valid",
        issuerAuthorization: "invalid",
        issuerTrust: "not_checked",
        status: "active",
        issues: ["KEY_NOT_AUTHORIZED"],
      },
    },
  ),
  V(
    "status-list-unauthorized-signer",
    "Authentic credential; the status list is validly signed by the unauthorized key.",
    "authentic",
    "list-unauthorized-signer",
    badList("STATUS_KEY_NOT_ACTIVE"),
    {
      expectedControllerOnly: badList("STATUS_PROOF_INVALID"),
    },
  ),
  V(
    "status-list-tampered-bits",
    "Authentic credential; encodedList edited after signing to claim revocation.",
    "authentic",
    "list-tampered-bits",
    badList("STATUS_PROOF_INVALID"),
  ),
  V(
    "status-list-stale",
    "Authentic credential; the signed list is older than the 1 h freshness policy.",
    "authentic",
    "list-stale",
    badList("STATUS_STALE"),
  ),
];

const sequences = [
  {
    id: "rollback-hides-revocation",
    description:
      "A verifier with rollback memory first observes the newer list (credential 2 revoked), later is shown the OLDER but still-fresh list in which it looks active. It must not answer 'active'.",
    steps: [
      {
        credential: "credentials/revoked.json",
        statusList: "status-lists/list-b-revokes-2-3.json",
        expected: { ...ok, status: "revoked", issues: [] },
      },
      {
        credential: "credentials/revoked.json",
        statusList: "status-lists/list-a-all-active.json",
        expected: { ...ok, status: "unknown", issues: ["STATUS_ROLLBACK"] },
      },
    ],
  },
  {
    id: "rollback-older-list-for-unrevoked",
    description:
      "Same observation order for an unrevoked credential: the older list is refused even though it would not change the answer. Rollback detection is per list, not per credential.",
    steps: [
      {
        credential: "credentials/authentic.json",
        statusList: "status-lists/list-b-revokes-2-3.json",
        expected: { ...ok, status: "active", issues: [] },
      },
      {
        credential: "credentials/authentic.json",
        statusList: "status-lists/list-a-all-active.json",
        expected: { ...ok, status: "unknown", issues: ["STATUS_ROLLBACK"] },
      },
    ],
  },
  {
    id: "equivocation-same-time-different-content",
    description:
      "Two different signed lists carry the same validFrom. After observing the first, the second (which would also revoke index 5) is refused as equivocation.",
    steps: [
      {
        credential: "credentials/equivocation-target.json",
        statusList: "status-lists/list-b-revokes-2-3.json",
        expected: { ...ok, status: "active", issues: [] },
      },
      {
        credential: "credentials/equivocation-target.json",
        statusList: "status-lists/list-b-equivocal.json",
        expected: { ...ok, status: "unknown", issues: ["STATUS_ROLLBACK"] },
      },
    ],
  },
  {
    id: "forward-progress-accepted",
    description:
      "Control: the older list is observed first and the newer one later; the verifier must accept forward progress.",
    steps: [
      {
        credential: "credentials/revoked.json",
        statusList: "status-lists/list-a-all-active.json",
        expected: { ...ok, status: "active", issues: [] },
      },
      {
        credential: "credentials/revoked.json",
        statusList: "status-lists/list-b-revokes-2-3.json",
        expected: { ...ok, status: "revoked", issues: [] },
      },
    ],
  },
];

const manifest = {
  title: "Tiwizi Protocol v0.1 portable interoperability vectors",
  warning: "Synthetic data only. TEST ONLY keys. Not a conformance suite.",
  generator: "scripts/generate-portable-vectors.mjs",
  now: NOW,
  statusPolicy: { maxAgeMs: MAX_AGE_MS },
  issuer: ISSUER,
  statusListCredential: STATUS_LIST,
  tenantId: TENANT,
  verificationMethods: {
    authorized: authorized.publicKey.id,
    unauthorized: unauthorized.publicKey.id,
  },
  profiles: {
    current:
      "Reference profile. Offline pinned documents; issuer authorization requires the key to be listed in keys/controller.json AND active in keys/key-history.json.",
    controllerOnly:
      "Weaker profile: no key history, only keys/controller.json. Used to show what the controller document alone does and does not establish.",
  },
  outcomeVocabulary: {
    proof: ["valid", "unknown", "not_checked"],
    issuerAuthorization: ["valid", "invalid", "unknown", "not_checked"],
    status: ["active", "revoked", "unknown"],
    issuerTrust:
      "always not_checked: trust in the issuing organization is never inferred from cryptography",
    issues:
      "informational reason codes from the reference verifier; implementations may differ in codes but MUST agree on the three outcome dimensions",
  },
  contexts: Object.fromEntries(
    Object.entries(contextSources).map(([id, doc]) => [
      id,
      {
        file: contextFile(id),
        sha256: sha256(`${JSON.stringify(doc, null, 2)}\n`).toString("hex"),
      },
    ]),
  ),
  publicMaterial: {
    controller: "keys/controller.json",
    keyHistory: "keys/key-history.json",
    publicKeys: [
      "keys/authorized-issuer-key.public.json",
      "keys/unauthorized-key.public.json",
    ],
    testOnlySeeds: "keys/test-seeds.json",
  },
  vectors,
  sequences,
};
put("manifest.json", manifest);

// ---- write or check ---------------------------------------------------------------------------
const listDir = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? listDir(join(dir, e.name))
      : [join(dir, e.name).slice(out.length + 1)],
  );
if (check) {
  const bad = [];
  for (const [path, content] of files) {
    let disk;
    try {
      disk = readFileSync(join(out, path), "utf8");
    } catch {
      bad.push(`${path} (missing)`);
      continue;
    }
    if (disk !== content) bad.push(`${path} (differs)`);
  }
  const generated = new Set(files.keys());
  for (const path of listDir(out))
    if (
      !generated.has(path) &&
      !["README.md", "verify-vectors.mjs", "lib.mjs"].includes(path)
    )
      bad.push(`${path} (unexpected file)`);
  if (bad.length) {
    console.error(
      `portable vectors are not reproducible:\n  ${bad.join("\n  ")}`,
    );
    process.exit(1);
  }
  console.log(`portable vectors reproduce byte-for-byte (${files.size} files)`);
} else {
  for (const [path, content] of files) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), content);
  }
  console.log(`wrote ${files.size} files under conformance/vectors/portable`);
}
