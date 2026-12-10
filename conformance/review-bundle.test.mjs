// The independent-reviewer bundle must be deterministic and must never carry private key material, other than
// the identified synthetic fixtures. These tests run the real builder; the second one in a throwaway git
// repository that contains a private key, to prove the builder refuses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  copyFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const builder = join(root, "scripts/build-review-bundle.mjs");

test("review bundle: indexed files exist, build is byte-reproducible and carries no unidentified key material", () => {
  const a = mkdtempSync(join(tmpdir(), "bundle-a-"));
  const b = mkdtempSync(join(tmpdir(), "bundle-b-"));
  try {
    for (const out of [a, b]) {
      const r = spawnSync(
        process.execPath,
        [builder, "--rev", "HEAD", "--out", out],
        { cwd: root, encoding: "utf8" },
      );
      assert.equal(r.status, 0, r.stdout + r.stderr);
    }
    const ma = JSON.parse(readFileSync(join(a, "MANIFEST.json"), "utf8"));
    const mb = JSON.parse(readFileSync(join(b, "MANIFEST.json"), "utf8"));
    assert.deepEqual(ma, mb);
    assert.match(ma.archiveSha256, /^[0-9a-f]{64}$/);
    assert.equal(
      readFileSync(join(a, ma.archive)).equals(
        readFileSync(join(b, mb.archive)),
      ),
      true,
    );
    assert.ok(ma.files.length > 100);
    const check = spawnSync(process.execPath, [builder, "--check"], {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(check.status, 0, check.stdout + check.stderr);
  } finally {
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  }
});

test("review bundle: the builder refuses a tracked private key that is not an identified fixture", () => {
  const repo = mkdtempSync(join(tmpdir(), "bundle-refuse-"));
  try {
    mkdirSync(join(repo, "scripts"));
    copyFileSync(builder, join(repo, "scripts/build-review-bundle.mjs"));
    writeFileSync(
      join(repo, "leak.txt"),
      // Assembled at run time so this source file itself contains no key-shaped text.
      `-----BEGIN ${"PRIVATE"} KEY-----\nMC4CAQAwBQYDK2VwBCIEIA${"A".repeat(40)}\n-----END ${"PRIVATE"} KEY-----\n`,
    );
    const git = (...a) =>
      execFileSync("git", a, {
        cwd: repo,
        stdio: "ignore",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@example.org",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@example.org",
        },
      });
    git("init", "-q");
    git("add", ".");
    git("commit", "-q", "-m", "x");
    const r = spawnSync(
      process.execPath,
      [
        join(repo, "scripts/build-review-bundle.mjs"),
        "--out",
        join(repo, "out"),
      ],
      { cwd: repo, encoding: "utf8" },
    );
    assert.equal(r.status, 1);
    assert.match(r.stderr, /REFUSED/);
    assert.match(r.stderr, /leak\.txt/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
