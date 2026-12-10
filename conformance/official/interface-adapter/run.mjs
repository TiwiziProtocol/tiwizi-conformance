// Runs the pinned W3C interface suites against the test-only adapter and records the actual results.
//   TIWIZI_INTERFACE_ADAPTER=1 node conformance/official/interface-adapter/run.mjs [--out <file>]
// Upstream tests are copied unmodified from the pinned, digest-verified tarballs into a throwaway directory.
// Only package metadata of that COPY is changed (the unpinned github:#main registry dependency is removed
// and replaced by the pinned registry revision). Nothing is written into the repository except the result file.
import { spawnSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureSuite, pins } from "../fetch.mjs";
import { startAdapter } from "./adapter.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const REGISTRY = "vc-test-suite-implementations";

const SUITES = [
  {
    id: "w3c-vcdm-2.0",
    pinKey: "vcdm20-test-suite",
    tags: ["vc2.0"],
    runnable: true,
  },
  {
    id: "w3c-di-eddsa",
    pinKey: "vc-di-eddsa-test-suite",
    tags: ["eddsa-rdfc-2022", "localhost"],
    runnable: true,
  },
  {
    id: "w3c-bitstring-status-list",
    pinKey: "vc-bitstring-status-list-test-suite",
    runnable: false,
    reason:
      "Not executed: the pinned tree contains no licence file, so the suite is treated as unlicensed. It is not downloaded, copied or run by this adapter; no code or data from it is redistributed.",
  },
];

// The adapter runs in THIS process, so the suite must run in a child that does not block the event loop.
const shAsync = (cmd, args, opts = {}) =>
  new Promise((resolveP) => {
    const child = spawn(cmd, args, {
      ...opts,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (d) => (stdout = (stdout + d).slice(-20000)));
    child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-20000)));
    const timer = setTimeout(
      () => child.kill("SIGKILL"),
      opts.timeoutMs ?? 20 * 60 * 1000,
    );
    child.on("close", (status) => {
      clearTimeout(timer);
      resolveP({ status, stdout, stderr });
    });
  });

const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    ...opts,
  });
  if (r.status !== 0 && !opts.allowFail)
    throw new Error(
      `${cmd} ${args.join(" ")} failed (${r.status}): ${(r.stderr || r.stdout || "").slice(-1500)}`,
    );
  return r;
};

function prepare(suiteDir, registryDir, localConfig) {
  const work = mkdtempSync(join(tmpdir(), "tiwizi-iface-suite-"));
  cpSync(suiteDir, work, { recursive: true });
  const pkgPath = join(work, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  delete pkg.dependencies?.[REGISTRY];
  delete pkg.devDependencies?.[REGISTRY];
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));
  const lockPath = join(work, "package-lock.json");
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  delete lock.packages[""].dependencies?.[REGISTRY];
  delete lock.packages[""].devDependencies?.[REGISTRY];
  delete lock.packages[`node_modules/${REGISTRY}`];
  writeFileSync(lockPath, JSON.stringify(lock, null, 2));
  sh("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], {
    cwd: work,
  });
  const target = join(work, "node_modules", REGISTRY);
  rmSync(target, { recursive: true, force: true });
  cpSync(registryDir, target, { recursive: true });
  // The registry's own runtime dependencies (installed from its lock file, not from main).
  sh(
    "npm",
    ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"],
    { cwd: target },
  );
  writeFileSync(join(work, "localConfig.cjs"), localConfig);
  return work;
}

const localConfig = (baseUrl, issuerId, tags) => `module.exports = {
  settings: { enableInteropTests: false, testAllImplementations: false },
  implementations: [{
    name: 'Tiwizi test adapter',
    implementation: 'Tiwizi Protocol SDK behind the test-only interface adapter',
    issuers: [{ id: ${JSON.stringify(issuerId)}, endpoint: ${JSON.stringify(baseUrl)} + '/credentials/issue', supports: { vc: ['2.0'] }, tags: ${JSON.stringify(tags)} }],
    verifiers: [{ id: ${JSON.stringify(issuerId)}, endpoint: ${JSON.stringify(baseUrl)} + '/credentials/verify', tags: ${JSON.stringify(tags)} }],
    vpVerifiers: [{ id: ${JSON.stringify(issuerId)}, endpoint: ${JSON.stringify(baseUrl)} + '/presentations/verify', tags: ${JSON.stringify(tags)} }]
  }]
};
`;

