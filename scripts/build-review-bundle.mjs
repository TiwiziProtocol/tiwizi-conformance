// Builds the independent-reviewer bundle from TRACKED files at a given revision.
//   node scripts/build-review-bundle.mjs [--rev HEAD] [--out review-bundle] [--check]
// Output: <out>/review-bundle-<sha12>.tar (uncompressed, deterministic: sorted entries, fixed mtime/owner/mode),
// <out>/MANIFEST.json (revision, file list with SHA-256, archive digest) and <out>/REVIEW_INDEX.md.
// Refuses to build if a tracked file looks like private key material and is not an identified synthetic fixture.
// Uncompressed on purpose: zlib output differs between Node versions, so a gzip digest would not be reproducible.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const rev = arg("--rev", "HEAD");
const outDir = resolve(root, arg("--out", "review-bundle"));
const check = process.argv.includes("--check");

const git = (args, opts = {}) =>
  execFileSync("git", args, {
    cwd: root,
    maxBuffer: 512 * 1024 * 1024,
    ...opts,
  });
const sha = git(["rev-parse", rev]).toString().trim();

// Identified synthetic fixtures that intentionally contain key-like material.
export const SYNTHETIC_FIXTURES = new Map([
  [
    "conformance/vectors/portable/keys/test-seeds.json",
    "TEST-ONLY Ed25519 seeds for the portable vectors, derived from public labels and published on purpose",
  ],
  [
    "conformance/official/vectors/vc-di-eddsa-rec-20250515-appendix-b.json",
    "example keys from Appendix B of the W3C Data Integrity EdDSA Recommendation, public specification examples",
  ],
]);
// Members of vendored source snapshots (vendor/<repository>/*.tar) are scanned one by one. These members
// are identified synthetic fixtures inside those snapshots.
export const SYNTHETIC_SNAPSHOT_MEMBERS = new Map([
  [
    "packages/api/tests/verification.test.mjs",
    "negative test that feeds a dummy PEM block (content AAAA) to prove private keys in a CA bundle are rejected",
  ],
]);
/** Regular-file members of an uncompressed ustar archive: [{ name, data }]. */
function tarMembers(tar) {
  const members = [];
  let off = 0;
  let longName = null;
  let paxPath = null;
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512);
    if (h.every((x) => x === 0)) break;
    const str = (a, b) =>
      h.subarray(a, b).toString("utf8").replace(/\0.*$/s, "");
    let name = str(0, 100);
    const prefix = str(345, 500);
    if (prefix) name = `${prefix}/${name}`;
    const size = parseInt(str(124, 136).trim() || "0", 8);
    const type = String.fromCharCode(h[156] || 48);
    const body = tar.subarray(off + 512, off + 512 + size);
    if (type === "L") longName = body.toString("utf8").replace(/\0.*$/s, "");
    else if (type === "x") {
      const m = /\d+ path=([^\n]*)\n/.exec(body.toString("utf8"));
      paxPath = m ? m[1] : null;
    } else if (type !== "g") {
      const fullName = paxPath ?? longName ?? name;
      paxPath = longName = null;
      if (type === "0" || type === "\0")
        members.push({ name: fullName, data: body });
    }
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return members;
}
const KEY_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /"(?:secretKeyMultibase|privateKeyMultibase)"\s*:\s*"z[1-9A-HJ-NP-Za-km-z]{40,}"/,
];
const BINARY =
  /\.(png|jpg|jpeg|gif|ico|woff2?|ttf|eot|pdf|gz|tgz|zip|sqlite|db)$/i;

const names = git(["ls-tree", "-r", "-z", "--name-only", sha])
  .toString("utf8")
  .split("\0")
  .filter(Boolean)
  .sort();
