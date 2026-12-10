// RDFC-1.0 official tests (w3c/rdf-canon tests/) against the rdf-canonize that Tiwizi's signing stack loads.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureSuite } from "./fetch.mjs";
import {
  OUTCOME,
  printSummary,
  stackLibraries,
  writeResult,
} from "./lib/common.mjs";

const CONFIGS = [
  {
    id: "rdfc10",
    label:
      "stack default (maxWorkFactor 1, as loaded by jsonld-signatures/eddsa-rdfc-2022)",
    extra: {},
  },
  {
    id: "rdfc10-maxwork3",
    label:
      "maxWorkFactor 3 (rdf-canonize's documented level for complex graphs)",
    extra: { maxWorkFactor: 3 },
  },
];

export async function run() {
  const docs = [];
  for (const config of CONFIGS) docs.push(await runConfig(config));
  return docs;
}

async function runConfig(config) {
  const dir = path.join(await ensureSuite("rdf-canon"), "tests");
  const manifest = JSON.parse(
    await readFile(path.join(dir, "manifest.jsonld"), "utf8"),
  );
  const { rdfCanonize, versions } = stackLibraries();
  const tests = [];
  for (const entry of manifest.entries) {
    const base = { id: entry.id, name: entry.name, type: entry.type };
    try {
      const input = await readFile(path.join(dir, entry.action), "utf8");
      const options = {
        ...config.extra,
        algorithm: "RDFC-1.0",
        inputFormat: "application/n-quads",
        format: "application/n-quads",
      };
      if (entry.hashAlgorithm)
        options.messageDigestAlgorithm = entry.hashAlgorithm.toLowerCase();
      if (entry.type === "rdfc:RDFC10EvalTest") {
        const expected = await readFile(path.join(dir, entry.result), "utf8");
        const actual = await rdfCanonize.canonize(input, options);
        tests.push({
          ...base,
          outcome: actual === expected ? OUTCOME.passed : OUTCOME.failed,
          ...(actual === expected
            ? {}
            : { detail: "canonical N-Quads differ from expected result" }),
        });
      } else if (entry.type === "rdfc:RDFC10MapTest") {
        const expected = JSON.parse(
          await readFile(path.join(dir, entry.result), "utf8"),
        );
        const canonicalIdMap = new Map();
        await rdfCanonize.canonize(input, { ...options, canonicalIdMap });
        const actual = Object.fromEntries(canonicalIdMap);
        const same =
          JSON.stringify(Object.entries(actual).sort()) ===
          JSON.stringify(Object.entries(expected).sort());
        tests.push({
          ...base,
          outcome: same ? OUTCOME.passed : OUTCOME.failed,
          ...(same
            ? {}
            : { detail: "issued identifier map differs from expected map" }),
        });
      } else if (entry.type === "rdfc:RDFC10NegativeEvalTest") {
        let rejected = false;
        try {
          await rdfCanonize.canonize(input, options);
        } catch {
          rejected = true;
        }
        tests.push({
          ...base,
          outcome: rejected ? OUTCOME.passed : OUTCOME.failed,
          ...(rejected
            ? {}
            : { detail: "poison graph was canonicalized instead of rejected" }),
        });
      } else {
        tests.push({
          ...base,
          outcome: OUTCOME.notExecuted,
          detail: `unknown test type ${entry.type}`,
        });
      }
    } catch (error) {
      tests.push({
        ...base,
        outcome: OUTCOME.failed,
        detail: `exception: ${error.message}`,
      });
    }
  }
  return writeResult({
    id: config.id,
    layer: "library",
    title: "RDF Dataset Canonicalization (RDFC-1.0) test suite",
    pinKey: "rdf-canon",
    subject: {
      library: "rdf-canonize",
      version: versions["rdf-canonize"],
      resolvedFrom: "jsonld-signatures " + versions["jsonld-signatures"],
      options: config.label + "; SHA384 where the manifest requests it",
    },
    tests,
    notes: [
      "Eval tests compare canonical N-Quads byte-for-byte; map tests compare the issued blank-node identifier map; the negative test requires rejection of the poison graph.",
    ],
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  for (const d of await run()) printSummary(d);
