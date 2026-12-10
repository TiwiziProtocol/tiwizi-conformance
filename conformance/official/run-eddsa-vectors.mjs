// W3C Recommendation "Data Integrity EdDSA Cryptosuites v1.0" Appendix B example vectors (eddsa-rdfc-2022)
// run deterministically through the Digital Bazaar stack that Tiwizi uses (vc, data-integrity,
// eddsa-rdfc-2022-cryptosuite, ed25519-multikey). Every step the specification publishes is compared.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import jsigs from "jsonld-signatures";
import * as vc from "@digitalbazaar/vc";
import * as multikey from "@digitalbazaar/ed25519-multikey";
import { DataIntegrityProof } from "@digitalbazaar/data-integrity";
import { cryptosuite } from "@digitalbazaar/eddsa-rdfc-2022-cryptosuite";
import {
  OUTCOME,
  here,
  printSummary,
  stackLibraries,
  writeResult,
} from "./lib/common.mjs";

const sha256hex = (s) => createHash("sha256").update(s).digest("hex");

export async function run() {
  const vectors = JSON.parse(
    await readFile(
      path.join(here, "vectors", "vc-di-eddsa-rec-20250515-appendix-b.json"),
      "utf8",
    ),
  );
  const { jsonld, versions } = stackLibraries();
  const tests = [];
  const record = (id, name, ok, detail) =>
    tests.push({
      id,
      name,
      outcome: ok ? OUTCOME.passed : OUTCOME.failed,
      ...(ok ? {} : { detail }),
    });
  for (const set of vectors.sets) {
    const vmId = set.proofOptions.verificationMethod;
    const did = vmId.split("#")[0];
    const docs = new Map(
      Object.entries(vectors.contexts).map(([url, c]) => [url, c.document]),
    );
    const keyDoc = {
      "@context": "https://w3id.org/security/multikey/v1",
      id: vmId,
      type: "Multikey",
      controller: did,
      publicKeyMultibase: set.keyPair.publicKeyMultibase,
    };
    docs.set(vmId, keyDoc);
    docs.set(did, {
      "@context": [
        "https://www.w3.org/ns/did/v1",
        "https://w3id.org/security/multikey/v1",
      ],
      id: did,
      assertionMethod: [keyDoc],
    });
    const documentLoader = async (url) =>
      docs.has(url)
        ? { contextUrl: null, documentUrl: url, document: docs.get(url) }
        : vc.defaultDocumentLoader(url);
    const c14n = (doc) =>
      jsonld.canonize(doc, {
        algorithm: "RDFC-1.0",
        format: "application/n-quads",
        documentLoader,
        safe: true,
      });
    const step = async (suffix, name, fn) => {
      try {
        const [ok, detail] = await fn();
        record(`${set.id}/${suffix}`, `${set.id} ${name}`, ok, detail);
      } catch (error) {
        record(
          `${set.id}/${suffix}`,
          `${set.id} ${name}`,
          false,
          `exception: ${String(error.message).slice(0, 200)}`,
        );
      }
    };
    let credentialHash;
    let proofHash;
    await step(
      "canonical-credential",
      "canonical form of the unsecured credential",
      async () => {
        const actual = await c14n(set.unsecuredCredential);
        credentialHash = sha256hex(actual);
        return [
          actual === set.canonicalCredential,
          "canonical N-Quads differ from the specification",
        ];
      },
    );
    await step(
      "credential-hash",
      "SHA-256 of the canonical credential",
      async () => [
        credentialHash === set.credentialHashHex,
        `got ${credentialHash}`,
      ],
    );
    await step(
      "canonical-proof-options",
      "canonical form of the proof options document",
      async () => {
        const actual = await c14n(set.proofOptions);
        proofHash = sha256hex(actual);
        return [
          actual === set.canonicalProofOptions,
          "canonical N-Quads differ from the specification",
        ];
      },
    );
    await step(
      "proof-options-hash",
      "SHA-256 of the canonical proof options",
      async () => [proofHash === set.proofOptionsHashHex, `got ${proofHash}`],
    );
    await step(
      "combined-hash",
      "proof-options hash followed by credential hash",
      async () => [
        proofHash + credentialHash === set.combinedHashHex,
        "concatenation differs",
      ],
    );
    const key = await multikey.from({
      "@context": "https://w3id.org/security/multikey/v1",
      type: "Multikey",
      id: vmId,
      controller: did,
      publicKeyMultibase: set.keyPair.publicKeyMultibase,
      secretKeyMultibase: set.keyPair.secretKeyMultibase,
    });
    await step(
      "signature",
      "Ed25519 signature over the combined hash (hex)",
      async () => {
        const sig = await key
          .signer()
          .sign({ data: Buffer.from(set.combinedHashHex, "hex") });
        return [
          Buffer.from(sig).toString("hex") === set.signatureHex,
          "signature bytes differ",
        ];
      },
    );
    await step(
      "signed-credential",
      "issuing through vc/data-integrity reproduces the specification's signed credential",
      async () => {
        const signed = await vc.issue({
          credential: structuredClone(set.unsecuredCredential),
          suite: new DataIntegrityProof({
            signer: key.signer(),
            date: new Date(set.proofOptions.created),
            cryptosuite,
          }),
          documentLoader,
        });
        const same =
          JSON.stringify(sortKeys(signed)) ===
          JSON.stringify(sortKeys(set.signedCredential));
        return [
          same && signed.proof.proofValue === set.proofValue,
          same
            ? "proofValue differs"
            : `signed credential differs (proofValue ${signed.proof?.proofValue})`,
        ];
      },
    );
    await step(
      "verify-proof",
      "Verify Proof (specification §3.2.2) accepts the specification's signed credential",
      async () => {
        const result = await jsigs.verify(
          structuredClone(set.signedCredential),
          {
            suite: new DataIntegrityProof({ cryptosuite }),
            purpose: new jsigs.purposes.AssertionProofPurpose(),
            documentLoader,
          },
        );
        return [
          result.verified === true,
          `verified=${result.verified} ${JSON.stringify(result.error?.errors?.map((e) => e.message) ?? "")}`.slice(
            0,
            220,
          ),
        ];
      },
    );
    await step(
      "verify-proof-tampered",
      "Verify Proof rejects the signed credential after altering one claim (negative control added by Tiwizi, not upstream)",
      async () => {
        const tampered = structuredClone(set.signedCredential);
        tampered.name = `${tampered.name} (altered)`;
        const result = await jsigs.verify(tampered, {
          suite: new DataIntegrityProof({ cryptosuite }),
          purpose: new jsigs.purposes.AssertionProofPurpose(),
          documentLoader,
        });
        return [result.verified === false, "tampered credential was accepted"];
      },
    );
    await step(
      "verify-vc-layer",
      "@digitalbazaar/vc verifyCredential accepts the specification's signed credential",
      async () => {
        const result = await vc.verifyCredential({
          credential: structuredClone(set.signedCredential),
          suite: new DataIntegrityProof({ cryptosuite }),
          documentLoader,
        });
        return [
          result.verified === true,
          `verified=${result.verified} ${JSON.stringify(result.error?.errors?.map((e) => e.message) ?? result.error?.message ?? "")}`.slice(
            0,
            220,
          ),
        ];
      },
    );
  }
  const notApplicable = [
    [
      "B.3",
      "Appendix B.3 Representation: eddsa-jcs-2022",
      "eddsa-jcs-2022 is a different cryptosuite; the Tiwizi profile uses only eddsa-rdfc-2022",
    ],
    [
      "B.4",
      "Appendix B.4 Representation: Ed25519Signature2020",
      "Ed25519Signature2020 is a legacy suite outside the Tiwizi profile",
    ],
  ];
  for (const [id, name, detail] of notApplicable)
    tests.push({ id, name, outcome: OUTCOME.notApplicable, detail });
  return writeResult({
    id: "eddsa-rdfc-2022-spec-vectors",
    layer: "library",
    title:
      "Data Integrity EdDSA Cryptosuites v1.0 (W3C Recommendation 2025-05-15): Appendix B eddsa-rdfc-2022 example vectors",
    subject: {
      libraries: {
        ...versions,
        "@digitalbazaar/vc": "7.3.0",
        "@digitalbazaar/data-integrity": "2.5.0",
        "@digitalbazaar/eddsa-rdfc-2022-cryptosuite": "1.3.0",
        "@digitalbazaar/ed25519-multikey": "1.3.1",
      },
    },
    tests,
    notes: [
      "Vectors are the specification's own example data (conformance/official/vectors/…), extracted with citation by extract-eddsa-vectors.mjs; they are specification examples, not an official W3C test suite.",
      "Key, created timestamp and contexts are fixed, so the signature is deterministic and compared byte-for-byte with the published proofValue.",
    ],
    extra: {
      upstream: {
        document: vectors.source.url,
        retrieved: vectors.source.retrieved,
        documentSha256: vectors.source.documentSha256,
      },
    },
  });
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sortKeys(v[k])]),
    );
  return v;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  printSummary(await run());
