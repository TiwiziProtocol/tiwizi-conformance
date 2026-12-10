// Can a schema-valid Tiwizi credential exceed the default RDFC-1.0 work-factor limit?
// The signing stack (jsonld + rdf-canonize, resolved exactly as @digitalbazaar/eddsa-rdfc-2022-cryptosuite
// resolves them) aborts canonization of graphs whose blank nodes need deep comparison (maxWorkFactor 1).
// The official RDFC suite shows 18 of 86 tests hit that limit. These tests establish (1) that the profile
// schema bounds a credential to a graph that never needs deep comparison, so the limit is never reached by a
// valid credential, and (2) that the limit still fails closed on a hostile graph. The limit is NOT raised.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createShapeValidator } from "@volunteer-protocol/core/schema";
import { isRfc3986Uri } from "@volunteer-protocol/core";
import { manifest, root } from "./vectors/portable/lib.mjs";

const stack = createRequire(
  join(
    root,
    "node_modules/@digitalbazaar/eddsa-rdfc-2022-cryptosuite/lib/canonize.js",
  ),
);
const jsonld = stack("jsonld");
const rdfCanonize = stack("rdf-canonize");
const schema = JSON.parse(
  readFileSync(join(root, "spec/v0.1/schemas/credential.schema.json"), "utf8"),
);
const validateShape = createShapeValidator(schema);
const contexts = new Map(
  Object.entries(manifest.contexts).map(([id, c]) => [
    id,
    JSON.parse(
      readFileSync(join(root, "conformance/vectors/portable", c.file), "utf8"),
    ),
  ]),
);
const documentLoader = async (url) => {
  if (!contexts.has(url)) throw new Error(`UNPINNED ${url}`);
  return { document: contexts.get(url), documentUrl: url, contextUrl: null };
};

