// Shared loader/runner for the portable vectors: pins the documents, runs the Tiwizi reference
// verifier on one (credential, status list) pair under a profile. Needs `npm run build` first.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createOfflineResolver,
  verifyCredentialWrapper,
} from "@volunteer-protocol/sdk";

export const here = dirname(fileURLToPath(import.meta.url));
export const root = join(here, "../../..");
export const read = (path) =>
  JSON.parse(readFileSync(join(here, path), "utf8"));
export const manifest = read("manifest.json");
const schema = JSON.parse(
  readFileSync(join(root, "spec/v0.1/schemas/credential.schema.json"), "utf8"),
);

// Pinned contexts must match the digests recorded in the manifest.
export const pinned = new Map();
for (const [id, { file, sha256 }] of Object.entries(manifest.contexts)) {
  const bytes = readFileSync(join(here, file));
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== sha256) throw new Error(`context digest mismatch: ${id}`);
  pinned.set(id, JSON.parse(bytes.toString("utf8")));
}
const controller = read(manifest.publicMaterial.controller);
pinned.set(controller.id, controller);
for (const file of manifest.publicMaterial.publicKeys) {
  const key = read(file);
  pinned.set(key.id, key);
}
const historyFile = read(manifest.publicMaterial.keyHistory);
export const history = {
  issuer: historyFile.issuer,
  tenantId: historyFile.tenantId,
  getKey: (id) => historyFile.keys.find((k) => k.key.id === id),
  listKeys: () => historyFile.keys.map((k) => k.key),
  checkpointValue: () => ({ ...historyFile.checkpoint }),
};

/** Contract of a rollback memory: refuse an older validFrom, and equal validFrom with other bytes. */
export function memoryStore() {
  const seen = new Map();
  return {
    async observe(id, { validFrom, digest }) {
      const prior = seen.get(id);
      if (
        prior &&
        (validFrom < prior.validFrom ||
          (validFrom === prior.validFrom && digest !== prior.digest))
      )
        return false;
      seen.set(id, { validFrom, digest });
      return true;
    },
  };
}

export async function run(profile, credentialPath, statusPath, rollbackStore) {
  const credential = read(credentialPath);
  const resolver = createOfflineResolver({ pinnedDocuments: pinned });
  const policy =
    profile === "current"
      ? {
          authorizationPolicy: {
            mode: "current",
            history,
            tenantId: manifest.tenantId,
          },
        }
      : {};
  const result = await verifyCredentialWrapper({
    credential,
    statusDocument: read(statusPath),
    documentLoader: resolver,
    schema,
    statusPolicy: { maxAgeMs: manifest.statusPolicy.maxAgeMs, rollbackStore },
    now: new Date(manifest.now),
    ...policy,
  });
  return {
    proof: result.proof,
    issuerAuthorization: result.issuerAuthorization,
    status: result.status,
    issuerTrust: result.issuerTrust,
    issues: [...(result.issues ?? [])].map((i) =>
      typeof i === "string" ? i : (i.code ?? JSON.stringify(i)),
    ),
  };
}
