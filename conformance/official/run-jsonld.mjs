// JSON-LD 1.1 API official tests (w3c/json-ld-api tests/) against the jsonld processor loaded by Tiwizi's stack.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureSuite } from "./fetch.mjs";
import { jsonLdEqual } from "./lib/jsonld-compare.mjs";
import {
  OUTCOME,
  printSummary,
  stackLibraries,
  writeResult,
} from "./lib/common.mjs";

const BASE = "https://w3c.github.io/json-ld-api/tests/";
const SECTIONS = ["expand", "compact", "flatten", "fromRdf", "toRdf"];

export async function run() {
  const dir = path.join(await ensureSuite("json-ld-api"), "tests");
  const { jsonld, rdfCanonize, versions } = stackLibraries();
  const documentLoader = async (url) => {
    if (!url.startsWith(BASE))
      throw new Error(`LOADING_DOCUMENT_FAILED offline loader refuses ${url}`);
    const file = path.join(dir, url.slice(BASE.length));
    if (!path.resolve(file).startsWith(path.resolve(dir) + path.sep))
      throw new Error("UNSAFE_PATH");
    const text = await readFile(file, "utf8");
    return { contextUrl: null, documentUrl: url, document: JSON.parse(text) };
  };
  const readJson = async (rel) =>
    JSON.parse(await readFile(path.join(dir, rel), "utf8"));
  const docs = [];
  for (const section of SECTIONS) {
    const manifest = await readJson(`${section}-manifest.jsonld`);
    const tests = [];
    for (const entry of manifest.sequence) {
      const id = `${section}${entry["@id"]}`;
      const base = { id, name: entry.name, type: entry["@type"].join(",") };
      const option = entry.option ?? {};
      try {
        tests.push({ ...base, ...(await runEntry(section, entry, option)) });
      } catch (error) {
        tests.push({
          ...base,
          outcome: OUTCOME.failed,
          detail: `harness exception: ${error.message}`,
        });
      }
    }
    docs.push(
      await writeResult({
        id: `jsonld-${section}`,
        layer: "library",
        title: `JSON-LD 1.1 API: ${section} tests`,
        pinKey: "json-ld-api",
        subject: {
          library: "jsonld",
          version: versions.jsonld,
          resolvedFrom: "jsonld-signatures " + versions["jsonld-signatures"],
        },
        tests,
        notes: [
          "Offline document loader maps https://w3c.github.io/json-ld-api/tests/ onto the pinned local tree; any other URL is refused.",
          "Comparison follows tests/README.md (JSON-LD object comparison; blank node remapping where it applies; RDF dataset isomorphism via RDFC-1.0 for toRdf).",
          "Negative tests compare the processor error code (jsonld error details.code) with the manifest expectErrorCode.",
        ],
      }),
    );
  }
  docs.push(
    await notRun(
      dir,
      "html",
      "HTML-embedded JSON-LD (script-element extraction) is not processed by Tiwizi (profile accepts JSON documents only) and the jsonld library's Node build has no HTML extraction.",
    ),
  );
  docs.push(
    await notRun(
      dir,
      "remote-doc",
      "Remote document HTTP behaviour (Link headers, redirects, content types, status codes) is not applicable: Tiwizi resolves only locally pinned contexts through an offline document loader and never dereferences remote JSON-LD.",
    ),
  );
  return docs;

  async function runEntry(section, entry, option) {
    const processingMode =
      option.processingMode ??
      (option.specVersion === "json-ld-1.0" ? "json-ld-1.0" : "json-ld-1.1");
    const input = BASE + entry.input;
    const common = {
      base: option.base ?? input,
      processingMode,
      documentLoader,
    };
    const negative = entry["@type"].includes("jld:NegativeEvaluationTest");
    const meta = option.normative === false ? { informative: true } : {};
    let result;
    let errorCode = null;
    try {
      result = await execute(section, entry, option, input, common);
    } catch (error) {
      errorCode = error?.details?.code ?? error?.code ?? error?.name ?? "error";
      if (
        !negative &&
        entry.requires === "CompoundLiteral" &&
        /Unsupported rdfDirection/.test(String(error.message))
      )
        return {
          outcome: OUTCOME.notApplicable,
          detail:
            "optional processor feature CompoundLiteral (requires) is not claimed: the jsonld library rejects rdfDirection compound-literal; Tiwizi does not use rdfDirection",
          ...meta,
        };
      if (!negative)
        return {
          outcome: OUTCOME.failed,
          detail: `unexpected error: ${errorCode}: ${String(error.message).slice(0, 160)}`,
          ...meta,
        };
    }
    if (negative) {
      if (errorCode === null)
        return {
          outcome: OUTCOME.failed,
          detail:
            "expected error " +
            entry.expectErrorCode +
            " but processing succeeded",
          ...meta,
        };
      return errorCode === entry.expectErrorCode
        ? { outcome: OUTCOME.passed, ...meta }
        : {
            outcome: OUTCOME.failed,
            detail: `expected error "${entry.expectErrorCode}", got "${errorCode}"`,
            ...meta,
          };
    }
    if (entry["@type"].includes("jld:PositiveSyntaxTest"))
      return { outcome: OUTCOME.passed, ...meta };
    if (section === "toRdf") {
      const expected = await readFile(path.join(dir, entry.expect), "utf8");
      const verdict = await isomorphic(
        rdfCanonize,
        result,
        expected,
        entry.requires === "GeneralizedRdf",
      );
      if (verdict.outcome) return { ...verdict, ...meta };
      const same = verdict.same;
      return same
        ? { outcome: OUTCOME.passed, ...meta }
        : {
            outcome: OUTCOME.failed,
            detail: "N-Quads dataset not isomorphic to expected",
            ...meta,
          };
    }
    const expected = await readJson(entry.expect);
    const bn =
      section === "flatten" ||
      section === "compact" ||
      section === "fromRdf" ||
      section === "expand";
    let ok = jsonLdEqual(result, expected, { bnodes: bn });
    if (
      ok &&
      (section === "compact" || section === "flatten") &&
      entry.context &&
      option.compactArrays !== false
    ) {
      // Additionally compare re-expanded forms, since list ordering inside term definitions is invisible otherwise.
      const a = await jsonld.expand(result, { ...common, base: input });
      const b = await jsonld.expand(expected, { ...common, base: input });
      ok = jsonLdEqual(a, b, { bnodes: true });
    }
    return ok
      ? { outcome: OUTCOME.passed, ...meta }
      : {
          outcome: OUTCOME.failed,
          detail: "result differs from expected document",
          ...meta,
        };
  }

  async function execute(section, entry, option, input, common) {
    const opts = { ...common };
    if (option.expandContext) opts.expandContext = BASE + option.expandContext;
    switch (section) {
      case "expand":
        return jsonld.expand(input, opts);
      case "compact": {
        for (const k of ["compactArrays", "compactToRelative"])
          if (k in option) opts[k] = option[k];
        return jsonld.compact(input, await readJson(entry.context), opts);
      }
      case "flatten": {
        if ("compactArrays" in option)
          opts.compactArrays = option.compactArrays;
        return jsonld.flatten(
          input,
          entry.context ? await readJson(entry.context) : null,
          opts,
        );
      }
      case "toRdf": {
        if ("produceGeneralizedRdf" in option)
          opts.produceGeneralizedRdf = option.produceGeneralizedRdf;
        if ("rdfDirection" in option) opts.rdfDirection = option.rdfDirection;
        return jsonld.toRDF(input, { ...opts, format: "application/n-quads" });
      }
      case "fromRdf": {
        const nquads = await readFile(path.join(dir, entry.input), "utf8");
        const o = { format: "application/n-quads" };
        for (const k of ["useNativeTypes", "useRdfType", "rdfDirection"])
          if (k in option) o[k] = option[k];
        return jsonld.fromRDF(nquads, o);
      }
      default:
        throw new Error("unknown section");
    }
  }
}