// Deterministic PRNG so the property test is reproducible.
let state = 0x9e3779b9;
const rnd = () =>
  (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const text = (min, max) => {
  const alphabet = [
    "a",
    "Z",
    "0",
    " ",
    '"',
    "\\",
    "\n",
    "\t",
    "é",
    "日",
    "😀",
    "_",
    ":",
    "<",
    ">",
    "{",
    "}",
  ];
  const n = min + Math.floor(rnd() * (max - min + 1));
  return Array.from({ length: n }, () => pick(alphabet)).join("");
};
const iso = (ms) => new Date(ms).toISOString();
function randomCredential() {
  const start = Date.UTC(2020, 0, 1) + Math.floor(rnd() * 2e11);
  const minutes = 1 + Math.floor(rnd() * 600);
  const index = Math.floor(rnd() * 130000);
  const c = {
    "@context": [
      "https://www.w3.org/ns/credentials/v2",
      "urn:volunteer-protocol:v0.1:context",
    ],
    id: `urn:uuid:${crypto.randomUUID()}`,
    type: ["VerifiableCredential", "VolunteerContributionCredential"],
    issuer: pick([
      "https://issuer.example.org/issuer",
      "https://a.example.net:8443/x/y?z=1",
    ]),
    validFrom: iso(start - 1000),
    credentialSubject: {
      id: pick([
        `urn:uuid:${crypto.randomUUID()}`,
        "https://subject.example.org/s#1",
        "urn:x:opaque",
      ]),
      contribution: {
        activityId: `urn:uuid:${crypto.randomUUID()}`,
        start: iso(start),
        end: iso(start + minutes * 60000 + Math.floor(rnd() * 3600000)),
        approvedMinutes: minutes,
        role: text(1, 120),
        approvalMethod: pick(["manual_review", "reviewed_attendance"]),
      },
    },
    credentialStatus: {
      id: `https://issuer.example.org/status/1#${index}`,
      type: "BitstringStatusListEntry",
      statusPurpose: "revocation",
      statusListIndex: String(index),
      statusListCredential: "https://issuer.example.org/status/1",
    },
  };
  if (rnd() < 0.5) c.validUntil = iso(start + 4e11);
  return c;
}
const proofOptions = (credential) => ({
  "@context": credential["@context"],
  type: "DataIntegrityProof",
  cryptosuite: "eddsa-rdfc-2022",
  proofPurpose: "assertionMethod",
  verificationMethod: `${credential.issuer}#key`,
  ...(rnd() < 0.5 ? { created: iso(Date.UTC(2025, 0, 1)) } : {}),
});
const toDataset = (doc) =>
  jsonld.toRDF(doc, {
    base: null,
    safe: true,
    documentLoader,
    rdfDirection: "i18n-datatype",
    produceGeneralizedRdf: false,
  });
const blankNodes = (dataset) => {
  const ids = new Set();
  for (const q of dataset)
    for (const t of [q.subject, q.predicate, q.object, q.graph])
      if (t.termType === "BlankNode") ids.add(t.value);
  return ids.size;
};
const canon = (dataset, options = {}) =>
  rdfCanonize.canonize(dataset, {
    algorithm: "RDFC-1.0",
    format: "application/n-quads",
    ...options,
  });

test("the library versions exercised are the ones the lockfile pins", () => {
  const lock = JSON.parse(
    readFileSync(join(root, "package-lock.json"), "utf8"),
  ).packages;
  assert.equal(
    stack("jsonld/package.json").version,
    lock["node_modules/jsonld"].version,
  );
  assert.equal(
    stack("rdf-canonize/package.json").version,
    lock["node_modules/rdf-canonize"].version,
  );
});

test("schema-valid credentials yield at most one blank node and never need deep comparison", async () => {
  let checked = 0;
  for (let i = 0; i < 300; i++) {
    const credential = randomCredential();
    const { "@context": _ctx, ...proofBody } = proofOptions(credential);
    void _ctx;
    assert.deepEqual(
      validateShape({
        ...credential,
        proof: { ...proofBody, proofValue: "z1" },
      }),
      [],
      JSON.stringify(credential),
    );
    for (const doc of [credential, proofOptions(credential)]) {
      const dataset = await toDataset(doc);
      assert.ok(
        blankNodes(dataset) <= 1,
        `at most one blank node: ${blankNodes(dataset)}`,
      );
      // maxWorkFactor 0 = "deep inspection disallowed": success proves no deep comparison was needed.
      const strict = await canon(dataset, { maxWorkFactor: 0 });
      const dflt = await canon(dataset);
      assert.equal(strict, dflt);
      checked++;
    }
  }
  assert.equal(checked, 600);
});

test("a signed Bitstring Status List credential also needs no deep comparison", async () => {
  const list = JSON.parse(
    readFileSync(
      join(
        root,
        "conformance/vectors/portable/status-lists/list-a-all-active.json",
      ),
      "utf8",
    ),
  );
  const { proof, ...unsecured } = list;
  for (const doc of [
    unsecured,
    { "@context": list["@context"], ...proof, "@context": list["@context"] },
  ]) {
    const { proofValue, ...rest } = doc;
    void proofValue;
    const dataset = await toDataset(rest);
    assert.ok(blankNodes(dataset) <= 1);
    await canon(dataset, { maxWorkFactor: 0 });
  }
});

test("the schema forbids every shape that could create more than one blank node", () => {
  const base = () => {
    const credential = randomCredential();
    const { "@context": _ctx, ...proofBody } = proofOptions(credential);
    void _ctx;
    return { ...credential, proof: { ...proofBody, proofValue: "z1" } };
  };
  // A second node needs an extra property or an array of objects; additionalProperties:false and the
  // object-typed contribution rule both out. Each hostile variant is refused at the shape stage, before
  // any canonization is attempted.
  const hostile = [
    (c) =>
      (c.credentialSubject.contribution = [
        c.credentialSubject.contribution,
        c.credentialSubject.contribution,
      ]),
    (c) => (c.credentialSubject.contribution.extra = { a: {}, b: {} }),
    (c) => (c.credentialSubject.extra = [{}, {}]),
    (c) => (c.credentialStatus.extra = {}),
    (c) => (c.evidence = [{}, {}, {}]),
    (c) => (c.proof.extra = {}),
    (c) =>
      (c["@context"] = [...c["@context"], { "@vocab": "http://example.org/" }]),
    (c) => (c.credentialSubject.id = "_:b0"),
    (c) => (c.id = "_:b0"),
  ];
  for (const mutate of hostile) {
    const c = base();
    mutate(c);
    assert.ok(validateShape(c).length > 0, JSON.stringify(c).slice(0, 120));
  }
  assert.equal(isRfc3986Uri("_:b0"), false);
});

// A ring of n blank nodes with identical neighbourhoods: the textbook "poison" graph class.
function ring(n) {
  const quads = [];
  const bn = (i) => ({ termType: "BlankNode", value: `_:b${i}` });
  for (let i = 0; i < n; i++)
    quads.push({
      subject: bn(i),
      predicate: { termType: "NamedNode", value: "http://example.org/p" },
      object: bn((i + 1) % n),
      graph: { termType: "DefaultGraph", value: "" },
    });
  return quads;
}
test("the work-factor limit still fails closed on a hostile symmetric graph", async () => {
  const dataset = ring(10);
  await assert.rejects(
    () => canon(dataset),
    /(deep iterations|work factor|Maximum)/i,
  );
  await assert.rejects(() => canon(dataset, { maxWorkFactor: 0 }));
  // Raising the limit is a deliberate, separate decision; recorded here only to show the limit is the thing
  // refusing the graph, not a defect: the same graph canonizes when the limit is lifted.
  const lifted = await canon(dataset, { maxWorkFactor: 3 });
  assert.equal(createHash("sha256").update(lifted).digest("hex").length, 64);
});
