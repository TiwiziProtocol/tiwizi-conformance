// Profile impact classification of every recorded official-suite failure (baseline 299).
//   node conformance/official/classify-impact.mjs          write impact-classification.json + PROFILE_IMPACT_MATRIX.md
//   node conformance/official/classify-impact.mjs --check  fail if either differs or any failure is unclassified
// Facts about the profile are computed from the frozen schema and pinned contexts, not asserted.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const expected = read("conformance/official/expected-failures.json");

// Failures that existed in the accepted baseline (bf844fc) and were remediated on this branch.
const FIXED = {
  "json-schema-2020-12": {
    "format-uri.json#c2.t37":
      "a non-numeric port (http://example.com:abc/path) was accepted as a URI",
    "format-uri.json#c2.t38":
      "an IPv6-literal-like host with leading-zero embedded IPv4 (http://[::ffff:01.2.3.4]) was accepted as a URI",
    "format-uri.json#c2.t39":
      "square brackets in a path segment (http:/[::1]) were accepted as a URI",
    "format-uri.json#c2.t41":
      "an unbracketed IPv6 address as host (http://2001:0db8:...) was accepted as a URI",
    "format-date-time.json#c2.t25":
      "15-digit fraction rejected by float parsing",
    "format-date-time.json#c2.t23":
      "a numeric offset without a colon was accepted as a date-time (fixed in release-candidate preparation: the schema now applies the exact RFC 3339 grammar)",
    "format-date-time.json#c2.t24":
      "hour 24 with a leap second was accepted as a date-time (fixed in release-candidate preparation)",
    "format-date-time.json#c2.t29":
      "minute 60 with an offset was accepted as a date-time (fixed in release-candidate preparation)",
  },
};

// ---- facts computed from the frozen artifacts ------------------------------------------------
const schema = read("spec/v0.1/schemas/credential.schema.json");
const schemaKeywords = new Set();
const schemaFormats = new Set();
(function walk(n, isSchema) {
  if (Array.isArray(n)) return n.forEach((x) => walk(x, isSchema));
  if (!n || typeof n !== "object") return;
  for (const [k, v] of Object.entries(n)) {
    if (isSchema && k === "format") schemaFormats.add(v);
    if (isSchema) schemaKeywords.add(k);
    const container = ["properties", "$defs", "patternProperties"].includes(k);
    walk(v, container ? false : true);
    if (container && v && typeof v === "object")
      for (const sub of Object.values(v)) walk(sub, true);
  }
})(schema, true);

const contextFiles = [
  "spec/v0.1/contexts/contribution.jsonld",
  "conformance/vectors/portable/contexts/www_w3_org_ns_credentials_v2.jsonld",
];
const ctx = {
  keywords: new Set(),
  valueKeywords: new Set(),
  scoped: 0,
  idToType: 0,
  contextVocab: 0,
};
for (const f of contextFiles) {
  (function walk(n, depth) {
    if (Array.isArray(n)) return n.forEach((x) => walk(x, depth));
    if (!n || typeof n !== "object") return;
    for (const [k, v] of Object.entries(n)) {
      if (k.startsWith("@")) ctx.keywords.add(k);
      if (k === "@vocab" && typeof v === "string") ctx.contextVocab++;
      if (k === "@id" && v === "@type") ctx.idToType++;
      if (typeof v === "string" && v.startsWith("@")) ctx.valueKeywords.add(v);
      if (k === "@context" && depth >= 1) ctx.scoped++;
      walk(v, depth + (k === "@context" ? 1 : 0));
    }
  })(read(f), 0);
}
const facts = {
  schemaKeywordsUsed: [...schemaKeywords]
    .filter((k) => !k.startsWith("$") && k !== "title" && k !== "description")
    .sort(),
  schemaFormatsUsed: [...schemaFormats].sort(),
  schemaUsesRefOrDynamic: [...schemaKeywords].some((k) =>
    ["$ref", "$dynamicRef", "$dynamicAnchor", "$anchor"].includes(k),
  ),
  contextKeywordKeys: [...ctx.keywords].sort(),
  contextKeywordValues: [...ctx.valueKeywords].sort(),
  contextScopedContexts: ctx.scoped,
  contextIdMappedToType: ctx.idToType,
  contextVocabDeclarations: ctx.contextVocab,
  stackJsonLdCalls:
    "toRDF (canonization input) and frame (verification-method and controller documents); compact/flatten/fromRDF are never called on the issue or verify path",
};
const has = (k) => ctx.keywords.has(k) || ctx.valueKeywords.has(k);
for (const k of [
  "@nest",
  "@direction",
  "@index",
  "@list",
  "@base",
  "@language",
])
  if (has(k))
    throw new Error(
      `pinned contexts now use ${k}: classification rules must be revisited`,
    );
