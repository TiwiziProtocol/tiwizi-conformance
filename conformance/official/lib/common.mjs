import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pins } from "../fetch.mjs";

export const here = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const resultsDir = path.join(here, "results");
const root = path.resolve(here, "../..");

/** Resolve the exact jsonld / rdf-canonize that Tiwizi's signing stack loads (via jsonld-signatures). */
export function stackLibraries() {
  const rootRequire = createRequire(path.join(root, "package.json"));
  const stackRequire = createRequire(rootRequire.resolve("jsonld-signatures"));
  return {
    jsonld: stackRequire("jsonld"),
    rdfCanonize: stackRequire("rdf-canonize"),
    versions: {
      jsonld: stackRequire("jsonld/package.json").version,
      "rdf-canonize": stackRequire("rdf-canonize/package.json").version,
      "jsonld-signatures": rootRequire("jsonld-signatures/package.json")
        .version,
    },
  };
}

export const OUTCOME = {
  passed: "passed",
  failed: "failed",
  notApplicable: "not-applicable",
  notExecuted: "not-executed",
};

export async function loadExpectedFailures() {
  return JSON.parse(
    await readFile(path.join(here, "expected-failures.json"), "utf8"),
  );
}

export function count(tests) {
  const c = {
    total: tests.length,
    passed: 0,
    failed: 0,
    notApplicable: 0,
    notExecuted: 0,
  };
  for (const t of tests) {
    if (t.outcome === OUTCOME.passed) c.passed++;
    else if (t.outcome === OUTCOME.failed) c.failed++;
    else if (t.outcome === OUTCOME.notApplicable) c.notApplicable++;
    else c.notExecuted++;
  }
  return c;
}

/**
 * Build and persist a result document. `layer` is "library" (third-party library behaviour) or
 * "protocol" (Tiwizi's own issuer/verifier behaviour). Failed tests are marked `expected` when
 * listed in expected-failures.json; unexpected failures make the runner exit non-zero.
 */
export async function writeResult({
  id,
  layer,
  title,
  pinKey,
  subject,
  tests,
  notes = [],
  extra = {},
}) {
  const expectedAll = await loadExpectedFailures();
  const expected = expectedAll[id] ?? {};
  for (const t of tests) {
    if (t.outcome === OUTCOME.failed && expected[t.id]) {
      t.expectedFailure = expected[t.id];
    }
  }
  const failedIds = new Set(
    tests.filter((t) => t.outcome === OUTCOME.failed).map((t) => t.id),
  );
  const staleExpected = Object.keys(expected).filter((k) => !failedIds.has(k));
  const unexpectedFailures = tests.filter(
    (t) => t.outcome === OUTCOME.failed && !t.expectedFailure,
  );
  const pin = pinKey ? pins.suites[pinKey] : undefined;
  const doc = {
    id,
    layer,
    title,
    upstream: pin
      ? {
          repository: pin.repository,
          commit: pin.commit,
          tarballSha256: pin.tarball.sha256,
        }
      : (extra.upstream ?? null),
    subject,
    counts: count(tests),
    expectedFailures: tests.filter((t) => t.expectedFailure).length,
    unexpectedFailures: unexpectedFailures.length,
    staleExpectedFailureEntries: staleExpected,
    notes,
    ...Object.fromEntries(
      Object.entries(extra).filter(([k]) => k !== "upstream"),
    ),
    tests,
  };
  await mkdir(resultsDir, { recursive: true });
  await writeFile(
    path.join(resultsDir, `${id}.json`),
    JSON.stringify(doc, null, 1) + "\n",
  );
  return doc;
}

export function printSummary(doc) {
  const c = doc.counts;
  console.log(
    `${doc.id} [${doc.layer}] total=${c.total} passed=${c.passed} failed=${c.failed}` +
      ` (expected=${doc.expectedFailures}, unexpected=${doc.unexpectedFailures})` +
      ` not-applicable=${c.notApplicable} not-executed=${c.notExecuted}`,
  );
  for (const t of doc.tests
    .filter((x) => x.outcome === OUTCOME.failed)
    .slice(0, 200))
    console.log(
      `  FAIL ${t.expectedFailure ? "(expected) " : ""}${t.id} — ${t.name ?? ""} :: ${t.detail ?? ""}`.slice(
        0,
        220,
      ),
    );
  if (doc.staleExpectedFailureEntries.length)
    console.log(
      `  note: stale expected-failure entries: ${doc.staleExpectedFailureEntries.join(", ")}`,
    );
}
