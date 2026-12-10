// Developer Preview example — HTTP API: issue, retrieve, correct, revoke against a REAL reference
// issuer process (tiwizi-server `packages/api/bin/tiwizi-api.js`), plus the public status list.
//
// Synthetic data only. The script provisions a throw-away issuer in a temporary directory, writes
// the operator-managed authorization registry, starts the server on loopback, drives the API over
// HTTP, then stops it and deletes everything. Run from the repository root after
// `npm ci --ignore-scripts && bash scripts/prepare-sources.sh --build` (the verified tiwizi-server snapshot
// in .sources/tiwizi-server; set TIWIZI_SERVER_ROOT to use another checkout):
//
//   node examples/developer-preview/http-api/issuer-http.mjs
//
// Scope: this uses plain HTTP on 127.0.0.1 so it needs no certificates. Independent ONLINE
// VERIFICATION requires an HTTPS issuer and a separate verifier process; that is covered by the
// Docker example (examples/developer-preview/docker) and tiwizi-server `deploy/quickstart.sh`. Nothing here
// claims a verification outcome.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decodeList } from "@digitalbazaar/vc-bitstring-status-list";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const serverRoot = resolve(
  process.env.TIWIZI_SERVER_ROOT || join(root, ".sources/tiwizi-server"),
);
const { contributionDigest } = await import(
  pathToFileURL(join(serverRoot, "packages/api/dist/trusted-authorization.js"))
    .href
);
const bin = join(serverRoot, "packages/api/bin/tiwizi-api.js");
const TENANT = "tenant-a";
const ISSUER = "https://issuer.example.org/issuers/a";
const STATUS_LIST = "https://issuer.example.org/status/a";
const OPERATOR = "example-operator";
const SUBJECT = `urn:uuid:${randomUUID()}`; // opaque, issuer-scoped pseudonym

const dir = mkdtempSync(join(tmpdir(), "tiwizi-http-example-"));
const token = randomUUID() + randomUUID(); // API bearer token; only its SHA-256 goes in the config
const registryPath = join(dir, "authorization.json");
const configPath = join(dir, "config.json");
const contribution = (minutes) => ({
  activityId: `urn:uuid:${randomUUID()}`,
  start: "2025-01-10T09:00:00Z",
  end: "2025-01-10T12:00:00Z",
  approvedMinutes: minutes,
  role: "Food bank sorter",
  approvalMethod: "manual_review",
});

const registry = {
  version: 1,
  tenantId: TENANT,
  issuerId: ISSUER,
  contributionApprovals: [],
  revocations: [],
  corrections: [],
};
// The registry is the TRUSTED source of approvals (a stand-in for a volunteer-management system
// of record). Requests can never approve themselves. It must not be group/other-writable.
const saveRegistry = () => {
  writeFileSync(registryPath, JSON.stringify(registry, null, 2));
  chmodSync(registryPath, 0o600);
};
const approve = (sourceVersion, body) =>
  registry.contributionApprovals.push({
    subject: SUBJECT,
    sourceVersion,
    contributionSha256: contributionDigest(body),
    principals: [OPERATOR],
  });
saveRegistry();

writeFileSync(
  configPath,
  JSON.stringify({
    version: 1,
    role: "issuer",
    listen: { host: "127.0.0.1", port: 0 },
    apiKeys: [
      {
        id: "example",
        sha256: createHash("sha256").update(token).digest("hex"),
        tenantId: TENANT,
        principalId: OPERATOR,
        permissions: [
          "credentials:issue",
          "credentials:read",
          "credentials:revoke",
          "credentials:correct",
        ],
        allowedIssuers: [ISSUER],
      },
    ],
    issuer: {
      idempotencyPath: join(dir, "idempotency.sqlite"),
      publicResources: true,
      tenants: [
        {
          tenantId: TENANT,
          issuerId: ISSUER,
          statusListId: STATUS_LIST,
          baseDir: join(dir, "tenant-a"),
          authorizationPath: registryPath,
        },
      ],
    },
  }),
  { mode: 0o600 },
);