if (ctx.idToType) throw new Error('a pinned context maps "@id" to "@type"');
if (ctx.contextVocab) throw new Error("a pinned context declares @vocab");
if (
  schemaKeywords.has("$ref") ||
  schemaKeywords.has("$dynamicRef") ||
  schemaKeywords.has("$anchor")
)
  throw new Error("profile schema uses references");
for (const f of schemaFormats)
  if (!["uri", "date-time"].includes(f))
    throw new Error(`unexpected format ${f}`);

// ---- rules -----------------------------------------------------------------------------------
const C = {
  DIRECT: "Directly affects the Tiwizi profile",
  POTENTIAL: "Potentially affects the profile",
  OUTSIDE: "Outside the profile",
  SECURITY: "Intentional security restriction",
  INVESTIGATE: "Requires further investigation",
};
const E = {
  schema: "spec/v0.1/schemas/credential.schema.json",
  ctxV2:
    "conformance/vectors/portable/contexts/www_w3_org_ns_credentials_v2.jsonld",
  ctxT: "spec/v0.1/contexts/contribution.jsonld",
  factory: "packages/core/src/schema.ts (createProfileAjv)",
  uri: "packages/core/src/uri.ts",
  sem: "packages/core/src/index.ts (validateSemantics, isRfc3339Timestamp)",
  reg: "conformance/profile-validation.test.mjs",
  rdfc: "conformance/rdfc-profile.test.mjs",
  sdk: "node_modules/@digitalbazaar/eddsa-rdfc-2022-cryptosuite/lib/canonize.js (toRDF only)",
  ls: "node_modules/jsonld-signatures/lib/suites/LinkedDataSignature.js:326 (frame of verification method)",
  interop:
    "conformance/interop/independent/run.mjs (canonical bytes agree with PyLD on all portable vectors)",
};
const out = (category, status, rationale, evidence) => ({
  category,
  status,
  rationale,
  evidence,
});
const NOTUSED = (what, where) =>
  out(C.OUTSIDE, "n/a", `${what} is not used by the Tiwizi profile.`, where);

