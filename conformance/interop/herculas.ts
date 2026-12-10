// Proof-only cross-suite experiment; both stacks share Digital Bazaar RDF libraries.
import { EddsaRdfc2022 } from "jsr:@herculas/vc-suite-eddsa@0.5.7";
const fixture = JSON.parse(
  await Deno.readTextFile("conformance/fixtures/synthetic-proof.json"),
);
const vcContext = JSON.parse(
  await Deno.readTextFile(
    "node_modules/@digitalbazaar/credentials-context/contexts/v2.jsonld",
  ),
);
const custom = JSON.parse(
  await Deno.readTextFile("spec/v0.1/contexts/contribution.jsonld"),
);
const docs = new Map([
  ["https://www.w3.org/ns/credentials/v2", vcContext],
  ["urn:volunteer-protocol:v0.1:context", custom],
  [fixture.publicKey.id, fixture.publicKey],
  [fixture.controller.id, fixture.controller],
]);
const documentLoader = async (id: string) => {
  if (!docs.has(id)) throw new Error("UNKNOWN_DOCUMENT");
  return { document: docs.get(id), documentUrl: id, contextUrl: null };
};
const good = await EddsaRdfc2022.verifyProof(fixture.credential, {
  documentLoader,
});
if (!good.verified) throw new Error("PROOF_REJECTED");
const changed = structuredClone(fixture.credential);
changed.credentialSubject.contribution.approvedMinutes = 149;
const bad = await EddsaRdfc2022.verifyProof(changed, { documentLoader });
if (bad.verified) throw new Error("TAMPERING_NOT_DETECTED");
console.log("PASS: fixture proof verified; modified credential rejected");
