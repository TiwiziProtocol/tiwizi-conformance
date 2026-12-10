// Coordinated release manifest: the exact commit of every Tiwizi code repository that this conformance
// revision validates together, and the artifacts that pass between them.
//   node integration/manifest.mjs           check release/coordinated-release.json is current
//   node integration/manifest.mjs --write   regenerate it from vendor/*/PROVENANCE.json
// The manifest is derived, never hand-edited: every commit comes from a verified vendored snapshot or
// artifact set in this repository. It lives here, in the most downstream repository, so that no
// repository has to name a commit of a repository that depends on it (no dependency cycle).
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "release/coordinated-release.json");

// Dependency order (each repository only consumes repositories listed before it).
export const REPOSITORIES = [
  {
    name: "tiwizi-spec",
    consumes: [],
    provides: "frozen v0.1 specification, JSON-LD context, JSON Schema",
  },
  {
    name: "tiwizi-sdk-js",
    consumes: ["tiwizi-spec"],
    provides:
      "@volunteer-protocol/{core,issuer,verifier,sdk} package tarballs (vendor/tiwizi-sdk-js)",
  },
  {
    name: "tiwizi-cli",
    consumes: ["tiwizi-spec", "tiwizi-sdk-js"],
    provides: "@volunteer-protocol/cli (the tiwizi command)",
  },
  {
    name: "tiwizi-server",
    consumes: ["tiwizi-spec", "tiwizi-sdk-js"],
    provides:
      "@volunteer-protocol/api, reference server image, Compose deployment",
  },
  {
    name: "tiwizi-verifier",
    consumes: ["tiwizi-server"],
    provides:
      "web verifier (uses the server's HTTP API; server source snapshot for tests only)",
  },
];

export function build() {
  const vendor = join(root, "vendor");
  const sets = {};
  for (const dir of readdirSync(vendor).sort()) {
    const p = join(vendor, dir, "PROVENANCE.json");
    if (existsSync(p)) sets[dir] = JSON.parse(readFileSync(p, "utf8"));
  }
  const repositories = REPOSITORIES.map((r) => {
    const snapshot = sets[`${r.name}-source`];
    if (!snapshot) throw new Error(`vendor/${r.name}-source is missing`);
    const entry = {
      name: r.name,
      repository: snapshot.source.repository,
      commit: snapshot.source.commit,
      tree: snapshot.source.tree,
      consumes: r.consumes,
      provides: r.provides,
      snapshot: {
        file: `vendor/${r.name}-source/${snapshot.artifacts[0].file}`,
        sha256: snapshot.artifacts[0].sha256,
      },
    };
    const artifacts = sets[r.name];
    if (artifacts) {
      if (artifacts.source.commit !== entry.commit)
        throw new Error(
          `${r.name}: artifacts built from ${artifacts.source.commit}, snapshot is ${entry.commit}`,
        );
      entry.artifacts = artifacts.artifacts.map((a) => ({
        file: `vendor/${r.name}/${a.file}`,
        sha256: a.sha256,
        integrity: a.integrity,
        contentDigest: a.contentDigest,
      }));
    }
    return entry;
  });
  const spec = JSON.parse(
    readFileSync(join(root, "spec/SPEC_PIN.json"), "utf8"),
  );
  if (spec.commit !== repositories[0].commit)
    throw new Error(
      `spec/SPEC_PIN.json pins ${spec.commit}, the tiwizi-spec snapshot is ${repositories[0].commit}`,
    );
  return {
    schema: "tiwizi-coordinated-release/v1",
    status:
      "v0.1.0-alpha.1 Public Developer Preview candidate (experimental). Not a release until approved: no package is published to npm.",
    validatedBy:
      "TiwiziProtocol/tiwizi-conformance at the commit that contains this file (npm run test:integration)",
    independent: [
      "TiwiziProtocol/docs",
      "TiwiziProtocol/governance",
      "TiwiziProtocol/website",
      "TiwiziProtocol/.github",
    ],
    repositories,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const text = `${JSON.stringify(build(), null, 2)}\n`;
  if (process.argv.includes("--write")) {
    writeFileSync(manifestPath, text);
    console.log(`wrote ${manifestPath}`);
  } else {
    const current = existsSync(manifestPath)
      ? readFileSync(manifestPath, "utf8")
      : "";
    if (current !== text) {
      console.error(
        "release/coordinated-release.json is out of date: node integration/manifest.mjs --write",
      );
      process.exit(1);
    }
    console.log("coordinated release manifest is current");
  }
}