function classify(suite, key) {
  if (suite === "rdfc10")
    return out(
      C.SECURITY,
      "retained",
      "rdf-canonize's default maxWorkFactor=1 refuses graphs with symmetric blank nodes. This is the denial-of-service protection and is deliberately not raised. A schema-valid Tiwizi credential produces at most one blank node and canonizes with maxWorkFactor 0.",
      [E.rdfc, "conformance/official/results/rdfc10-maxwork3.json"],
    );
  if (suite === "eddsa-rdfc-2022-spec-vectors")
    return out(
      C.SECURITY,
      "retained",
      "The VC layer requires the issuer to match the verification-method controller. Tiwizi's issuer authorization is stricter, not looser; the spec examples simply use an unrelated issuer. The Data Integrity layer of the same vectors passes.",
      [
        "conformance/official/results/eddsa-rdfc-2022-spec-vectors.json",
        "packages/sdk/src (issuer authorization)",
      ],
    );
  if (suite.startsWith("jsonld-")) {
    const id = key.split("#")[1];
    if (["t0026", "te026"].includes(id))
      return out(
        C.OUTSIDE,
        "n/a",
        'A term definition mapping "@id" to "@type" does not occur in the pinned contexts.',
        [E.ctxV2, E.ctxT],
      );
    if (id === "t0038" && suite !== "jsonld-compact")
      return out(
        C.OUTSIDE,
        "n/a",
        "Blank-node-prefix terms: the schema forbids blank-node identifiers (isRfc3986Uri rejects _:b0).",
        [E.schema, E.uri, E.rdfc],
      );
    if (["t0071", "te071"].includes(id))
      return out(
        C.OUTSIDE,
        "n/a",
        "Term redefinition cannot occur: contexts are pinned, protected, and only two exact context URLs are admitted by the schema.",
        [E.schema, E.ctxV2],
      );
    if (["tc037"].includes(id))
      return out(
        C.OUTSIDE,
        "n/a",
        "@nest is not used by the pinned contexts.",
        [E.ctxV2, E.ctxT],
      );
    if (["tc038"].includes(id))
      return out(
        C.POTENTIAL,
        "no exposure demonstrated",
        "The VC v2 context contains scoped contexts, so the feature class exists in the profile. The failing pattern (Bibframe property-scoped contexts) does not occur there, and canonical bytes of all portable vectors agree between jsonld and PyLD.",
        [E.ctxV2, E.interop],
      );
    if (["tdi13", "tdi09", "tdi10", "tdi11", "tdi12"].includes(id))
      return out(
        C.OUTSIDE,
        "n/a",
        "@direction and rdfDirection compound-literal are not used by the pinned contexts; the schema forbids value objects.",
        [E.ctxV2, E.schema],
      );
    if (["ter24", "ter32", "ter54", "ter56", "te001"].includes(id))
      return out(
        C.OUTSIDE,
        "guarded",
        "The library fails to reject an invalid or error-code-mismatched construct. Such constructs are unreachable: additionalProperties:false and the two pinned context URLs refuse the document before JSON-LD processing.",
        [E.schema, E.rdfc],
      );
    if (["t0014", "te014"].includes(id))
      return out(
        C.OUTSIDE,
        "n/a",
        "No pinned context aliases @set or @value.",
        [E.ctxV2],
      );
    if (
      ["t0112", "t0113"].includes(id) ||
      (suite === "jsonld-compact" && id === "t0038")
    )
      return out(
        C.OUTSIDE,
        "n/a",
        "Property-index compaction: no pinned context uses @container @index, and compaction runs only inside frame() for verification-method and controller documents.",
        [E.ctxV2, E.ls],
      );
    if (suite === "jsonld-fromRdf")
      return out(
        C.OUTSIDE,
        "n/a",
        "fromRDF is never called on the issue or verify path.",
        [E.sdk],
      );
    if (["te111", "te112", "tli12", "tli14", "twf05"].includes(id))
      return out(
        C.OUTSIDE,
        "n/a",
        "Relative @vocab, @base, @list and @language are not used by the pinned contexts.",
        [E.ctxV2, E.ctxT],
      );
    return out(C.INVESTIGATE, "open", "No rule matched.", []);
  }
  if (suite === "json-schema-2020-12") {
    const [file] = key.split("#");
    if (key in FIXED[suite])
      return out(
        C.DIRECT,
        "fixed",
        `The Tiwizi schema uses format "${file.includes("uri") ? "uri" : "date-time"}". ${FIXED[suite][key]}. Fixed by createProfileAjv with isRfc3986Uri and isRfc3339DateTime; regression tests exercise issuance and verification.`,
        [E.factory, E.uri, E.sem, E.reg],
      );
    if (file === "format-date-time.json")
      return out(
        C.POTENTIAL,
        "mitigated",
        "unused: every date-time case is now fixed",
        [E.sem, E.reg],
      );
    if (["properties.json", "required.json"].includes(file))
      return out(
        C.POTENTIAL,
        "verified no exposure",
        "Inherited Object.prototype names are treated differently by Ajv. The profile schema declares fixed non-prototype names with additionalProperties:false; own keys named __proto__/constructor/toString/hasOwnProperty are refused at every level (tested).",
        [E.schema, E.reg],
      );
    if (file === "format-time.json")
      return NOTUSED('format "time"', [E.schema]);
    if (file.startsWith("format-") || file.startsWith("optional/format"))
      return NOTUSED(`The format in ${file}`, [E.schema]);
    if (
      [
        "dynamicRef.json",
        "optional/dynamicRef.json",
        "id.json",
        "unevaluatedItems.json",
        "unevaluatedProperties.json",
        "vocabulary.json",
        "optional/cross-draft.json",
        "optional/non-schemas.json",
      ].includes(file)
    )
      return NOTUSED(`The keyword family in ${file}`, [E.schema]);
    if (file === "enum.json") return NOTUSED("An empty enum", [E.schema]);
    if (["optional/bignum.json", "optional/float-overflow.json"].includes(file))
      return out(
        C.OUTSIDE,
        "n/a",
        "Numbers beyond 2^53 are not in the profile: numeric keywords are small integer bounds and semantic validation bounds approvedMinutes.",
        [E.schema, E.sem],
      );
  }
  return out(C.INVESTIGATE, "open", "No rule matched.", []);
}

// ---- build -----------------------------------------------------------------------------------
const entries = [];
for (const [suite, set] of Object.entries(expected))
  for (const key of Object.keys(set))
    entries.push({
      suite,
      id: key,
      baseline: "failed",
      current: "recorded failure",
      ...classify(suite, key),
    });
