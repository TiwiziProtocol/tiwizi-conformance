// Runs every official-suite adapter, prints per-suite counts, writes results/SUMMARY.json.
// Exit codes: 0 = no unreviewed failures; 1 = failures not recorded in expected-failures.json;
// 2 = infrastructure error (download, digest mismatch, adapter crash).
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pins } from "./fetch.mjs";
import { printSummary, resultsDir } from "./lib/common.mjs";
import { run as runRdfc } from "./run-rdfc.mjs";
import { run as runJsonld } from "./run-jsonld.mjs";
import { run as runJsonSchema } from "./run-json-schema.mjs";
import { run as runEddsa } from "./run-eddsa-vectors.mjs";
import { run as runInterface } from "./run-interface-suites.mjs";

try {
  const docs = [
    ...(await runRdfc()),
    ...(await runJsonld()),
    [await runJsonSchema()],
    [await runEddsa()],
    ...(await runInterface()),
  ].flat();
  for (const d of docs) printSummary(d);
  const total = {
    total: 0,
    passed: 0,
    failed: 0,
    notApplicable: 0,
    notExecuted: 0,
  };
  for (const d of docs)
    for (const k of Object.keys(total)) total[k] += d.counts[k];
  const unexpected = docs.reduce((n, d) => n + d.unexpectedFailures, 0);
  const expected = docs.reduce((n, d) => n + d.expectedFailures, 0);
  const summary = {
    pins: Object.fromEntries(
      Object.entries(pins.suites).map(([k, v]) => [
        k,
        {
          repository: v.repository,
          commit: v.commit,
          tarballSha256: v.tarball.sha256,
        },
      ]),
    ),
    suites: docs.map((d) => ({
      id: d.id,
      layer: d.layer,
      counts: d.counts,
      expectedFailures: d.expectedFailures,
      unexpectedFailures: d.unexpectedFailures,
    })),
    totals: {
      ...total,
      expectedFailures: expected,
      unexpectedFailures: unexpected,
    },
    claim:
      "These are per-suite results of third-party libraries and of specification example vectors. They are NOT a W3C conformance claim for Tiwizi.",
  };
  await writeFile(
    path.join(resultsDir, "SUMMARY.json"),
    JSON.stringify(summary, null, 1) + "\n",
  );
  console.log(`\nTOTAL ${JSON.stringify(summary.totals)}`);
  if (unexpected > 0) {
    console.error(
      `${unexpected} failure(s) are not recorded in conformance/official/expected-failures.json`,
    );
    process.exit(1);
  }
} catch (error) {
  console.error(`INFRASTRUCTURE ERROR: ${error.stack ?? error}`);
  process.exit(2);
}
