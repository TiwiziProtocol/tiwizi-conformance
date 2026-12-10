// Self-check: runs every portable vector through the Tiwizi reference verifier and asserts the
// outcomes recorded in manifest.json. Needs `npm run build` first.
//
//   node conformance/vectors/portable/verify-vectors.mjs          # assert (exit 1 on any mismatch)
//   node conformance/vectors/portable/verify-vectors.mjs --print  # dump actual outcomes as JSON
//
// This proves the vectors and the reference implementation agree. It does NOT prove another
// implementation agrees; see README.md for how to run the vectors on another stack.
import { manifest, memoryStore, run } from "./lib.mjs";

const printOnly = process.argv.includes("--print");
const actual = { vectors: {}, sequences: {} };
for (const v of manifest.vectors) {
  actual.vectors[v.id] = {};
  for (const profile of ["current", "controllerOnly"])
    actual.vectors[v.id][profile] = await run(
      profile,
      v.credential,
      v.statusList,
      undefined,
    );
}
for (const s of manifest.sequences) {
  const store = memoryStore();
  actual.sequences[s.id] = [];
  for (const step of s.steps)
    actual.sequences[s.id].push(
      await run("current", step.credential, step.statusList, store),
    );
}
if (printOnly) {
  console.log(JSON.stringify(actual, null, 2));
  process.exit(0);
}

const dims = ["proof", "issuerAuthorization", "status", "issuerTrust"];
let checks = 0;
const failures = [];
const compare = (label, want, got) => {
  for (const d of dims) {
    checks += 1;
    if (want[d] !== got[d])
      failures.push(`${label}: ${d} expected ${want[d]} got ${got[d]}`);
  }
  checks += 1;
  const missing = (want.issues ?? []).filter((i) => !got.issues.includes(i));
  if (missing.length)
    failures.push(
      `${label}: expected issues ${missing} in [${got.issues.join(",")}]`,
    );
};
for (const v of manifest.vectors) {
  compare(`${v.id} [current]`, v.expected, actual.vectors[v.id].current);
  if (v.expectedControllerOnly)
    compare(
      `${v.id} [controllerOnly]`,
      v.expectedControllerOnly,
      actual.vectors[v.id].controllerOnly,
    );
}
for (const s of manifest.sequences)
  s.steps.forEach((step, i) =>
    compare(`${s.id} step ${i + 1}`, step.expected, actual.sequences[s.id][i]),
  );

const total =
  manifest.vectors.length +
  manifest.vectors.filter((v) => v.expectedControllerOnly).length +
  manifest.sequences.reduce((n, s) => n + s.steps.length, 0);
if (failures.length) {
  console.error(failures.join("\n"));
  console.error(`FAIL: ${failures.length} mismatches in ${total} evaluations`);
  process.exit(1);
}
console.log(
  `PASS: ${total} evaluations (${manifest.vectors.length} single vectors, ${manifest.sequences.length} sequences), ${checks} assertions`,
);
