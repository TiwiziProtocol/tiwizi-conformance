// TEST-ONLY adapter: exposes the Tiwizi SDK to the W3C interface suites through VC-API style endpoints.
// It is never imported by a production package, is not in any package "files" list or Docker image, binds to
// a loopback address only, and holds an ephemeral synthetic key. It calls the same SDK operations and the
// same profile validation as production; it has no permissive mode. It only ever rejects MORE than the SDK:
// a request that cannot be mapped onto the profile's IssuanceRequest is refused with PROFILE_RESTRICTION.
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import * as vc from "@digitalbazaar/vc";
import * as keys from "@digitalbazaar/ed25519-multikey";
import { DataIntegrityProof } from "@digitalbazaar/data-integrity";
import { cryptosuite } from "@digitalbazaar/eddsa-rdfc-2022-cryptosuite";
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
  exportCredential,
  issueCredential,
  verifyCredentialWrapper,
} from "@volunteer-protocol/sdk";
import { createShapeValidator } from "@volunteer-protocol/core/schema";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const LOOPBACK = new Set(["127.0.0.1", "::1"]);
export const ISSUER_ID = "https://issuer.example.org/issuer";
const STATUS = "https://issuer.example.org/status/1";
const TENANT = "tenant-interface-adapter";
const MAX_AGE = 3_600_000;

