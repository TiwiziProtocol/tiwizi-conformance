// Tests for the test-only W3C interface adapter (conformance/official/interface-adapter). They prove that the
// adapter (a) really goes through the SDK for profile-valid input, (b) refuses everything outside the profile
// instead of relaxing it, (c) refuses to start outside an explicit loopback test environment, and (d) is not
// reachable from any production package, Docker image or published file list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { startAdapter } from "./official/interface-adapter/adapter.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
process.env.TIWIZI_INTERFACE_ADAPTER = "1";

const post = async (base, path, body) => {
  const r = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const credentialRequest = (issuer, overrides = {}) => ({
  credential: {
    "@context": [
      "https://www.w3.org/ns/credentials/v2",
      "https://volunteer-protocol.example/contexts/v0.1",
    ],
    type: ["VerifiableCredential", "VolunteerContributionCredential"],
    issuer,
    credentialSubject: {
      id: "urn:uuid:11111111-1111-4111-8111-111111111111",
      contribution: {
        activityId: "urn:uuid:22222222-2222-4222-8222-222222222222",
        start: "2025-01-10T09:00:00Z",
        end: "2025-01-10T12:00:00Z",
        approvedMinutes: 150,
        role: "Volunteer",
        approvalMethod: "manual_review",
      },
    },
    ...overrides,
  },
  options: {},
});

test("adapter: a profile-valid credential is issued by the real SDK and verifies; a tampered one does not", async () => {
  const a = await startAdapter();
  try {
    const issued = await post(
      a.url,
      "/credentials/issue",
      credentialRequest(a.issuerId),
    );
    assert.equal(issued.status, 201, JSON.stringify(issued.json));
    const vcDoc = issued.json.verifiableCredential;
    assert.equal(vcDoc.proof.cryptosuite, "eddsa-rdfc-2022");
    const ok = await post(a.url, "/credentials/verify", {
      verifiableCredential: vcDoc,
      options: {},
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.verified, true);
    const tampered = structuredClone(vcDoc);
    tampered.credentialSubject.contribution.approvedMinutes = 151;
    const bad = await post(a.url, "/credentials/verify", {
      verifiableCredential: tampered,
      options: {},
    });
    assert.equal(bad.status, 400);
    assert.notEqual(bad.json.verified, true);
    const log = await (await fetch(a.url + "/__log")).json();
    assert.ok(log.some((e) => e.endpoint === "issue" && e.accepted));
  } finally {
    await a.close();
  }
});

test("adapter: input outside the profile is refused with PROFILE_RESTRICTION, never relaxed", async () => {
  const a = await startAdapter();
  try {
    const generic = await post(a.url, "/credentials/issue", {
      credential: {
        "@context": ["https://www.w3.org/ns/credentials/v2"],
        type: ["VerifiableCredential"],
        issuer: a.issuerId,
        credentialSubject: { id: "did:example:123" },
      },
      options: {},
    });
    assert.equal(generic.status, 400);
    assert.equal(generic.json.errors[0].code, "PROFILE_RESTRICTION");
    const foreignIssuer = await post(
      a.url,
      "/credentials/issue",
      credentialRequest("https://evil.example/issuer"),
    );
    assert.equal(foreignIssuer.status, 400);
    // A profile-shaped request that violates a profile rule is still rejected by the shared validation.
    const invalid = credentialRequest(a.issuerId);
    invalid.credential.credentialSubject.contribution.approvedMinutes = 99999;
    const r = await post(a.url, "/credentials/issue", invalid);
    assert.equal(r.status, 400);
    const vp = await post(a.url, "/presentations/verify", {
      verifiablePresentation: {},
      options: {},
    });
    assert.equal(vp.status, 400);
    assert.equal(vp.json.errors[0].code, "PROFILE_RESTRICTION");
    const log = await (await fetch(a.url + "/__log")).json();
    assert.equal(log.filter((e) => e.accepted).length, 0);
  } finally {
    await a.close();
  }
});

test("adapter: refuses to start without the explicit flag, in production, or on a non-loopback address", async () => {
  const flag = process.env.TIWIZI_INTERFACE_ADAPTER;
  try {
    delete process.env.TIWIZI_INTERFACE_ADAPTER;
    await assert.rejects(() => startAdapter(), /ADAPTER_DISABLED/);
    process.env.TIWIZI_INTERFACE_ADAPTER = "1";
    process.env.NODE_ENV = "production";
    await assert.rejects(() => startAdapter(), /ADAPTER_REFUSED/);
    delete process.env.NODE_ENV;
    for (const host of ["0.0.0.0", "::", "192.0.2.1", "example.org"])
      await assert.rejects(
        () => startAdapter({ host }),
        /ADAPTER_REFUSED/,
        host,
      );
  } finally {
    process.env.TIWIZI_INTERFACE_ADAPTER = flag;
    delete process.env.NODE_ENV;
  }
});

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (["node_modules", ".git", "dist", ".cache"].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

// Multi-repository layout: the runtime packages and images live in other repositories. This test reads
// the digest- and tree-verified source snapshots of those repositories that scripts/prepare-sources.sh
// extracts into .sources/ (TIWIZI_SOURCES_DIR overrides the location, e.g. git clones at the coordinated
// release manifest's commits). The assertions are the same as in the single repository; the package and
// image lists are now explicit so that a missing snapshot fails instead of passing vacuously.
const sources = process.env.TIWIZI_SOURCES_DIR || join(root, ".sources");
const RUNTIME_PACKAGES = {
  "tiwizi-sdk-js": ["core", "issuer", "sdk", "verifier"],
  "tiwizi-cli": ["cli"],
  "tiwizi-server": ["api"],
};
const DOCKERFILES = ["tiwizi-server/Dockerfile", "tiwizi-verifier/Dockerfile"];

test("adapter: no production package, file list or image can contain it", () => {
  const packageDirs = [];
  for (const [repo, pkgs] of Object.entries(RUNTIME_PACKAGES)) {
    const dir = join(sources, repo, "packages");
    assert.ok(
      existsSync(dir),
      `${relative(root, dir)} is missing: run bash scripts/prepare-sources.sh`,
    );
    assert.deepEqual(readdirSync(dir).sort(), pkgs, repo);
    for (const pkg of pkgs) packageDirs.push(join(dir, pkg));
  }
  // 1. No production source file serves the VC-API endpoints or imports the adapter.
  for (const pkgDir of packageDirs) {
    for (const file of walk(join(pkgDir, "src"))) {
      const text = readFileSync(file, "utf8");
      assert.doesNotMatch(
        text,
        /interface-adapter|["'`]\/credentials\/(issue|verify)["'`]|["'`]\/presentations\/verify["'`]/,
        relative(sources, file),
      );
    }
  }
  // 2. Published file lists contain only dist/bin/assets, never conformance.
  for (const pkgDir of packageDirs) {
    const manifest = join(pkgDir, "package.json");
    if (!existsSync(manifest)) continue;
    const files = JSON.parse(readFileSync(manifest, "utf8")).files ?? [];
    for (const f of files) assert.doesNotMatch(f, /conformance|adapter/);
  }
  // 3. No Dockerfile copies the conformance tree.
  for (const dockerfile of DOCKERFILES) {
    const text = readFileSync(join(sources, dockerfile), "utf8");
    assert.doesNotMatch(text, /COPY[^\n]*conformance/i, dockerfile);
    assert.doesNotMatch(text, /TIWIZI_INTERFACE_ADAPTER/, dockerfile);
  }
});
