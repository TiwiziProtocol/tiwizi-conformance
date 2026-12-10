// Executable-example tests: every example is RUN against the real accepted implementation
// (built packages, real SQLite, the real CLI binary, a real reference-server process).
// The Docker example needs a running deployment and is exercised by the `developer-examples`
// CI job (TIWIZI_EXAMPLES_DOCKER=1); it is skipped, never faked, elsewhere.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const examples = join(root, "examples/developer-preview");
const run = (command, args, options = {}) =>
  spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    timeout: 240_000,
    ...options,
  });

test("SDK example: issue, verify, correct and revoke with separate outcomes", () => {
  const result = run(process.execPath, [
    join(examples, "sdk/issue-verify-correct-revoke.mjs"),
  ]);
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.match(out.issued, /^urn:uuid:/);
  assert.deepEqual(out.verifyActive, {
    proof: "valid",
    issuerAuthorization: "valid",
    status: "active",
    presenterIdentity: "not_checked",
    claimAccuracy: "not_checked",
  });
  assert.equal(out.correction.state, "published");
  assert.equal(out.verifyOriginalAfterCorrection.status, "revoked");
  assert.equal(out.verifyReplacement.status, "active");
  assert.equal(out.revocation.state, "published");
  assert.equal(out.verifyReplacementAfterRevocation.status, "revoked");
  for (const key of Object.keys(out).filter((k) => k.startsWith("verify")))
    assert.equal("verified" in out[key], false, "no universal verified flag");
});

test("CLI walkthrough: init, issue, export, verify, revoke revoke and the completed correction", () => {
  const result = run("bash", [join(examples, "cli/walkthrough.sh")]);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const text = result.stdout;
  assert.match(
    text,
    /Proof: valid\s+IssuerAuthorization: valid\s+Status: active/,
  );
  assert.match(text, /exit code: 0/);
  assert.match(text, /Status: revoked[\s\S]*exit code: 3/);
  assert.match(text, /"state": "active"/);
  assert.match(text, /"oldState": "revoked"/);
  assert.match(text, /"publicationState": "published"/);
  assert.doesNotMatch(text, /PUBLICATION_QUEUE_BLOCKED/);
  assert.doesNotMatch(text, /BEGIN PRIVATE KEY/);
});

test("HTTP API example: issue, retrieve, correct, revoke against a real reference process", () => {
  const result = run(process.execPath, [
    join(examples, "http-api/issuer-http.mjs"),
  ]);
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.deepEqual(out.issue, {
    httpStatus: 201,
    state: "active",
    statusIndex: 0,
  });
  assert.equal(out.retrieve.httpStatus, 200);
  assert.equal(out.retrieve.cryptosuite, "eddsa-rdfc-2022");
  assert.deepEqual(out.correct, {
    httpStatus: 201,
    state: "active",
    originalState: "revoked",
    replacesCredentialId: true,
  });
  assert.deepEqual(out.revoke, { httpStatus: 200, state: "revoked" });
  assert.deepEqual(out.statusBits, { 0: "revoked", 1: "revoked" });
  assert.equal(out.unauthenticated, 401);
});

test(
  "Docker example: independent online verification, including a tampered copy",
  { skip: process.env.TIWIZI_EXAMPLES_DOCKER !== "1" },
  () => {
    const result = run("bash", [
      join(examples, "docker/online-verification.sh"),
    ]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /EXAMPLE_COMPLETED/);
    assert.match(result.stdout, /PROOF_INVALID/);
  },
);

// Documentation guard: nothing is published to npm, so no document may tell a reader to install
// a package from the registry. The walk covers this repository and, when prepared, the verified
// snapshots of tiwizi-sdk-js, tiwizi-cli, tiwizi-server and tiwizi-verifier under .sources/. The docs
// and website repositories run the same guard in their own CI.
test("documentation never instructs installing unpublished packages from npm", () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (
        [
          "node_modules",
          ".git",
          ".next",
          "out",
          "target",
          "dist",
          ".venv",
          ".cache",
        ].includes(name)
      )
        continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (
        /\.(md|mdx|sh|mjs|ts|tsx|json)$/.test(name) &&
        !name.startsWith("package")
      )
        files.push(path);
    }
  };
  walk(root);
  const forbidden =
    /\b(?:npm\s+(?:install|i|add)|npx|pnpm\s+(?:add|install)|yarn\s+add)\s+(?:-\S+\s+)*(?:@volunteer-protocol|@tiwizi|@tiwiziprotocol|tiwizi(?:-cli)?\b)/;
  const hits = [];
  for (const file of files) {
    const rel = relative(root, file);
    if (rel === relative(root, fileURLToPath(import.meta.url))) continue;
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        // A line that tells the reader NOT to do this is the opposite of an instruction.
        if (
          forbidden.test(line) &&
          !/\b(?:do not|don't|never|not published|unpublished)\b/i.test(line)
        )
          hits.push(`${rel}:${index + 1}: ${line.trim()}`);
      });
  }
  // Historical reports may quote rejected commands; they are exempt only when explicitly listed.
  assert.deepEqual(
    hits,
    [],
    `registry-install instructions found:\n${hits.join("\n")}`,
  );
});
