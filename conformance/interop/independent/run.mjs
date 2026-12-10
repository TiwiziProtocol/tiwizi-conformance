// Cross-stack interoperability demonstration: Tiwizi reference (Node, Digital Bazaar jsonld /
// rdf-canonize / data-integrity) versus an independent implementation of the same algorithm
// (Python, PyLD + PyNaCl). See ../../../INTEROPERABILITY_EVALUATION.md for what this does and does
// not establish. Synthetic data only. Needs `npm run build` and python3 (>= 3.9) with venv/pip.
//
//   node conformance/interop/independent/run.mjs
//   TIWIZI_INTEROP_PYTHON=/path/to/python node conformance/interop/independent/run.mjs
//
// Without TIWIZI_INTEROP_PYTHON a venv is created in ./.venv and populated with
// `pip install --require-hashes -r requirements.txt` (network access to PyPI required once).
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataIntegrityProof } from "@digitalbazaar/data-integrity";
import * as keys from "@digitalbazaar/ed25519-multikey";
import { cryptosuite } from "@digitalbazaar/eddsa-rdfc-2022-cryptosuite";
import * as vc from "@digitalbazaar/vc";
import {
  BitstringStatusList,
  createCredential,
} from "@digitalbazaar/vc-bitstring-status-list";
import {
  createIssuer,
  createKeyHistory,
  createOfflineResolver,
  createSqliteIssuanceStore,
  createSqlitePublicationStore,
  exportCredential,
  issueCredential,
  publishRevocation,
  requestRevocation,
  verifyCredentialWrapper,
} from "@volunteer-protocol/sdk";
import {
  manifest,
  memoryStore,
  root,
  run as runTiwizi,
} from "../../vectors/portable/lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const portable = join(root, "conformance/vectors/portable");
const script = join(here, "tiwizi_independent.py");

// ---- python environment -----------------------------------------------------------------------
function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  if (r.status !== 0)
    throw new Error(`${cmd} ${args.join(" ")} failed:\n${r.stderr}${r.stdout}`);
  return r.stdout;
}
function pythonPath() {
  if (process.env.TIWIZI_INTEROP_PYTHON)
    return process.env.TIWIZI_INTEROP_PYTHON;
  const venv = join(here, ".venv");
  const py = join(venv, "bin", "python");
  const reqs = join(here, "requirements.txt");
  const stamp = join(venv, ".requirements.sha256");
  const wanted = createHash("sha256").update(readFileSync(reqs)).digest("hex");
  if (!existsSync(py)) sh("python3", ["-m", "venv", venv]);
  if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== wanted) {
    sh(py, ["-m", "pip", "install", "--quiet", "--upgrade", "pip"]);
    sh(py, [
      "-m",
      "pip",
      "install",
      "--quiet",
      "--require-hashes",
      "--only-binary=:all:",
      "-r",
      reqs,
    ]);
    writeFileSync(stamp, wanted);
  }
  return py;
}
const python = pythonPath();
const py = (...args) => JSON.parse(sh(python, ["-I", script, ...args]));
const versions = sh(python, [
  "-I",
  "-c",
  "import importlib.metadata as m,sys;print(sys.version.split()[0],*(f'{n}=={m.version(n)}' for n in ['PyLD','PyNaCl','cachetools','frozendict','lxml']))",
]).trim();

