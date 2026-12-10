// Cross-repository validation of the coordinated release manifest (release/coordinated-release.json).
//
//   node integration/run.mjs [--mode vendored|git] [--suites consistency,artifacts,unit,online,browser,docker]
//                            [--work <dir>] [--report <file>]
//
// Sources
//   vendored (default)  every repository is extracted from the snapshot vendored in this repository; the
//                       archive digest AND the git tree of the pinned commit are verified first.
//   git                 every repository is cloned from GitHub and checked out at the manifest commit; the
//                       commit's tree must equal the manifest tree. Private repositories need a token with
//                       read access to all of them in TIWIZI_CROSS_REPO_TOKEN (GITHUB_TOKEN of one repository
//                       cannot read the others).
//
// Suites (consistency always runs; the default adds artifacts and unit)
//   consistency  every vendored artifact, snapshot and specification pin in every repository names the
//                manifest commit; pinned specification files equal tiwizi-spec at that commit; the
//                frozen-artifact digests hold; the SDK tarballs are byte-identical in every consumer.
//   artifacts    rebuilds the SDK tarballs from tiwizi-sdk-js at the manifest commit and compares their
//                content digests with the tarballs every consumer vendors.
//   unit         each repository's own test commands, unchanged, in its own checkout (no mocks added).
//   online       the real-HTTPS suites in Linux network namespaces (needs Linux, sudo, iproute2, openssl).
//   browser      the web verifier's real-browser acceptance suite (needs the online prerequisites + Playwright).
//   docker       the Compose quickstarts (24 and, with the web verifier, 31 checks) and the Docker example.
//
// Every command's output is kept in <work>/logs; the report records commands, exit codes and test counts
// against the counts recorded for the accepted single-repository revision.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : d;
};
const mode = arg("--mode", "vendored");
const suites = new Set([
  "consistency",
  ...arg("--suites", "artifacts,unit").split(",").filter(Boolean),
]);
const work = resolve(arg("--work", join(root, "integration/results/work")));
const reportPath = resolve(
  arg("--report", join(root, "integration/results/latest.json")),
);
const manifest = JSON.parse(
  readFileSync(join(root, "release/coordinated-release.json"), "utf8"),
);
const repo = Object.fromEntries(manifest.repositories.map((r) => [r.name, r]));
const dir = (name) =>
  name === "tiwizi-conformance" ? root : join(work, "src", name);
const logs = join(work, "logs");
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const results = [];
let failed = 0;

function record(entry) {
  results.push(entry);
  if (entry.status !== "pass") failed++;
  const counts = entry.counts
    ? ` ${entry.counts.passed} passed${entry.counts.failed ? `, ${entry.counts.failed} failed` : ""}${entry.counts.skipped ? `, ${entry.counts.skipped} skipped` : ""}${entry.expected !== undefined ? ` (expected ${entry.expected})` : ""}`
    : "";
  console.log(`[${entry.status}] ${entry.suite} ${entry.name}${counts}`);
  if (entry.status !== "pass" && entry.detail)
    console.log(`        ${entry.detail}`);
}