export async function startAdapter({ host = "127.0.0.1", port = 0 } = {}) {
  if (process.env.TIWIZI_INTERFACE_ADAPTER !== "1")
    throw new Error(
      "ADAPTER_DISABLED: set TIWIZI_INTERFACE_ADAPTER=1; this is a test-only component",
    );
  if (process.env.NODE_ENV === "production")
    throw new Error("ADAPTER_REFUSED: NODE_ENV=production");
  if (!LOOPBACK.has(host))
    throw new Error(`ADAPTER_REFUSED: ${host} is not a loopback address`);

  const schema = JSON.parse(
    readFileSync(
      join(root, "spec/v0.1/schemas/credential.schema.json"),
      "utf8",
    ),
  );
  const validateShape = createShapeValidator(schema);
  const portable = join(root, "conformance/vectors/portable");
  const manifest = JSON.parse(
    readFileSync(join(portable, "manifest.json"), "utf8"),
  );
  const key = await keys.generate({ controller: ISSUER_ID });
  const publicKey = await key.export({ publicKey: true, includeContext: true });
  const pinned = new Map([
    [
      ISSUER_ID,
      {
        "@context": [
          "https://www.w3.org/ns/did/v1",
          "https://w3id.org/security/multikey/v1",
        ],
        id: ISSUER_ID,
        assertionMethod: [publicKey],
      },
    ],
    [publicKey.id, publicKey],
    ...Object.entries(manifest.contexts).map(([id, c]) => [
      id,
      JSON.parse(readFileSync(join(portable, c.file), "utf8")),
    ]),
  ]);
  const loader = createOfflineResolver({ pinnedDocuments: pinned });
  const signingLoader = async (u) =>
    pinned.has(u)
      ? { document: pinned.get(u), documentUrl: u, contextUrl: null }
      : vc.defaultDocumentLoader(u);

  const dir = mkdtempSync(join(tmpdir(), "tiwizi-interface-adapter-"));
  const history = createKeyHistory({
    path: join(dir, "h.sqlite"),
    tenantId: TENANT,
    issuer: ISSUER_ID,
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
    maxAgeMs: MAX_AGE,
  };
  const store = createSqliteIssuanceStore(
    join(dir, "i.sqlite"),
    (r) => r.approved === true,
    cfg,
  );
  const publisher = createSqlitePublicationStore(join(dir, "p.sqlite"));
  const suite = new DataIntegrityProof({ signer: key.signer(), cryptosuite });
  const list = await createCredential({
    id: STATUS,
    list: new BitstringStatusList({ length: 131072 }),
    statusPurpose: "revocation",
  });
  Object.assign(list, {
    issuer: ISSUER_ID,
    validFrom: new Date(Date.now() - 1000).toISOString(),
    validUntil: new Date(Date.now() + MAX_AGE).toISOString(),
  });
  await publisher.compareAndSwap(
    STATUS,
    null,
    await vc.issue({
      credential: list,
      suite,
      documentLoader: signingLoader,
    }),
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
    maxAgeMs: MAX_AGE,
  });

  const log = [];
  let title = null;
  const note = (entry) => log.push({ title, ...entry });
  const reply = (res, status, body) => {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(text),
    });
    res.end(text);
  };
  const restricted = (reasons) => ({
    errors: [{ code: "PROFILE_RESTRICTION", message: reasons.join("; ") }],
  });

  // Maps a generic credential onto the profile's IssuanceRequest. Returns {request} or {reasons}.
  function mapToProfileRequest(credential) {
    const reasons = [];
    const c = credential && typeof credential === "object" ? credential : null;
    if (!c) return { reasons: ["credential is not an object"] };
    const types = [].concat(c.type ?? []);
    if (!types.includes("VolunteerContributionCredential"))
      reasons.push("type is not VolunteerContributionCredential");
    if (typeof c.issuer !== "string") reasons.push("issuer is not a string");
    else if (c.issuer !== ISSUER_ID)
      reasons.push("issuer is not the adapter's issuer");
    const subject = c.credentialSubject;
    if (!subject || typeof subject !== "object" || Array.isArray(subject))
      reasons.push("credentialSubject is not a single object");
    else {
      if (typeof subject.id !== "string") reasons.push("subject id missing");
      if (!subject.contribution || typeof subject.contribution !== "object")
        reasons.push("contribution missing");
    }
    if (reasons.length) return { reasons };
    return {
      request: {
        issuer: ISSUER_ID,
        tenantId: TENANT,
        subject: subject.id,
        sourceVersion: `iface-${randomUUID()}`,
        approved: true,
        contribution: subject.contribution,
      },
    };
  }

  async function issue(body) {
    const mapped = mapToProfileRequest(body?.credential);
    if (!mapped.request) {
      note({
        endpoint: "issue",
        profileInput: false,
        accepted: false,
        code: "PROFILE_RESTRICTION",
        reasons: mapped.reasons,
      });
      return [400, restricted(mapped.reasons)];
    }
    try {
      const status = await publisher.read(STATUS);
      const { credentialId } = await issueCredential(
        issuer,
        mapped.request,
        status,
      );
      const text = await exportCredential(
        store,
        mapped.request,
        credentialId,
        await publisher.read(STATUS),
      );
      note({ endpoint: "issue", profileInput: true, accepted: true });
      return [201, { verifiableCredential: JSON.parse(text) }];
    } catch (error) {
      note({
        endpoint: "issue",
        profileInput: true,
        accepted: false,
        code: error?.code ?? "ERROR",
        reasons: [String(error?.message ?? error)],
      });
      return [
        400,
        {
          errors: [
            {
              code: error?.code ?? "ISSUANCE_REFUSED",
              message: String(error?.message ?? error),
            },
          ],
        },
      ];
    }
  }

  async function verify(body) {
    const credential = body?.verifiableCredential;
    const shape =
      credential && typeof credential === "object"
        ? validateShape(credential)
        : [{ message: "not an object" }];
    try {
      const r = await verifyCredentialWrapper({
        credential,
        statusDocument: await publisher.read(STATUS),
        documentLoader: loader,
        schema,
        authorizationPolicy: { mode: "current", history, tenantId: TENANT },
        statusPolicy: { maxAgeMs: MAX_AGE },
        now: new Date(),
      });
      const verified =
        r.proof === "valid" &&
        r.issuerAuthorization === "valid" &&
        r.status === "active";
      note({
        endpoint: "verify",
        profileInput: shape.length === 0,
        accepted: verified,
        code: verified ? undefined : "NOT_VERIFIED",
        reasons: r.issues.map((i) => i.code ?? String(i)),
      });
      return verified
        ? [200, { verified: true, checks: ["proof"] }]
        : [
            400,
            {
              errors: [
                {
                  code: "NOT_VERIFIED",
                  message: JSON.stringify({
                    proof: r.proof,
                    issuerAuthorization: r.issuerAuthorization,
                    status: r.status,
                    issues: r.issues.map((i) => i.code ?? String(i)),
                  }),
                },
              ],
            },
          ];
    } catch (error) {
      note({
        endpoint: "verify",
        profileInput: shape.length === 0,
        accepted: false,
        code: "VERIFY_ERROR",
        reasons: [String(error?.message ?? error)],
      });
      return [
        400,
        {
          errors: [
            { code: "VERIFY_ERROR", message: String(error?.message ?? error) },
          ],
        },
      ];
    }
  }

  const server = createServer(async (req, res) => {
    try {
      if (
        !LOOPBACK.has(req.socket.remoteAddress ?? "") &&
        req.socket.remoteAddress !== "::ffff:127.0.0.1"
      ) {
        return reply(res, 403, { errors: [{ message: "loopback only" }] });
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1_000_000)
          return reply(res, 413, { errors: [{ message: "too large" }] });
        chunks.push(chunk);
      }
      let body = null;
      if (chunks.length) {
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          return reply(res, 400, { errors: [{ message: "invalid JSON" }] });
        }
      }
      const path = req.url?.split("?")[0];
      if (req.method === "GET" && path === "/__log")
        return reply(res, 200, log);
      if (req.method !== "POST")
        return reply(res, 405, { errors: [{ message: "method" }] });
      if (path === "/__test-context") {
        title = body?.title ?? null;
        return reply(res, 200, {});
      }
      if (path === "/credentials/issue")
        return reply(res, ...(await issue(body)));
      if (path === "/credentials/verify")
        return reply(res, ...(await verify(body)));
      if (path === "/presentations/verify") {
        note({
          endpoint: "presentation",
          profileInput: false,
          accepted: false,
          code: "PROFILE_RESTRICTION",
        });
        return reply(
          res,
          400,
          restricted(["verifiable presentations are outside the profile"]),
        );
      }
      return reply(res, 404, { errors: [{ message: "not found" }] });
    } catch (error) {
      note({
        endpoint: "internal",
        accepted: false,
        code: "ADAPTER_ERROR",
        reasons: [String(error?.message ?? error)],
      });
      return reply(res, 500, {
        errors: [
          { code: "ADAPTER_ERROR", message: String(error?.message ?? error) },
        ],
      });
    }
  });
  await new Promise((resolve) => server.listen(port, host, resolve));
  const { port: bound } = server.address();
  return {
    url: `http://${host === "::1" ? "[::1]" : host}:${bound}`,
    issuerId: ISSUER_ID,
    log,
    close: () =>
      new Promise((resolve) =>
        server.close(() => {
          rmSync(dir, { recursive: true, force: true });
          resolve();
        }),
      ),
  };
}