// ---- result bookkeeping -----------------------------------------------------------------------
const results = { environment: { python: versions }, sections: {} };
let failed = 0;
const record = (section, id, ok, detail) => {
  (results.sections[section] ??= []).push({ id, ok, ...detail });
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${section} / ${id}`);
};

/** Normalise both stacks onto the dimensions they can both express. */
const norm = {
  ts: (o) => ({
    proofValid: o.proof === "valid",
    authorization: o.proof === "valid" ? o.issuerAuthorization : "n/a",
    status: o.status,
  }),
  py: (o) => ({
    proofValid: o.proofValid,
    authorization: o.proofValid ? o.issuerAuthorization : "n/a",
    status: o.status,
  }),
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- A. portable vectors on both stacks -----------------------------------------------------------
// PyLD has no JSON-LD safe mode; the Python harness implements an equivalent (assert_all_properties_defined),
// so no discrepancy is expected any more. The set stays as an explicit, empty allow-list: a new disagreement
// fails the run unless it is recorded here with a reason.
const EXPECTED_DISAGREEMENT = new Set();
{
  const pyOut = py("verify-portable", "--portable", portable);
  for (const v of manifest.vectors) {
    const ts = norm.ts(await runTiwizi("current", v.credential, v.statusList));
    const other = norm.py(pyOut.vectors[v.id]);
    const agree = same(ts, other);
    const ok = agree !== EXPECTED_DISAGREEMENT.has(v.id);
    record("portable-vectors", v.id, ok, {
      tiwizi: ts,
      independent: other,
      agree,
      ...(EXPECTED_DISAGREEMENT.has(v.id)
        ? {
            knownDiscrepancy:
              "independent stack lacks JSON-LD safe mode / schema validation",
          }
        : {}),
    });
  }
  // The undefined-property vectors must be refused BECAUSE a property is undefined, not for another reason.
  for (const v of manifest.vectors.filter((x) => x.requiresJsonLdSafeMode)) {
    const out = pyOut.vectors[v.id];
    record(
      "independent-safe-mode",
      v.id,
      out.proofValid === false &&
        out.issues.includes("PROOF_ERROR:UndefinedPropertyError"),
      { independent: out },
    );
  }
  // Negative control: with the check switched off the undefined-property vectors verify (the original
  // discrepancy), and the defined-but-unsigned property still fails on its signature.
  const control = py(
    "verify-portable",
    "--portable",
    portable,
    "--negative-control-no-safe-mode",
  );
  for (const v of manifest.vectors.filter((x) => x.requiresJsonLdSafeMode))
    record(
      "independent-safe-mode-negative-control",
      v.id,
      control.vectors[v.id].proofValid === true,
      { withoutSafeMode: control.vectors[v.id] },
    );
  record(
    "independent-safe-mode-negative-control",
    "tampered-defined-unsigned-property",
    control.vectors["tampered-defined-unsigned-property"].proofValid === false,
    { withoutSafeMode: control.vectors["tampered-defined-unsigned-property"] },
  );
  for (const s of manifest.sequences) {
    const store = memoryStore();
    const got = [];
    for (const step of s.steps)
      got.push(
        norm.ts(
          await runTiwizi("current", step.credential, step.statusList, store),
        ),
      );
    const other = pyOut.sequences[s.id].map(norm.py);
    record("portable-sequences", s.id, same(got, other), {
      tiwizi: got,
      independent: other,
    });
  }
}

// ---- shared documents for B and C --------------------------------------------------------------
const work = mkdtempSync(join(tmpdir(), "tiwizi-interop-"));
const contextMap = Object.fromEntries(
  Object.entries(manifest.contexts).map(([id, c]) => [
    id,
    join(portable, c.file),
  ]),
);
const contextsFile = join(work, "contexts.json");
writeFileSync(contextsFile, JSON.stringify(contextMap));
const writeBundle = (dir, docs) => {
  mkdirSync(dir, { recursive: true });
  const files = [];
  for (const [name, doc] of Object.entries(docs)) {
    writeFileSync(join(dir, name), JSON.stringify(doc, null, 2));
    files.push(name);
  }
  writeFileSync(
    join(dir, "bundle.json"),
    JSON.stringify({ contexts: contextMap, documents: files }),
  );
  return join(dir, "bundle.json");
};
const schema = JSON.parse(
  readFileSync(join(root, "spec/v0.1/schemas/credential.schema.json"), "utf8"),
);
const TENANT = "interop-tenant";

try {
  // ---- B. Tiwizi SDK issues -> independent stack verifies -------------------------------------------
  {
    const ISSUER = "https://issuer.example.org/issuer";
    const STATUS = "https://issuer.example.org/status/1";
    const key = await keys.generate({ controller: ISSUER });
    const publicKey = await key.export({
      publicKey: true,
      includeContext: true,
    });
    const controller = {
      "@context": [
        "https://www.w3.org/ns/did/v1",
        "https://w3id.org/security/multikey/v1",
      ],
      id: ISSUER,
      assertionMethod: [publicKey],
    };
    const pinned = new Map([
      [ISSUER, controller],
      [publicKey.id, publicKey],
      ...Object.entries(manifest.contexts).map(([id, c]) => [
        id,
        JSON.parse(readFileSync(join(portable, c.file), "utf8")),
      ]),
    ]);
    const loader = createOfflineResolver({ pinnedDocuments: pinned });
    const dir = mkdtempSync(join(work, "sdk-"));
    const hist = createKeyHistory({
      path: join(dir, "history.sqlite"),
      tenantId: TENANT,
      issuer: ISSUER,
      authorize: (a) => a === "operator",
    });
    await hist.register("operator", "reg", publicKey);
    hist.activate("operator", "act", publicKey.id);
    const approve = (r) =>
      r.issuer === ISSUER && r.tenantId === TENANT && r.approved === true;
    const cfg = {
      schema,
      statusListCredential: STATUS,
      keyHistory: hist,
      tenantId: TENANT,
      documentLoader: loader,
      maxAgeMs: 3_600_000,
    };
    const store = createSqliteIssuanceStore(
      join(dir, "issuance.sqlite"),
      approve,
      cfg,
    );
    const publisher = createSqlitePublicationStore(
      join(dir, "publisher.sqlite"),
    );
    const list = await createCredential({
      id: STATUS,
      list: new BitstringStatusList({ length: 131072 }),
      statusPurpose: "revocation",
    });
    Object.assign(list, {
      issuer: ISSUER,
      validFrom: new Date(Date.now() - 1000).toISOString(),
      validUntil: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const sdkLoader = async (url) =>
      pinned.has(url)
        ? { document: pinned.get(url), documentUrl: url, contextUrl: null }
        : vc.defaultDocumentLoader(url);
    await publisher.compareAndSwap(
      STATUS,
      null,
      await vc.issue({
        credential: list,
        suite: new DataIntegrityProof({ signer: key.signer(), cryptosuite }),
        documentLoader: sdkLoader,
      }),
    );
    const issuer = createIssuer({
      store,
      signer: key.signer(),
      schema,
      statusListCredential: STATUS,
      keyHistory: hist,
      tenantId: TENANT,
      publisher,
      documentLoader: loader,
      maxAgeMs: 3_600_000,
    });
    const mk = (label) => ({
      issuer: ISSUER,
      tenantId: TENANT,
      subject: `urn:uuid:${randomUUID()}`,
      sourceVersion: `interop-${label}`,
      approved: true,
      contribution: {
        activityId: `urn:uuid:${randomUUID()}`,
        start: "2025-01-10T09:00:00Z",
        end: "2025-01-10T12:00:00Z",
        approvedMinutes: 150,
        role: "Synthetic interop sample",
        approvalMethod: "manual_review",
      },
    });
    const reqActive = mk("active");
    const reqRevoked = mk("revoked");
    const idActive = (
      await issueCredential(issuer, reqActive, await publisher.read(STATUS))
    ).credentialId;
    const idRevoked = (
      await issueCredential(issuer, reqRevoked, await publisher.read(STATUS))
    ).credentialId;
    const statusBefore = await publisher.read(STATUS);
    const exp = async (req, id) =>
      JSON.parse(await exportCredential(store, req, id, statusBefore));
    // Export before revocation: the store refuses to export a credential that is no longer active.
    const credActive = await exp(reqActive, idActive);
    const credRevoked = await exp(reqRevoked, idRevoked);
    requestRevocation(issuer, reqRevoked, idRevoked);
    const pub = await publishRevocation(issuer, reqRevoked, idRevoked);
    const statusAfter = await publisher.read(STATUS);
    const credTampered = structuredClone(credActive);
    credTampered.credentialSubject.contribution.approvedMinutes = 120;

    const bundleDir = join(work, "bundle-b");
    const bundle = writeBundle(bundleDir, {
      "controller.json": controller,
      "method.json": publicKey,
      "active.json": credActive,
      "revoked.json": credRevoked,
      "tampered.json": credTampered,
      "status.json": statusAfter,
    });
    const histFile = join(work, "history-b.json");
    writeFileSync(
      histFile,
      JSON.stringify({
        keys: [{ key: publicKey, state: "active" }],
      }),
    );
    const now = new Date();
    const verifyTs = async (credential) => {
      const r = await verifyCredentialWrapper({
        credential,
        statusDocument: statusAfter,
        documentLoader: loader,
        schema,
        statusPolicy: { maxAgeMs: 3_600_000 },
        authorizationPolicy: {
          mode: "current",
          history: hist,
          tenantId: TENANT,
        },
        now,
      });
      return norm.ts(r);
    };
    const verifyPy = (name) =>
      norm.py(
        py(
          "verify-case",
          "--bundle",
          bundle,
          "--credential",
          join(bundleDir, name),
          "--status",
          join(bundleDir, "status.json"),
          "--now",
          now.toISOString(),
          "--history",
          histFile,
        ),
      );
    record(
      "tiwizi-issued-verified-by-independent",
      "publication-completed",
      pub.state === "published",
      { state: pub.state },
    );
    for (const [id, name, cred, want] of [
      [
        "authentic-active",
        "active.json",
        credActive,
        { proofValid: true, authorization: "valid", status: "active" },
      ],
      [
        "revoked-detected",
        "revoked.json",
        credRevoked,
        { proofValid: true, authorization: "valid", status: "revoked" },
      ],
      [
        "tampered-rejected",
        "tampered.json",
        credTampered,
        { proofValid: false, authorization: "n/a", status: "unknown" },
      ],
    ]) {
      const a = await verifyTs(cred);
      const b = verifyPy(name);
      record(
        "tiwizi-issued-verified-by-independent",
        id,
        same(a, want) && same(b, want),
        {
          tiwizi: a,
          independent: b,
          expected: want,
        },
      );
    }
    hist.close();
    store.close();
    publisher.close();
  }

  // ---- C. independent stack issues -> Tiwizi verifies ----------------------------------------------
  {
    const outDir = join(work, "py-issued");
    const issued = py(
      "issue-demo",
      "--out",
      outDir,
      "--contexts",
      contextsFile,
    );
    const read = (name) => JSON.parse(readFileSync(join(outDir, name), "utf8"));
    const controller = read("controller.json");
    const method = read("verification-method.json");
    const pinned = new Map([
      [controller.id, controller],
      [method.id, method],
      ...Object.entries(manifest.contexts).map(([id, c]) => [
        id,
        JSON.parse(readFileSync(join(portable, c.file), "utf8")),
      ]),
    ]);
    const loader = createOfflineResolver({ pinnedDocuments: pinned });
    const hist = {
      issuer: controller.id,
      tenantId: TENANT,
      getKey: (id) =>
        id === method.id
          ? {
              key: method,
              state: "active",
              authorizedFrom: "2026-01-01T00:00:00Z",
              authorizedUntil: null,
              compromisedFrom: null,
              compromiseUnknown: false,
              revokedFrom: null,
            }
          : undefined,
      listKeys: () => [method],
      checkpointValue: () => ({ seq: 1, digest: "0".repeat(64) }),
    };
    const now = new Date(manifest.now);
    const status = read("status-list.json");
    const verifyTs = async (name) =>
      norm.ts(
        await verifyCredentialWrapper({
          credential: read(name),
          statusDocument: status,
          documentLoader: loader,
          schema,
          statusPolicy: { maxAgeMs: 3_600_000 },
          authorizationPolicy: {
            mode: "current",
            history: hist,
            tenantId: TENANT,
          },
          now,
        }),
      );
    const bundle = writeBundle(join(work, "bundle-c"), {
      "controller.json": controller,
      "method.json": method,
      "status.json": status,
    });
    const histFile = join(work, "history-c.json");
    writeFileSync(
      histFile,
      JSON.stringify({ keys: [{ key: method, state: "active" }] }),
    );
    const verifyPy = (name) =>
      norm.py(
        py(
          "verify-case",
          "--bundle",
          bundle,
          "--credential",
          join(outDir, name),
          "--status",
          join(outDir, "status-list.json"),
          "--now",
          now.toISOString(),
          "--history",
          histFile,
        ),
      );
    for (const [id, name, want] of [
      [
        "authentic-active",
        "credential-active.json",
        { proofValid: true, authorization: "valid", status: "active" },
      ],
      [
        "revoked-detected",
        "credential-revoked.json",
        { proofValid: true, authorization: "valid", status: "revoked" },
      ],
      [
        "tampered-rejected",
        "credential-tampered.json",
        { proofValid: false, authorization: "n/a", status: "unknown" },
      ],
    ]) {
      const a = await verifyTs(name);
      const b = verifyPy(name);
      record(
        "independent-issued-verified-by-tiwizi",
        id,
        same(a, want) && same(b, want),
        {
          tiwizi: a,
          independent: b,
          expected: want,
          issuer: issued.issuer,
        },
      );
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

// ---- summary ---------------------------------------------------------------------------------
const flat = Object.values(results.sections).flat();
results.summary = {
  total: flat.length,
  passed: flat.filter((r) => r.ok).length,
  failed,
  agreeing: flat.filter((r) => r.agree === true).length,
  knownDiscrepancies: flat.filter((r) => r.knownDiscrepancy).map((r) => r.id),
};
mkdirSync(join(here, "results"), { recursive: true });
writeFileSync(
  join(here, "results/latest.json"),
  `${JSON.stringify(results, null, 2)}\n`,
);
console.log(JSON.stringify(results.summary));
process.exit(failed ? 1 : 0);