async function isomorphic(rdfCanonize, actual, expected, generalized) {
  const o = {
    algorithm: "RDFC-1.0",
    inputFormat: "application/n-quads",
    format: "application/n-quads",
    maxWorkFactor: 3,
  };
  let a;
  let e;
  try {
    a = await rdfCanonize.canonize(actual, o);
  } catch (error) {
    if (generalized)
      return {
        outcome: OUTCOME.notExecuted,
        detail:
          "generalized RDF (blank-node predicates) cannot be parsed by rdf-canonize, so the dataset isomorphism check cannot be performed by this adapter",
      };
    return {
      outcome: OUTCOME.failed,
      detail: `processor output is not well-formed N-Quads: ${error.message}`,
    };
  }
  try {
    e = await rdfCanonize.canonize(expected, o);
  } catch (error) {
    return {
      outcome: OUTCOME.notExecuted,
      detail: `expected N-Quads cannot be parsed by rdf-canonize (${error.message}); isomorphism check not performable by this adapter`,
    };
  }
  return { same: a === e };
}

async function notRun(dir, section, reason) {
  const manifest = JSON.parse(
    await readFile(path.join(dir, `${section}-manifest.jsonld`), "utf8"),
  );
  const tests = manifest.sequence.map((e) => ({
    id: `${section}${e["@id"]}`,
    name: e.name,
    type: e["@type"].join(","),
    outcome: OUTCOME.notApplicable,
    detail: reason,
  }));
  return writeResult({
    id: `jsonld-${section}`,
    layer: "library",
    title: `JSON-LD 1.1 API: ${section} tests`,
    pinKey: "json-ld-api",
    subject: { library: "jsonld" },
    tests,
    notes: [reason],
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  for (const d of await run()) printSummary(d);