/** Counts from node:test, vitest, Playwright and the quickstarts' `ok:` lines (summed over all runs). */
function countTests(raw) {
  const out = raw.replace(/\x1b\[[0-9;]*m/g, ""); // vitest and Playwright colour their summaries
  const sum = (re) => [...out.matchAll(re)].reduce((n, m) => n + +m[1], 0);
  const node = {
    passed: sum(/^[ℹ#] pass (\d+)$/gm),
    failed: sum(/^[ℹ#] fail (\d+)$/gm),
    skipped: sum(/^[ℹ#] skipped (\d+)$/gm),
  };
  const vitest = /Tests\s+(\d+) passed/.exec(out);
  const vitestFailed = /Tests\s+(\d+) failed/.exec(out);
  const pw = /^\s+(\d+) passed \(/m.exec(out);
  const pwFailed = /^\s+(\d+) failed$/m.exec(out);
  const pwSkipped = /^\s+(\d+) skipped$/m.exec(out);
  return {
    passed: node.passed + (vitest ? +vitest[1] : 0) + (pw ? +pw[1] : 0),
    failed:
      node.failed +
      (vitestFailed ? +vitestFailed[1] : 0) +
      (pwFailed ? +pwFailed[1] : 0),
    skipped: node.skipped + (pwSkipped ? +pwSkipped[1] : 0),
    okChecks: (out.match(/^ok: /gm) ?? []).length,
  };
}

let logIndex = 0;
/** Runs a shell command in a repository checkout; records it when `name` is given. */
function sh(name, cwd, command, { suite, expected, okChecks, env } = {}) {
  const log = join(
    logs,
    `${String(++logIndex).padStart(2, "0")}-${(name ?? command).replace(/[^a-z0-9]+/gi, "-").slice(0, 60)}.log`,
  );
  const started = Date.now();
  const r = spawnSync("bash", ["-o", "pipefail", "-c", command], {
    cwd,
    env: { ...process.env, CI: "1", ...env },
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  writeFileSync(
    log,
    `$ ${command}\n(cwd ${cwd})\n\n${out}\nexit ${r.status}\n`,
  );
  if (!name) {
    if (r.status !== 0)
      throw new Error(
        `${command} failed in ${cwd} (exit ${r.status}); see ${log}`,
      );
    return out;
  }
  const counts = countTests(out);
  let status = r.status === 0 ? "pass" : "fail";
  let detail = r.status === 0 ? undefined : `exit ${r.status}; see ${log}`;
  if (
    status === "pass" &&
    expected !== undefined &&
    counts.passed !== expected
  ) {
    status = "fail";
    detail = `${counts.passed} tests passed, ${expected} expected; see ${log}`;
  }
  if (
    status === "pass" &&
    okChecks !== undefined &&
    counts.okChecks !== okChecks
  ) {
    status = "fail";
    detail = `${counts.okChecks} ok: checks, ${okChecks} expected; see ${log}`;
  }
  record({
    suite,
    name,
    repository: cwd === root ? "tiwizi-conformance" : cwd.split("/").pop(),
    command,
    exit: r.status,
    seconds: Math.round((Date.now() - started) / 1000),
    counts: expected !== undefined || counts.passed ? counts : undefined,
    expected: expected ?? okChecks,
    status,
    detail,
    log: log.slice(work.length + 1),
  });
  return r.status === 0;
}

function check(suite, name, fn) {
  try {
    const detail = fn();
    record({ suite, name, status: "pass", detail });
  } catch (e) {
    record({ suite, name, status: "fail", detail: e.message });
  }
}

// ---- sources --------------------------------------------------------------------------------------
rmSync(join(work, "src"), { recursive: true, force: true });
rmSync(logs, { recursive: true, force: true });
mkdirSync(join(work, "src"), { recursive: true });
mkdirSync(logs, { recursive: true });
for (const r of manifest.repositories) {
  const dest = dir(r.name);
  if (mode === "git") {
    const token = process.env.TIWIZI_CROSS_REPO_TOKEN;
    const url = `https://github.com/${r.repository}.git`;
    // The token travels in git's environment configuration, never on the logged command line.
    const env = token
      ? {
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
          GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
        }
      : {};
    sh(undefined, work, `git clone --quiet --no-checkout ${url} "${dest}"`, {
      env,
    });
    sh(undefined, dest, `git checkout --quiet ${r.commit}`);
    const tree = sh(undefined, dest, "git rev-parse HEAD^{tree}").trim();
    check("sources", `${r.name} clone at ${r.commit.slice(0, 12)}`, () => {
      if (tree !== r.tree)
        throw new Error(`tree ${tree} != manifest ${r.tree}`);
      return `tree ${tree}`;
    });
  } else {
    check("sources", `${r.name} snapshot ${r.commit.slice(0, 12)}`, () =>
      sh(
        undefined,
        root,
        `node scripts/extract-snapshot.mjs ${r.name}-source "${dest}"`,
      )
        .trim()
        .split("\n")
        .pop(),
    );
  }
}

// ---- consistency ----------------------------------------------------------------------------------
const CONSUMERS = [
  "tiwizi-sdk-js",
  "tiwizi-cli",
  "tiwizi-server",
  "tiwizi-verifier",
  "tiwizi-conformance",
];
for (const name of CONSUMERS) {
  const vendor = join(dir(name), "vendor");
  if (!existsSync(vendor)) continue;
  for (const set of readdirSync(vendor).sort()) {
    const p = join(vendor, set, "PROVENANCE.json");
    if (!existsSync(p)) continue;
    check(
      "consistency",
      `${name} vendor/${set} names the manifest commit`,
      () => {
        const prov = JSON.parse(readFileSync(p, "utf8"));
        const upstream = manifest.repositories.find(
          (r) => r.repository === prov.source.repository,
        );
        if (!upstream)
          throw new Error(`${prov.source.repository} is not in the manifest`);
        if (prov.source.commit !== upstream.commit)
          throw new Error(
            `${prov.source.commit} != manifest ${upstream.name}@${upstream.commit}`,
          );
        if (prov.source.tree && prov.source.tree !== upstream.tree)
          throw new Error(
            `tree ${prov.source.tree} != manifest ${upstream.tree}`,
          );
        for (const a of prov.artifacts)
          if (sha256(readFileSync(join(vendor, set, a.file))) !== a.sha256)
            throw new Error(`${a.file}: digest mismatch`);
        return `${prov.source.repository}@${prov.source.commit.slice(0, 12)}`;
      },
    );
  }
}
check(
  "consistency",
  "SDK tarballs are byte-identical in every consumer",
  () => {
    const sdk = repo["tiwizi-sdk-js"].artifacts;
    for (const name of ["tiwizi-cli", "tiwizi-server", "tiwizi-conformance"])
      for (const a of sdk) {
        const file = join(dir(name), a.file);
        if (sha256(readFileSync(file)) !== a.sha256)
          throw new Error(`${name}/${a.file} differs from the manifest`);
      }
    return `${sdk.length} tarballs x 3 consumers`;
  },
);
const spec = dir("tiwizi-spec");
check(
  "consistency",
  "tiwizi-spec frozen artifacts match FROZEN_ARTIFACTS.sha256",
  () => {
    const lines = readFileSync(join(spec, "FROZEN_ARTIFACTS.sha256"), "utf8")
      .trim()
      .split("\n");
    for (const line of lines) {
      const [digest, file] = line.trim().split(/\s+\*?/);
      if (sha256(readFileSync(join(spec, file))) !== digest)
        throw new Error(`${file} changed`);
    }
    return `${lines.length} frozen files`;
  },
);
const SPEC_PINS = [
  ["tiwizi-sdk-js", "spec/SPEC_PIN.json", "spec"],
  ["tiwizi-conformance", "spec/SPEC_PIN.json", "spec"],
  ["tiwizi-cli", "spec-assets.json", "."],
  ["tiwizi-server", "spec-assets.json", "."],
];
for (const [name, pinFile, base] of SPEC_PINS)
  check(
    "consistency",
    `${name} ${pinFile} pins the manifest specification`,
    () => {
      const pin = JSON.parse(readFileSync(join(dir(name), pinFile), "utf8"));
      if (pin.commit !== repo["tiwizi-spec"].commit)
        throw new Error(
          `pins ${pin.commit}, manifest ${repo["tiwizi-spec"].commit}`,
        );
      let copies = 0;
      for (const [file, value] of Object.entries(pin.files)) {
        const digest = typeof value === "string" ? value : value.sha256;
        if (sha256(readFileSync(join(spec, file))) !== digest)
          throw new Error(`${file}: pinned digest differs from tiwizi-spec`);
        const targets =
          typeof value === "string" ? [join(base, file)] : value.copies;
        for (const t of targets) {
          if (sha256(readFileSync(join(dir(name), t))) !== digest)
            throw new Error(`${t}: bundled copy differs from tiwizi-spec`);
          copies++;
        }
      }
      return `${copies} bundled copies equal tiwizi-spec@${pin.commit.slice(0, 12)}`;
    },
  );

// ---- artifacts ------------------------------------------------------------------------------------
if (suites.has("artifacts")) {
  const sdk = dir("tiwizi-sdk-js");
  const fresh = join(work, "sdk-rebuilt");
  rmSync(fresh, { recursive: true, force: true });
  mkdirSync(fresh, { recursive: true });
  const ok = sh(
    "rebuild SDK tarballs at the manifest commit",
    sdk,
    `npm ci --ignore-scripts --no-audit --no-fund && npm run build && for p in core issuer verifier sdk; do npm pack --workspace=@volunteer-protocol/$p --pack-destination="${fresh}" --silent; done`,
    { suite: "artifacts" },
  );
  if (ok)
    for (const name of ["tiwizi-cli", "tiwizi-server", "tiwizi-conformance"])
      sh(
        `${name} vendored SDK content reproduced from source`,
        sdk,
        `node scripts/build-artifacts.mjs --verify "${join(dir(name), "vendor/tiwizi-sdk-js")}" --fresh "${fresh}"`,
        { suite: "artifacts" },
      );
}

// ---- unit (each repository's own commands) --------------------------------------------------------
// Expected counts: the accepted single-repository revision's 507 executions, redistributed (see
// EVIDENCE.md). Docs (39) has no code dependency on these repositories and is validated in its own CI.
const install =
  "node scripts/verify-vendor.mjs && npm ci --ignore-scripts --no-audit --no-fund";
// Each repository is installed once per run, by whichever selected suite needs it first, so that
// online and browser can run without unit.
const installed = new Set(suites.has("artifacts") ? ["tiwizi-sdk-js"] : []);
function ensureInstalled(repo, suite) {
  if (installed.has(repo)) return;
  installed.add(repo);
  const label = {
    "tiwizi-cli": "CLI",
    "tiwizi-server": "server",
    "tiwizi-verifier": "web verifier",
  }[repo];
  const command =
    repo === "tiwizi-sdk-js" || repo === "tiwizi-verifier"
      ? "npm ci --ignore-scripts --no-audit --no-fund"
      : install;
  sh(
    label ? `${label} install` : undefined,
    dir(repo),
    command,
    label ? { suite } : {},
  );
}
if (suites.has("unit")) {
  const sdk = dir("tiwizi-sdk-js");
  ensureInstalled("tiwizi-sdk-js", "unit");
  sh("SDK unit tests", sdk, "npm test", { suite: "unit", expected: 76 });
  sh("SDK packed-tarball consumer", sdk, "npm run test:consumer", {
    suite: "unit",
    expected: 17,
  });
  const cli = dir("tiwizi-cli");
  ensureInstalled("tiwizi-cli", "unit");
  sh("CLI reporting tests", cli, "npm test", { suite: "unit", expected: 2 });
  const server = dir("tiwizi-server");
  ensureInstalled("tiwizi-server", "unit");
  sh("HTTP API tests", server, "npm run test:api", {
    suite: "unit",
    expected: 92,
  });
  sh("HTTP API packed consumer", server, "npm run test:consumer", {
    suite: "unit",
    expected: 1,
  });
  const web = dir("tiwizi-verifier");
  ensureInstalled("tiwizi-verifier", "unit");
  sh("web verifier unit tests", web, "npm run test:unit", {
    suite: "unit",
    expected: 70,
  });
  const canary = {
    TIWIZI_VERIFIER_API_TOKEN: "canary-token-must-not-reach-the-browser-0123",
    TIWIZI_WEB_ACCESS_SHA256: "cafe".repeat(16),
  };
  sh(
    "web verifier production build and bundle secret scan",
    web,
    "npm run build && npm run check:bundles",
    { suite: "unit", env: canary },
  );
  sh("web verifier hardening regression", web, "npm run test:hardening", {
    suite: "unit",
    expected: 5,
  });
  const sources = { TIWIZI_SOURCES_DIR: join(work, "src") };
  sh(
    "conformance tests against the manifest sources",
    root,
    "node --test conformance/*.test.mjs",
    { suite: "unit", expected: 25, env: sources },
  );
  sh(
    "developer-preview examples against the manifest sources",
    root,
    `TIWIZI_SOURCES_DIR="${join(work, "src")}" bash scripts/prepare-sources.sh --build && TIWIZI_CLI_ROOT="${cli}" TIWIZI_SERVER_ROOT="${server}" node --test examples/developer-preview/tests/examples.test.mjs`,
    {
      suite: "unit",
      expected: suites.has("docker") ? undefined : 4,
      env: sources,
    },
  );
}

// ---- online / browser (Linux network namespaces) --------------------------------------------------
if (suites.has("online")) {
  ensureInstalled("tiwizi-cli", "online");
  ensureInstalled("tiwizi-server", "online");
  sh(
    "CLI real-HTTPS acceptance (repository + installed)",
    dir("tiwizi-cli"),
    "npm run build && bash scripts/run-online-acceptance.sh",
    { suite: "online", expected: 34 + 34 },
  );
  sh(
    "HTTP API real-HTTPS acceptance",
    dir("tiwizi-server"),
    "npm run build && bash scripts/run-online-acceptance.sh",
    { suite: "online", expected: 18 + 16 + 12 },
  );
}
if (suites.has("browser")) {
  const web = dir("tiwizi-verifier");
  ensureInstalled("tiwizi-verifier", "browser");
  sh(
    "web verifier browser acceptance",
    web,
    `npm run build && bash scripts/prepare-server.sh && npx playwright install --with-deps chromium && bash scripts/setup-test-network.sh create && trap 'bash scripts/setup-test-network.sh destroy || true' EXIT && sudo ip netns exec "$TIWIZI_TEST_NAMESPACE" env PATH="$PATH" HOME="$HOME" PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright" E2E_SCREENSHOT_DIR="${join(work, "screenshots")}" bash e2e/run-acceptance.sh`,
    {
      suite: "browser",
      expected: 61,
      // Built here (as in tiwizi-verifier CI) so the suite does not depend on unit having run.
      env: {
        TIWIZI_TEST_NAMESPACE: "tiwizi-web-e2e",
        TIWIZI_VERIFIER_API_TOKEN:
          "canary-token-must-not-reach-the-browser-0123",
        TIWIZI_WEB_ACCESS_SHA256: "cafe".repeat(16),
      },
    },
  );
}

// ---- docker ---------------------------------------------------------------------------------------
if (suites.has("docker")) {
  const server = dir("tiwizi-server");
  const web = dir("tiwizi-verifier");
  sh(
    "reference image build and hygiene",
    server,
    "docker build -t tiwizi-reference:0.1.0-synthetic . && bash deploy/scripts/image-check.sh tiwizi-reference:0.1.0-synthetic",
    { suite: "docker" },
  );
  sh("reference quickstart", server, "bash deploy/quickstart.sh", {
    suite: "docker",
    okChecks: 24,
  });
  sh(
    "web verifier image build and hygiene",
    web,
    "docker build -t tiwizi-web-verifier:0.1.0-synthetic . && bash scripts/image-check.sh tiwizi-web-verifier:0.1.0-synthetic",
    { suite: "docker" },
  );
  sh(
    "web quickstart (server + web verifier)",
    server,
    "WEB=1 bash deploy/quickstart.sh",
    {
      suite: "docker",
      okChecks: 31,
      env: { TIWIZI_WEB_VERIFIER_CONTEXT: web },
    },
  );
  const down =
    "docker compose -f deploy/compose.yaml -p tiwizi-quickstart --profile setup --profile tools --profile dr --profile web down -v --remove-orphans";
  sh(
    "developer-preview examples including Docker",
    root,
    `(cd "${server}" && KEEP=1 bash deploy/quickstart.sh) && TIWIZI_EXAMPLES_DOCKER=1 TIWIZI_CLI_ROOT="${dir("tiwizi-cli")}" TIWIZI_SERVER_ROOT="${server}" node --test examples/developer-preview/tests/examples.test.mjs; s=$?; (cd "${server}" && ${down}); exit $s`,
    {
      suite: "docker",
      expected: 5,
      env: { TIWIZI_SOURCES_DIR: join(work, "src") },
    },
  );
}

// ---- report ---------------------------------------------------------------------------------------
const total = results.reduce((n, r) => n + (r.counts?.passed ?? 0), 0);
const report = {
  manifest: manifest.repositories.map((r) => ({
    name: r.name,
    commit: r.commit,
    tree: r.tree,
  })),
  conformanceCommit: (() => {
    const r = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    });
    return r.status === 0 ? r.stdout.trim() : null;
  })(),
  mode,
  suites: [...suites],
  node: process.version,
  platform: `${process.platform}-${process.arch}`,
  testsPassed: total,
  failed,
  results,
};
mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  `\n${failed ? "INTEGRATION FAILED" : "INTEGRATION PASSED"}: ${results.length} checks, ${failed} failed, ${total} test executions passed (${mode}; ${[...suites].join(", ")}). Report: ${reportPath}`,
);
process.exit(failed ? 1 : 0);
