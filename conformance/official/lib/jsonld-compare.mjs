// JSON-LD object comparison as specified in json-ld-api tests/README.md ("JSON-LD Object comparison").
// Arrays compare without regard to order except values of @list; blank node labels may be remapped
// (consistent bijection) when `bnodes` is true.
function isObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function normalizeLang(key, value) {
  return key === "@language" && typeof value === "string"
    ? value.toLowerCase()
    : value;
}

export function jsonLdEqual(a, b, { bnodes = false } = {}) {
  return eq(
    a,
    b,
    bnodes ? { forward: new Map(), back: new Map() } : null,
    false,
  );
}

function cloneMap(m) {
  return m ? { forward: new Map(m.forward), back: new Map(m.back) } : null;
}

function bindBnodes(a, b, map) {
  if (!map) return a === b;
  if (map.forward.has(a)) return map.forward.get(a) === b;
  if (map.back.has(b)) return false;
  map.forward.set(a, b);
  map.back.set(b, a);
  return true;
}

function eq(a, b, map, inList) {
  if (typeof a === "string" && typeof b === "string") {
    if (map && a.startsWith("_:") && b.startsWith("_:"))
      return bindBnodes(a, b, map);
    return a === b;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    if (inList) return a.every((v, i) => eq(v, b[i], map, false));
    return matchUnordered(a, b, map);
  }
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    // Resolve @id first so blank node bindings are established before property values.
    const ordered = ka.includes("@id")
      ? ["@id", ...ka.filter((k) => k !== "@id")]
      : ka;
    return ordered.every((k) =>
      eq(normalizeLang(k, a[k]), normalizeLang(k, b[k]), map, k === "@list"),
    );
  }
  return a === b;
}

function matchUnordered(a, b, map) {
  const used = new Array(b.length).fill(false);
  const place = (i, current) => {
    if (i === a.length) return current;
    for (let j = 0; j < b.length; j++) {
      if (used[j]) continue;
      const trial = cloneMap(current);
      if (eq(a[i], b[j], trial, false)) {
        used[j] = true;
        const done = place(i + 1, trial);
        if (done !== false) return done;
        used[j] = false;
      }
    }
    return false;
  };
  const result = place(0, map);
  if (result === false) return false;
  if (map && result) {
    for (const [k, v] of result.forward) map.forward.set(k, v);
    for (const [k, v] of result.back) map.back.set(k, v);
  }
  return true;
}
