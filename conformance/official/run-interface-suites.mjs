// Protocol-layer W3C suites (VC Data Model 2.0, Data Integrity EdDSA, Bitstring Status List).
// These are interface test harnesses: they drive an issuer/verifier implementation through VC-API style
// HTTP endpoints registered with w3c/vc-test-suite-implementations. Tiwizi exposes no such interface, so
// nothing is executed and nothing is claimed. This runner records exactly that, per upstream test file.
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureSuite } from "./fetch.mjs";
import { OUTCOME, printSummary, writeResult } from "./lib/common.mjs";

const SUITES = [
  {
    id: "w3c-vcdm-2.0-interface",
    pinKey: "vcdm20-test-suite",
    title: "W3C VC Data Model 2.0 Test Suite (interface harness)",
    files: /^(1|4|5|7)[.\d-]*.*\.js$/,
    reason:
      "Not executed: the suite POSTs generic credentials to /credentials/issue, /credentials/verify and /presentations/verify endpoints (VC-API style) of an implementation registered in w3c/vc-test-suite-implementations. Tiwizi exposes no such endpoints (its Reference Server API is /v1/…), issues only VolunteerContributionCredential under a pinned profile schema, and has no presentation support; an adapter would need to be built and its profile restrictions reconciled with the suite's generic inputs, and many assertions would be not-applicable by design. No result is claimed.",
  },
  {
    id: "w3c-di-eddsa-interface",
    pinKey: "vc-di-eddsa-test-suite",
    title:
      "W3C Data Integrity EdDSA Cryptosuites test suite (interface harness)",
    files: /^\d+-.*\.js$/,
    reason:
      "Not executed: the suite requires issuer/verifier HTTP endpoints for eddsa-rdfc-2022 (and eddsa-jcs-2022) registered in w3c/vc-test-suite-implementations, and generates its own credentials with arbitrary contexts. Tiwizi has no such interface. The spec's own eddsa-rdfc-2022 example vectors are run separately (see eddsa-rdfc-2022-spec-vectors). 60-jcs-interop.js targets eddsa-jcs-2022, which is outside the Tiwizi profile (not applicable).",
  },
  {
    id: "w3c-bitstring-status-list-interface",
    pinKey: "vc-bitstring-status-list-test-suite",
    title:
      "W3C VC Bitstring Status List Interoperability Test Suite (interface harness)",
    files: /^\d+[-_].*\.js$/,
    reason:
      "Not executed: the suite drives issuers/verifiers over HTTP endpoints registered in w3c/vc-test-suite-implementations and exercises BitstringStatusListCredential generation with arbitrary parameters. Tiwizi's status list is produced by its Issuer library (not an interface the suite can reach) and verified by its own verifier; no VC-API adapter exists. No result is claimed.",
  },
];

export async function run() {
  const docs = [];
  for (const suite of SUITES) {
    const dir = path.join(await ensureSuite(suite.pinKey), "tests");
    const files = (await readdir(dir))
      .filter((f) => suite.files.test(f))
      .sort();
    const tests = files.map((f) => ({
      id: `tests/${f}`,
      name: `upstream test file ${f} (unit: file; individual test cases are generated dynamically from endpoint registrations and were not enumerated)`,
      outcome: f.startsWith("60-jcs")
        ? OUTCOME.notApplicable
        : OUTCOME.notExecuted,
      detail: f.startsWith("60-jcs")
        ? "eddsa-jcs-2022 is not part of the Tiwizi profile"
        : suite.reason,
    }));
    docs.push(
      await writeResult({
        id: suite.id,
        layer: "protocol",
        title: suite.title,
        pinKey: suite.pinKey,
        subject: {
          implementation: "Tiwizi Protocol (Reference Server / SDK)",
          interface: "none exposed (no VC-API endpoints)",
        },
        tests,
        notes: [
          suite.reason,
          "The suite's pretest step installs w3c/vc-test-suite-implementations from the tip of main (not pinned); a future adapter run would have to pin it as well.",
        ],
      }),
    );
  }
  return docs;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  for (const d of await run()) printSummary(d);