export function classify(test, log, setup) {
  if (test.state === "pending")
    return ["UNSUPPORTED_SKIPPED", "skipped by the suite itself"];
  const own = log.filter((e) => e.title === test.fullTitle);
  const accepted = own.some((e) => e.accepted && e.profileInput);
  if (test.state === "passed") {
    if (accepted)
      return [
        "PASS_DIAGNOSTIC",
        "profile-valid input accepted by the real SDK path",
      ];
    if (own.length)
      return [
        "PASS_NON_DIAGNOSTIC",
        "passed because the profile refuses this input class; the specific property under test was not exercised",
      ];
    return ["PASS_NO_INTERACTION", "no adapter request was made"];
  }
  if (own.some((e) => e.code === "ADAPTER_ERROR"))
    return [
      "FAIL_DEFECT_CANDIDATE",
      "adapter or SDK raised an unexpected error",
    ];
  if (own.some((e) => e.profileInput && !e.accepted && e.endpoint === "issue"))
    return [
      "FAIL_DEFECT_CANDIDATE",
      "profile-valid issuance input was refused",
    ];
  if (own.length && own.every((e) => !e.profileInput))
    return [
      "FAIL_PROFILE_RESTRICTION",
      "every request was outside the profile and was refused as such",
    ];
  if (!own.length && setup.some((e) => !e.profileInput && !e.accepted))
    return [
      "FAIL_PROFILE_RESTRICTION",
      "test depends on a setup request outside the profile that was refused",
    ];
  return ["FAIL_UNCLASSIFIED", "needs manual investigation"];
}