let server;
const results = {};
try {
  // 1. Provision once (creates the signing key, key history and the first signed status list).
  const provision = spawnSync(
    process.execPath,
    [bin, "provision", "--config", configPath, "--tenant", TENANT],
    { encoding: "utf8" },
  );
  if (provision.status !== 0)
    throw new Error(`provision failed: ${provision.stderr}`);

  // 2. Start the server and wait for its LISTENING event (port 0 = any free port).
  server = spawn(process.execPath, [bin, "--config", configPath], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const port = await new Promise((resolve, reject) => {
    let buffer = "";
    server.once("exit", () => reject(new Error("server exited early")));
    server.stdout.on("data", (chunk) => {
      buffer += chunk;
      for (const line of buffer.split("\n")) {
        try {
          const event = JSON.parse(line);
          if (event.event === "LISTENING") resolve(event.port);
        } catch {
          /* partial line */
        }
      }
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const api = async (method, path, body, key) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
        ...(key ? { "idempotency-key": key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  // Public resources are matched by the exact Host header of the configured identifier.
  const publicGet = (url) =>
    new Promise((resolve, reject) => {
      const target = new URL(url);
      httpRequest(
        {
          host: "127.0.0.1",
          port,
          path: target.pathname,
          headers: { host: target.host },
        },
        (response) => {
          let text = "";
          response.on("data", (chunk) => (text += chunk));
          response.on("end", () =>
            resolve({ status: response.statusCode, body: JSON.parse(text) }),
          );
        },
      )
        .on("error", reject)
        .end();
    });
  const revokedBits = async (...indices) => {
    const list = await publicGet(STATUS_LIST);
    const decoded = await decodeList({
      encodedList: list.body.credentialSubject.encodedList,
    });
    return Object.fromEntries(
      indices.map((i) => [i, decoded.getStatus(i) ? "revoked" : "unset"]),
    );
  };

  // 3. Issue. The Idempotency-Key makes retries safe: the same key + body replays the result.
  const first = contribution(150);
  approve("shift-v1", first);
  saveRegistry();
  const issued = await api(
    "POST",
    "/v1/credentials/issue",
    { subject: SUBJECT, sourceVersion: "shift-v1", contribution: first },
    "example-issue-1",
  );
  results.issue = {
    httpStatus: issued.status,
    state: issued.body.state,
    statusIndex: issued.body.statusIndex,
  };
  const originalId = issued.body.credentialId;

  // 4. Retrieve the signed credential.
  const retrieved = await api(
    "GET",
    `/v1/credentials/${encodeURIComponent(originalId)}`,
  );
  results.retrieve = {
    httpStatus: retrieved.status,
    cryptosuite: retrieved.body.proof?.cryptosuite,
    type: retrieved.body.type,
  };

  // 5. Correct. The operator first records the correction and the corrected contribution as
  //    trusted decisions; the API then revokes the original and activates the replacement.
  const fixed = { ...first, approvedMinutes: 160 };
  registry.corrections.push({
    credentialId: originalId,
    sourceVersion: "shift-v2",
    principals: [OPERATOR],
  });
  approve("shift-v2", fixed);
  saveRegistry();
  const corrected = await api(
    "POST",
    `/v1/credentials/${encodeURIComponent(originalId)}/correct`,
    { sourceVersion: "shift-v2", contribution: fixed },
    "example-correct-1",
  );
  results.correct = {
    httpStatus: corrected.status,
    state: corrected.body.state,
    originalState: corrected.body.originalState,
    replacesCredentialId: corrected.body.replacesCredentialId === originalId,
  };
  const replacementId = corrected.body.credentialId;

  // 6. Revoke the replacement.
  registry.revocations.push({
    credentialId: replacementId,
    reasons: ["issued_in_error"],
    principals: [OPERATOR],
  });
  saveRegistry();
  const revoked = await api(
    "POST",
    `/v1/credentials/${encodeURIComponent(replacementId)}/revoke`,
    { reason: "issued_in_error" },
    "example-revoke-1",
  );
  results.revoke = { httpStatus: revoked.status, state: revoked.body.state };

  // 7. The public status list now has both bits set. This is a raw bit read, not a verification:
  //    use an independent verifier for proof, key authorization, freshness and rollback checks.
  results.statusBits = await revokedBits(
    issued.body.statusIndex,
    Number(corrected.body.statusListIndex),
  );

  // 8. An unauthenticated request is refused.
  const anonymous = await fetch(
    `${base}/v1/credentials/${encodeURIComponent(originalId)}`,
  );
  results.unauthenticated = anonymous.status;
} finally {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise((resolve) => server.once("exit", resolve));
  }
  rmSync(dir, { recursive: true, force: true });
}
console.log(JSON.stringify(results, null, 2));