// One `git cat-file --batch` process for every blob (a process per file takes minutes on a large tree).
const blobs = new Map();
{
  const out = git(["cat-file", "--batch"], {
    input: names.map((n) => `${sha}:${n}\n`).join(""),
  });
  let off = 0;
  for (const name of names) {
    const eol = out.indexOf(10, off);
    const [, type, size] = out.toString("latin1", off, eol).split(" ");
    if (type !== "blob") throw new Error(`not a blob: ${name}`);
    off = eol + 1;
    blobs.set(name, out.subarray(off, off + Number(size)));
    off += Number(size) + 1;
  }
}
const files = [];
const violations = [];
for (const name of names) {
  const data = blobs.get(name);
  if (/^vendor\/[^/]+\/[^/]+\.tar$/.test(name)) {
    // Snapshots can contain vendored snapshots of their own (tiwizi-verifier carries tiwizi-server):
    // nested archives are scanned the same way, and the allowlist applies to the innermost member.
    const scanTar = (tar, where) => {
      for (const m of tarMembers(tar)) {
        if (/^vendor\/[^/]+\/[^/]+\.tar$/.test(m.name))
          scanTar(m.data, `${where}!${m.name}`);
        else if (
          !BINARY.test(m.name) &&
          KEY_PATTERNS.some((p) => p.test(m.data.toString("utf8"))) &&
          !SYNTHETIC_SNAPSHOT_MEMBERS.has(m.name)
        )
          violations.push(`${where}!${m.name}`);
      }
    };
    scanTar(data, name);
  } else if (!BINARY.test(name)) {
    const text = data.toString("utf8");
    if (KEY_PATTERNS.some((p) => p.test(text)) && !SYNTHETIC_FIXTURES.has(name))
      violations.push(name);
  }
  if (/\.(pem|key|p12|pfx|jks)$/i.test(name) || /(^|\/)\.env/.test(name))
    if (!SYNTHETIC_FIXTURES.has(name)) violations.push(name);
  files.push({
    name,
    data,
    sha256: createHash("sha256").update(data).digest("hex"),
  });
}
if (violations.length) {
  console.error(
    `REFUSED: possible private key material in tracked files not identified as synthetic fixtures:\n  ${violations.join("\n  ")}`,
  );
  process.exit(1);
}

// ---- deterministic ustar writer -------------------------------------------------------------------
function header(name, size) {
  const h = Buffer.alloc(512);
  let nameField = name,
    prefix = "";
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf("/", 155);
    prefix = name.slice(0, cut);
    nameField = name.slice(cut + 1);
    if (Buffer.byteLength(nameField) > 100 || Buffer.byteLength(prefix) > 155)
      throw new Error(`path too long for ustar: ${name}`);
  }
  h.write(nameField, 0, 100, "utf8");
  h.write("0000644\0", 100);
  h.write("0000000\0", 108);
  h.write("0000000\0", 116);
  h.write(`${size.toString(8).padStart(11, "0")}\0`, 124);
  h.write("00000000000\0", 136);
  h.write("        ", 148);
  h.write("0", 156);
  h.write("ustar\0", 257);
  h.write("00", 263);
  h.write(prefix, 345, 155, "utf8");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return h;
}
// Multi-repository layout: every section lists files tracked in THIS repository (checked to exist).
// Documents in the other Tiwizi repositories are listed in EXTERNAL by repository and path; their
// revisions are pinned by the coordinated release manifest (release/coordinated-release.json).
const SECTIONS = [
  [
    "Protocol specification (vendored, byte-pinned copies)",
    [
      "spec/SPEC_PIN.json",
      "spec/v0.1/schemas/credential.schema.json",
      "spec/v0.1/contexts/contribution.jsonld",
    ],
  ],
  [
    "Trust and authorization model",
    ["reviewer/TRUST_AND_AUTHORIZATION_MODEL.md"],
  ],
  ["Credential lifecycle", ["reviewer/CREDENTIAL_LIFECYCLE.md"]],
  [
    "Portable interoperability vectors",
    [
      "conformance/vectors/portable/README.md",
      "conformance/vectors/portable/manifest.json",
      "reports/INTEROPERABILITY_EVALUATION.md",
    ],
  ],
  [
    "Build, test and reproduction",
    [
      "reviewer/REPRODUCE_EVIDENCE.md",
      "reviewer/REVIEWER_ONBOARDING.md",
      "scripts/review-bundle/reproduce.sh",
      "package.json",
      "package-lock.json",
    ],
  ],
  [
    "Conformance evidence",
    [
      "reports/OFFICIAL_CONFORMANCE_REPORT.md",
      "conformance/official/PROFILE_IMPACT_MATRIX.md",
      "conformance/official/W3C_INTERFACE_ADAPTER_DESIGN.md",
      "conformance/official/INTERFACE_ADAPTER_REPORT.md",
    ],
  ],
  [
    "Security review scope and templates",
    [
      "reviewer/SECURITY_REVIEW_SCOPE.md",
      "reviewer/FINDING_TEMPLATE.md",
      "reviewer/REMEDIATION_TEMPLATE.md",
    ],
  ],
];
const EXTERNAL = [
  [
    "Protocol specification",
    [
      "tiwizi-spec: v0.1/specification.md, v0.1/SPECIFICATION_REVIEW.md, NORMATIVE_REFERENCES.md",
      "tiwizi-spec: proposals/SPECIFICATION_REVISION_PROPOSAL.md (proposal, not adopted)",
      "governance: pending/FOUNDER_DECISION_REGISTER.md (all PENDING)",
    ],
  ],
  [
    "Architecture and security model",
    [
      "tiwizi-server: docs/API_ARCHITECTURE.md, docs/REFERENCE_SERVER.md, docs/API_SECURITY_MODEL.md, docs/DEPLOYMENT_SECURITY.md",
      "tiwizi-server: docs/OPERATOR_GUIDE.md, docs/BACKUP_AND_RECOVERY.md",
      "tiwizi-verifier: docs/WEB_VERIFIER_SECURITY.md",
      "governance: decisions/adr/0001-foundation-decisions.md, decisions/adr/0002-key-history-and-evidence.md",
    ],
  ],
  [
    "Known limitations and gates",
    [
      "governance: release/RELEASE_GATES_v0.1.md, publication/PUBLICATION_APPROVAL_MATRIX.md",
      "Private archive (available to authorised reviewers on request): research threat model, internal security assessment and refresh, capability matrix, readiness dossiers, monorepo dependency inventory",
    ],
  ],
];
const tracked = new Set(names);
const missing = SECTIONS.flatMap(([, list]) =>
  list.map((e) => e.split(" ")[0]),
).filter((p) => !tracked.has(p));
const index = `# Review bundle index

Source revision: \`${sha}\`. Synthetic data only. Not an independent audit, release or publication.
Every file below is inside \`repo/\` of the archive; \`MANIFEST.json\` lists every file's SHA-256. Synthetic
test fixtures that contain key-like values are identified in the manifest (\`syntheticFixtures\`).
Reproduction: see \`repo/reviewer/REPRODUCE_EVIDENCE.md\`.

${SECTIONS.map(([title, list]) => `## ${title}\n\n${list.map((e) => `- ${e}`).join("\n")}\n`).join("\n")}
# In other Tiwizi repositories