// Error text is recorded for diagnosis; ports, temp paths and stack frames are masked so output stays deterministic.
const scrub = (m) =>
  String(m ?? "")
    .split("\n")[0]
    .replace(/127\.0\.0\.1:\d+/g, "127.0.0.1:PORT")
    .replace(/\/(?:private\/)?(?:var|tmp)\/[^\s'"]+/g, "<tmp>")
    .slice(0, 240);

async function runSuite(def, registryDir) {
  const suiteDir = await ensureSuite(def.pinKey);
  const adapter = await startAdapter();
  let work;
  try {
    work = prepare(
      suiteDir,
      registryDir,
      localConfig(adapter.url, adapter.issuerId, def.tags),
    );
    const out = join(work, "mocha-result.json");
    // A dry run enumerates EVERY upstream test, including those that a failed before-all hook prevents from
    // running, so that none can silently disappear from the totals.
    const dryOut = join(work, "mocha-dry.json");
    await shAsync(
      "node",
      [
        join(work, "node_modules/mocha/bin/mocha.js"),
        "tests/",
        "--dry-run",
        "--reporter",
        "json",
        "--reporter-options",
        `output=${dryOut}`,
        "--preserve-symlinks",
      ],
      { cwd: work, env: { ...process.env, ADAPTER_URL: adapter.url } },
    );
    const r = await shAsync(
      "node",
      [
        join(work, "node_modules/mocha/bin/mocha.js"),
        "tests/",
        "--reporter",
        "json",
        "--reporter-options",
        `output=${out}`,
        "--timeout",
        "15000",
        "--preserve-symlinks",
        "--require",
        join(here, "mocha-hooks.mjs"),
      ],
      { cwd: work, env: { ...process.env, ADAPTER_URL: adapter.url } },
    );
    if (!existsSync(out))
      return {
        id: def.id,
        executed: false,
        reason: `mocha produced no result: ${(r.stderr || r.stdout).slice(-600)}`,
      };
    const mocha = JSON.parse(readFileSync(out, "utf8"));
    const state = new Map();
    const mark = (list, s) => {
      for (const t of list) {
        const k = t.fullTitle;
        (state.get(k) ?? state.set(k, []).get(k)).push(s);
      }
    };
    mark(mocha.passes, "passed");
    mark(
      mocha.failures.filter((t) => !/hook/.test(t.title)),
      "failed",
    );
    mark(mocha.pending, "pending");
    const hookFailures = mocha.failures
      .filter((t) => /hook/.test(t.title))
      .map((t) => ({ title: t.fullTitle, error: scrub(t.err?.message) }));
    const errors = new Map(
      mocha.failures.map((t) => [t.fullTitle, scrub(t.err?.message)]),
    );
    const setup = adapter.log.filter((e) => e.title === null);
    const everyTest = existsSync(dryOut)
      ? JSON.parse(readFileSync(dryOut, "utf8")).tests
      : mocha.tests;
    const tests = everyTest.map((t) => {
      const states = state.get(t.fullTitle) ?? [];
      const s = states.shift() ?? "not-run";
      const [cls, why] =
        s === "not-run"
          ? [
              "NOT_RUN_HOOK_FAILURE",
              setup.some((e) => !e.profileInput && !e.accepted)
                ? "not run: the suite's before-all hook failed because its setup request was outside the profile and was refused (profile restriction)"
                : "not run: a before/after hook failed",
            ]
          : classify({ fullTitle: t.fullTitle, state: s }, adapter.log, setup);
      const reqs = adapter.log
        .filter((e) => e.title === t.fullTitle)
        .map(
          (e) =>
            `${e.endpoint}:${e.accepted ? "accepted" : (e.code ?? "refused")}`,
        );
      return {
        title: t.fullTitle,
        state: s,
        class: cls,
        why,
        requests: reqs,
        ...(errors.has(t.fullTitle) ? { error: errors.get(t.fullTitle) } : {}),
      };
    });
    const counts = {};
    for (const t of tests) counts[t.class] = (counts[t.class] ?? 0) + 1;
    return {
      id: def.id,
      executed: true,
      pin: {
        commit: pins.suites[def.pinKey].commit,
        tarballSha256: pins.suites[def.pinKey].tarball.sha256,
      },
      totals: { tests: tests.length, hookFailures: hookFailures.length },
      counts,
      setupRequests: {
        total: setup.length,
        accepted: setup.filter((e) => e.accepted).length,
      },
      hookFailures,
      tests,
    };
  } finally {
    await adapter.close();
    // TIWIZI_KEEP_WORK=1 keeps the throwaway copy for debugging a suite; the default removes it.
    if (work && process.env.TIWIZI_KEEP_WORK !== "1")
      rmSync(work, { recursive: true, force: true });
    else if (work) console.error(`kept work dir: ${work}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const registryDir = await ensureSuite(REGISTRY);
  const results = [];
  for (const def of SUITES) {
    if (!def.runnable) {
      results.push({
        id: def.id,
        executed: false,
        reason: def.reason,
        pin: { commit: pins.suites[def.pinKey].commit },
      });
      continue;
    }
    results.push(await runSuite(def, registryDir));
    console.log(
      def.id,
      JSON.stringify(results.at(-1).counts ?? results.at(-1).reason),
    );
  }
  const doc = {
    note: "Test-only adapter run (Tiwizi SDK behind loopback VC-API endpoints) against pinned upstream suites. NOT a W3C conformance claim and NOT independent verification. PASS_NON_DIAGNOSTIC means the test passed only because the profile refuses input outside it; it is not evidence that the property under test is implemented. FAIL_PROFILE_RESTRICTION is a deliberate profile restriction, not a defect.",
    registry: {
      commit: pins.suites[REGISTRY].commit,
      tarballSha256: pins.suites[REGISTRY].tarball.sha256,
    },
    suites: results,
  };
  const outIdx = process.argv.indexOf("--out");
  const outFile =
    outIdx > 0
      ? process.argv[outIdx + 1]
      : join(here, "../results/w3c-interface-adapter.json");
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(`wrote ${outFile}`);
}
