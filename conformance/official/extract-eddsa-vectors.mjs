// Extracts the eddsa-rdfc-2022 example vectors from the W3C Recommendation (Appendix B.1 and B.2)
// into vectors/ with citations. Offline runs use the stored result; `--check` re-fetches and compares.
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pins } from "./fetch.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(
  here,
  "vectors",
  "vc-di-eddsa-rec-20250515-appendix-b.json",
);
const sha = (b) => createHash("sha256").update(b).digest("hex");

function decode(html) {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

function examples(html) {
  const map = {};
  for (const m of html.matchAll(
    /<div class="example" id="(example-[a-z0-9-]+)">(.*?)<\/pre>/gs,
  )) {
    const pre = /<pre[^>]*>(.*)/s.exec(m[2]);
    if (pre) map[m[1]] = decode(pre[1]).replace(/\s+$/, "");
  }
  return map;
}

async function fetchBytes(url) {
  const r = await fetch(url, {
    redirect: "follow",
    headers: { accept: "text/html,application/ld+json" },
  });
  if (!r.ok) throw new Error(`HTTP_${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}

export async function extract() {
  const resource = pins.externalResources["vc-di-eddsa-recommendation"];
  const bytes = await fetchBytes(resource.url);
  if (sha(bytes) !== resource.sha256)
    throw new Error(
      `SPEC_DIGEST_MISMATCH expected ${resource.sha256} got ${sha(bytes)}`,
    );
  const ex = examples(bytes.toString("utf8"));
  const keyPair = (text) => ({
    publicKeyMultibase: /publicKeyMultibase:\s*"([^"]+)"/.exec(text)[1],
    secretKeyMultibase: /secretKeyMultibase:\s*"([^"]+)"/.exec(text)[1],
  });
  const set = (id, section, s, names) => ({
    id,
    section,
    cryptosuite: "eddsa-rdfc-2022",
    keyPair: keyPair(ex[`example-private-and-public-keys-for-signature${s}`]),
    unsecuredCredential: JSON.parse(ex[names.credential]),
    canonicalCredential: ex[names.canonical] + "\n",
    credentialHashHex: ex[names.credHash],
    proofOptions: JSON.parse(ex[`example-proof-options-document${s}`]),
    canonicalProofOptions:
      ex[`example-canonical-proof-options-document${s}`] + "\n",
    proofOptionsHashHex:
      ex[`example-hash-of-canonical-proof-options-document-hex${s}`],
    combinedHashHex:
      ex[`example-combine-hashes-of-proof-options-and-credential-hex${s}`],
    signatureHex: ex[`example-signature-of-combined-hashes-hex${s}`],
    proofValue: ex[`example-signature-of-combined-hashes-base58-btc${s}`],
    signedCredential: JSON.parse(ex[names.signed]),
    exampleAnchors: Object.values(names),
  });
  const doc = {
    source: {
      title: resource.title,
      url: resource.url,
      retrieved: resource.retrieved,
      documentSha256: resource.sha256,
      license: resource.license,
    },
    note: "Extracted mechanically from the <pre> blocks of the named examples; contents are not edited. Sets B.1 and B.2 are the eddsa-rdfc-2022 examples; B.3 (eddsa-jcs-2022) and B.4 (Ed25519Signature2020) are different suites and are not extracted.",
    sets: [
      set("B.1", "Appendix B.1 Representation: eddsa-rdfc-2022", "", {
        credential: "example-credential-without-proof",
        canonical: "example-canonical-credential-without-proof",
        credHash: "example-hash-of-canonical-credential-without-proof-hex",
        signed: "example-signed-credential",
      }),
      set(
        "B.2",
        "Appendix B.2 Enhanced Example for Representation: eddsa-rdfc-2022",
        "-0",
        {
          credential:
            "example-employment-authorization-credential-without-proof",
          canonical:
            "example-canonical-employment-authorization-credential-without-proof",
          credHash:
            "example-hash-of-canonical-employment-authorization-credential-without-proof-hex",
          signed: "example-signed-employment-authorization-credential",
        },
      ),
    ],
  };
  return doc;
}

export async function extractContexts() {
  const ctx = {
    "https://www.w3.org/ns/credentials/examples/v2":
      pins.externalResources["credentials-examples-v2-context"],
    "https://w3id.org/citizenship/v4rc1":
      pins.externalResources["citizenship-v4rc1-context"],
  };
  const result = {};
  for (const [url, resource] of Object.entries(ctx)) {
    const bytes = await fetchBytes(resource.redirectsTo ?? resource.url);
    if (sha(bytes) !== resource.sha256)
      throw new Error(`CONTEXT_DIGEST_MISMATCH ${url}`);
    result[url] = {
      sha256: resource.sha256,
      retrieved: resource.retrieved,
      source: resource.redirectsTo ?? resource.url,
      document: JSON.parse(bytes.toString("utf8")),
    };
  }
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const doc = { ...(await extract()), contexts: await extractContexts() };
  const text = JSON.stringify(doc, null, 1) + "\n";
  if (process.argv.includes("--check")) {
    const stored = await readFile(out, "utf8");
    if (JSON.stringify(JSON.parse(stored)) !== JSON.stringify(JSON.parse(text)))
      throw new Error("STORED_VECTORS_DIFFER_FROM_FRESH_EXTRACTION");
    console.log("stored eddsa vectors match a fresh extraction");
  } else {
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, text);
    console.log("wrote", path.relative(process.cwd(), out));
  }
}