${EXTERNAL.map(([title, list]) => `## ${title}\n\n${list.map((e) => `- ${e}`).join("\n")}\n`).join("\n")}`;

const parts = [];
const add = (name, data) => {
  parts.push(
    header(name, data.length),
    data,
    Buffer.alloc((512 - (data.length % 512)) % 512),
  );
};
add("REVIEW_INDEX.md", Buffer.from(index));
for (const f of files) add(`repo/${f.name}`, f.data);
parts.push(Buffer.alloc(1024));
const archive = Buffer.concat(parts);
const archiveSha = createHash("sha256").update(archive).digest("hex");
const manifest = {
  revision: sha,
  archive: `review-bundle-${sha.slice(0, 12)}.tar`,
  archiveSha256: archiveSha,
  fileCount: files.length,
  syntheticFixtures: Object.fromEntries(SYNTHETIC_FIXTURES),
  syntheticSnapshotMembers: Object.fromEntries(SYNTHETIC_SNAPSHOT_MEMBERS),
  missingIndexedFiles: missing,
  files: files.map(({ name, sha256 }) => ({ name, sha256 })),
};
if (check) {
  console.log(
    JSON.stringify({
      revision: sha,
      files: files.length,
      archiveSha256: archiveSha,
      missingIndexedFiles: missing,
    }),
  );
  process.exit(missing.length ? 1 : 0);
}
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, manifest.archive), archive);
writeFileSync(
  join(outDir, "MANIFEST.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
writeFileSync(join(outDir, "REVIEW_INDEX.md"), index);
console.log(
  `bundle ${manifest.archive} ${files.length} files sha256 ${archiveSha}`,
);
if (missing.length) {
  console.error(`indexed files missing: ${missing.join(", ")}`);
  process.exit(1);
}
