// JSON Schema Test Suite (2020-12 dialect) against the Ajv configuration Tiwizi ships (createProfileAjv in packages/core).
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProfileAjv } from "@volunteer-protocol/core/schema";
import { ensureSuite } from "./fetch.mjs";
import { OUTCOME, printSummary, writeResult } from "./lib/common.mjs";

const DIALECT = 2020;
const ajvPackage = createRequire(import.meta.url)("ajv/package.json");

/** Implements the pseudo-code in validation/README.md ("Compatibility matching"). */
export function isCompatible(compatibility, version = DIALECT) {
  if (compatibility === undefined) return true;
  let valid = true;
  for (const constraint of String(compatibility).split(",")) {
    const m = /^(<=|=)?(\d+)$/.exec(constraint.trim());
    if (!m) throw new Error(`UNPARSEABLE_COMPATIBILITY ${compatibility}`);
    const operator = m[1] ?? "";
    const v = Number(m[2]);
    if (operator === "") valid = version >= v;
    else if (operator === "<=") valid = version <= v;
    else valid = version === v;
    if (version <= v) break;
  }
  return valid;
}

async function listJson(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listJson(p)));
    else if (e.name.endsWith(".json")) out.push(p);
  }
  return out.sort();
}

const makeAjv = () => createProfileAjv();

export async function run() {
  // Ajv logs "unknown format ... ignored" for formats it does not implement; the outcome is recorded per test instead.
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    return await runSuite();
  } finally {
    console.warn = originalWarn;
  }
}

async function runSuite() {
  const root = path.join(
    await ensureSuite("json-schema-test-suite"),
    "validation",
    "tests",
  );
  const tests = [];
  for (const file of await listJson(root)) {
    const rel = path.relative(root, file).split(path.sep).join("/");
    const category = rel.startsWith("proposals/")
      ? "proposal"
      : rel.startsWith("optional/")
        ? "optional"
        : "required";
    const doc = JSON.parse(await readFile(file, "utf8"));
    for (const [ci, testCase] of doc.tests.entries()) {
      const cases = testCase.tests.map((t, ti) => ({
        id: `${rel}#c${ci}.t${ti}`,
        name: `${doc.description} / ${testCase.description} / ${t.description}`,
        category,
      }));
      const skip = (detail) =>
        cases.forEach((c) =>
          tests.push({ ...c, outcome: OUTCOME.notApplicable, detail }),
        );
      if (category === "proposal") {
        skip(
          "proposals/ holds volatile tests for features that are not part of any released dialect",
        );
        continue;
      }
      if (!isCompatible(testCase.compatibility)) {
        skip(
          `test case compatibility "${testCase.compatibility}" excludes the 2020-12 dialect`,
        );
        continue;
      }
      if ((testCase.tags ?? []).includes("format-annotation")) {
        skip(
          "tagged format-annotation: expects `format` to be an annotation only; Tiwizi deliberately enables format assertion (ajv-formats fullFormats plus a strict RFC 3986 `uri` check) in packages/core",
        );
        continue;
      }
      let validate;
      try {
        const ajv = makeAjv();
        for (const [uri, schema] of Object.entries(
          testCase.externalSchemas ?? {},
        ))
          ajv.addSchema(schema, uri);
        validate = ajv.compile(testCase.schema);
      } catch (error) {
        cases.forEach((c) =>
          tests.push({
            ...c,
            outcome: OUTCOME.failed,
            detail: `schema compilation failed: ${String(error.message).slice(0, 160)}`,
          }),
        );
        continue;
      }
      for (const [ti, t] of testCase.tests.entries()) {
        let actual;
        try {
          actual = validate(t.data);
        } catch (error) {
          tests.push({
            ...cases[ti],
            outcome: OUTCOME.failed,
            detail: `validation threw: ${String(error.message).slice(0, 160)}`,
          });
          continue;
        }
        tests.push(
          actual === t.valid
            ? { ...cases[ti], outcome: OUTCOME.passed }
            : {
                ...cases[ti],
                outcome: OUTCOME.failed,
                detail: `expected valid=${t.valid}, got ${actual}`,
              },
        );
      }
    }
  }
  return writeResult({
    id: "json-schema-2020-12",
    layer: "library",
    title: "JSON Schema Test Suite, dialect 2020-12",
    pinKey: "json-schema-test-suite",
    subject: {
      library: "ajv",
      version: ajvPackage.version,
      configuration:
        "Ajv2020({ allErrors: true, strict: false }) + ajv-formats fullFormats (identical to packages/core/src/schema.ts)",
    },
    tests,
    notes: [
      "Dialect selected by the suite's own `compatibility` algorithm for version 2020; `tags` honoured; externalSchemas registered per test case.",
      "Categories: required (validation/tests/*.json), optional (validation/tests/optional/), proposal (not applicable).",
    ],
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  printSummary(await run());
