// Developer Preview example — SDK: issue, export, verify offline, correct, revoke.
//
// Synthetic data only. Everything runs in one process against throw-away SQLite files in a
// temporary directory; no network access is used. Run from the repository root after
// `npm ci --ignore-scripts && npm run build`:
//
//   node examples/developer-preview/sdk/issue-verify-correct-revoke.mjs
//
// Honesty note: the verification step below runs in the SAME process as the issuer and reads the
// issuer's own key history and publication store. It shows the SDK calls and their separate
// outcomes; it is NOT evidence of independent verification. For a verifier that holds no issuer
// state and fetches everything over HTTPS, see examples/developer-preview/http-api and docker.
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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
  createSqliteIssuanceStore,
  createSqlitePublicationStore,
  exportCredential,
  issueCredential,
  publishRevocation,
  requestCorrection,
  requestRevocation,
  verifyCredentialWrapper,
} from "@volunteer-protocol/sdk";

const ISSUER = "https://issuer.example.org/issuer";
const STATUS_LIST = "https://issuer.example.org/status/1";
const TENANT = "example-tenant";
const CONTEXT_URN = "urn:volunteer-protocol:v0.1:context"; // frozen v0.1 identifier
const spec = new URL("../../../spec/v0.1/", import.meta.url);
const readJson = async (path) =>
  JSON.parse(await readFile(fileURLToPath(new URL(path, spec)), "utf8"));

const dir = await mkdtemp(join(tmpdir(), "tiwizi-sdk-example-"));
const results = {};
try {
  // 1. Issuer key and the public controller document the verifier will pin.
  const key = await keys.generate({ controller: ISSUER });
  const publicKey = await key.export({ publicKey: true, includeContext: true });
  const controller = {
    "@context": [
      "https://www.w3.org/ns/did/v1",
      "https://w3id.org/security/multikey/v1",
    ],
    id: ISSUER,
    assertionMethod: [publicKey],
  };
  const schema = await readJson("schemas/credential.schema.json");
  const pinned = new Map([
    [ISSUER, controller],
    [publicKey.id, publicKey],
    [CONTEXT_URN, await readJson("contexts/contribution.jsonld")],
    [
      "https://www.w3.org/ns/credentials/v2",
      (await vc.defaultDocumentLoader("https://www.w3.org/ns/credentials/v2"))
        .document,
    ],
  ]);
  // Offline-first loader: only pinned documents (plus the standard W3C contexts bundled with the
  // Digital Bazaar loader). Anything else is refused.
  const documentLoader = async (url) => {
    if (pinned.has(url))
      return { document: pinned.get(url), documentUrl: url, contextUrl: null };
    return vc.defaultDocumentLoader(url);
  };

  // 2. Key history: the issuer's record of which keys are authorized and active.
  const history = createKeyHistory({
    path: join(dir, "history.sqlite"),
    tenantId: TENANT,
    issuer: ISSUER,
    authorize: (actor) => actor === "operator",
  });
  await history.register("operator", "example-register", publicKey);
  history.activate("operator", "example-activate", publicKey.id);

  // 3. Stores. The issuance store asks YOUR callback whether a request is approved. In a real
  //    deployment this is where the organization's approval system is consulted.
  const approve = (request) =>
    request.issuer === ISSUER &&
    request.tenantId === TENANT &&
    request.approved === true;
  const store = createSqliteIssuanceStore(
    join(dir, "issuance.sqlite"),
    approve,
    {
      schema,
      statusListCredential: STATUS_LIST,
      keyHistory: history,
      tenantId: TENANT,
      documentLoader,
      maxAgeMs: 3_600_000,
    },
  );
  const publisher = createSqlitePublicationStore(join(dir, "publisher.sqlite"));

  // 4. Publish an initial signed status list (bit 0..n unset = active).
  const list = await createCredential({
    id: STATUS_LIST,
    list: new BitstringStatusList({ length: 131072 }),
    statusPurpose: "revocation",
  });
  Object.assign(list, {
    issuer: ISSUER,
    validFrom: new Date(Date.now() - 1000).toISOString(),
    validUntil: new Date(Date.now() + 3_600_000).toISOString(),
  });
  const initialStatus = await vc.issue({
    credential: list,
    suite: new DataIntegrityProof({ signer: key.signer(), cryptosuite }),
    documentLoader,
  });
  await publisher.compareAndSwap(STATUS_LIST, null, initialStatus);

  const issuer = createIssuer({
    store,
    signer: key.signer(),
    schema,
    statusListCredential: STATUS_LIST,
    keyHistory: history,
    tenantId: TENANT,
    publisher,
    documentLoader,
    maxAgeMs: 3_600_000,
  });

  // 5. Issue. Identifiers are opaque UUID URNs: never put names or contact data in them.
  const subject = `urn:uuid:${randomUUID()}`;
  const request = {
    issuer: ISSUER,
    tenantId: TENANT,
    subject,
    sourceVersion: "shift-2025-01-v1",
    approved: true,
    contribution: {
      activityId: `urn:uuid:${randomUUID()}`,
      start: "2025-01-10T09:00:00Z",
      end: "2025-01-10T12:00:00Z",
      approvedMinutes: 150,
      role: "Food bank sorter",
      approvalMethod: "manual_review",
    },
  };
  const issued = await issueCredential(
    issuer,
    request,
    await publisher.read(STATUS_LIST),
  );
  results.issued = issued.credentialId;

  // 6. Export the signed credential (this is what you would hand to the volunteer).
  const exported = JSON.parse(
    await exportCredential(
      store,
      request,
      issued.credentialId,
      await publisher.read(STATUS_LIST),
    ),
  );

  // 7. Verify. Outcomes are reported separately; there is no "verified" boolean.
  const verify = async (credential) => {
    const outcome = await verifyCredentialWrapper({
      credential,
      statusDocument: await publisher.read(STATUS_LIST),
      documentLoader,
      schema,
      statusPolicy: { maxAgeMs: 3_600_000 },
      authorizationPolicy: { mode: "current", history, tenantId: TENANT },
    });
    return {
      proof: outcome.proof,
      issuerAuthorization: outcome.issuerAuthorization,
      status: outcome.status,
      presenterIdentity: outcome.presenterIdentity,
      claimAccuracy: outcome.claimAccuracy,
    };
  };
  results.verifyActive = await verify(exported);

  // 8. Correct: a new credential supersedes the old one; the old one is revoked.
  const corrected = {
    ...request,
    sourceVersion: "shift-2025-01-v2",
    contribution: { ...request.contribution, approvedMinutes: 160 },
  };
  const replacement = await requestCorrection(
    issuer,
    corrected,
    issued.credentialId,
  );
  const correction = await publishRevocation(
    issuer,
    corrected,
    issued.credentialId,
  );
  results.correction = { replacement: replacement.credentialId, ...correction };
  results.verifyOriginalAfterCorrection = await verify(exported);
  const replacementCredential = JSON.parse(
    await exportCredential(
      store,
      corrected,
      replacement.credentialId,
      await publisher.read(STATUS_LIST),
    ),
  );
  results.verifyReplacement = await verify(replacementCredential);

  // 9. Revoke the replacement outright (e.g. issued in error).
  requestRevocation(issuer, corrected, replacement.credentialId);
  const revocation = await publishRevocation(
    issuer,
    corrected,
    replacement.credentialId,
  );
  results.revocation = revocation;
  results.verifyReplacementAfterRevocation = await verify(
    replacementCredential,
  );

  history.close();
  store.close();
  publisher.close();
} finally {
  await rm(dir, { recursive: true, force: true });
}
console.log(JSON.stringify(results, null, 2));