for (const [suite, set] of Object.entries(FIXED))
  for (const key of Object.keys(set)) {
    if (key in expected[suite])
      throw new Error(`${key} is both fixed and still expected`);
    entries.push({
      suite,
      id: key,
      baseline: "failed",
      current: "passes",
      ...classify(suite, key),
    });
  }
entries.sort((a, b) => (a.suite + a.id).localeCompare(b.suite + b.id));

const counts = {};
for (const e of entries) counts[e.category] = (counts[e.category] || 0) + 1;
const unclassified = entries.filter((e) => e.category === C.INVESTIGATE);
const doc = {
  note: "Generated by conformance/official/classify-impact.mjs. Classification of each failure recorded at baseline bf844fc1a6d7b14b0e822c3bf52bb3b45798fc6e. Library-level results only; not a conformance percentage.",
  baselineFailures: entries.length,
  recordedFailuresNow: entries.filter((e) => e.current === "recorded failure")
    .length,
  fixedOnThisBranch: entries.filter((e) => e.current === "passes").length,
  counts,
  facts,
  entries,
};
if (entries.length !== 299)
  throw new Error(`expected 299 baseline failures, found ${entries.length}`);

// ---- Markdown matrix ---------------------------------------------------------------------------
const group = new Map();
for (const e of entries) {
  const k = [e.suite, e.category, e.status, e.rationale].join("\u0000");
  (group.get(k) ?? group.set(k, []).get(k)).push(e.id);
}
const rows = [...group.entries()].sort().map(([k, ids]) => {
  const [suite, category, status, rationale] = k.split("\u0000");
  const ev = entries
    .find((e) => e.suite === suite && e.id === ids[0])
    .evidence.map((x) => `\`${x}\``)
    .join("<br>");
  return `| ${suite} | ${ids.length} | ${category} | ${status} | ${rationale.replace(/\|/g, "\\|")} | ${ev} |`;
});
const md = `# Profile impact matrix

<!-- Generated by conformance/official/classify-impact.mjs; do not edit. -->

Classification of all ${entries.length} library-level failures recorded at the accepted baseline
(\`bf844fc1a6d7b14b0e822c3bf52bb3b45798fc6e\`) against the Tiwizi credential profile. Per-failure records with
evidence: [\`impact-classification.json\`](impact-classification.json). This is an analysis of third-party library
behaviour against the profile. It is **not** a conformance percentage and **not** independent approval.

| Category | Count |
| --- | ---: |
${Object.values(C)
  .map((c) => `| ${c} | ${counts[c] ?? 0} |`)
  .join("\n")}

Currently recorded failures: ${doc.recordedFailuresNow}. Remediated on this branch: ${doc.fixedOnThisBranch}.

## Facts the rules rest on (computed from the frozen artifacts)

- Schema keywords used: ${facts.schemaKeywordsUsed.map((k) => `\`${k}\``).join(", ")}; formats: ${facts.schemaFormatsUsed.map((k) => `\`${k}\``).join(", ")}; no \`$ref\`/\`$dynamicRef\`/\`$anchor\`.
- Pinned contexts use the JSON-LD keywords ${facts.contextKeywordKeys.map((k) => `\`${k}\``).join(", ")} and keyword values ${facts.contextKeywordValues.map((k) => `\`${k}\``).join(", ")}; ${facts.contextScopedContexts} scoped contexts; no \`@nest\`, \`@direction\`, \`@index\`, \`@list\`, \`@base\`, \`@language\` or context-level \`@vocab\`.
- ${facts.stackJsonLdCalls}.

## Matrix

| Suite | Failures | Category | Status | Rationale | Evidence |
| --- | ---: | --- | --- | --- | --- |
${rows.join("\n")}

Nothing is classified "${C.INVESTIGATE}": ${unclassified.length} entries.
`;

const jsonText = `${JSON.stringify(doc, null, 2)}\n`;
const files = [
  ["conformance/official/impact-classification.json", jsonText],
  ["conformance/official/PROFILE_IMPACT_MATRIX.md", md],
];
if (unclassified.length)
  throw new Error(`${unclassified.length} unclassified failures`);
if (process.argv.includes("--check")) {
  for (const [p, text] of files) {
    let cur = "";
    try {
      cur = readFileSync(join(root, p), "utf8");
    } catch {}
    if (cur !== text) {
      console.error(
        `${p} is out of date: run node conformance/official/classify-impact.mjs then prettier`,
      );
      process.exit(1);
    }
  }
  console.log(
    `impact classification current (${entries.length} failures: ${JSON.stringify(counts)})`,
  );
} else {
  for (const [p, text] of files) writeFileSync(join(root, p), text);
  console.log(JSON.stringify(counts));
}
