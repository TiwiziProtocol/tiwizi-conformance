// Downloads the pinned upstream test-suite tarballs into a gitignored cache,
// verifies their SHA-256 against pins.json, and extracts them with strict path handling.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
export const cacheDir = path.join(here, ".cache");
export const pins = JSON.parse(
  await readFile(path.join(here, "pins.json"), "utf8"),
);

function parseOctal(buf) {
  const text = buf.toString("latin1").replace(/\0.*$/s, "").trim();
  return text === "" ? 0 : Number.parseInt(text, 8);
}
function parsePax(data) {
  const out = {};
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space < 0) break;
    const len = Number.parseInt(data.subarray(offset, space).toString(), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = data.subarray(space + 1, offset + len - 1).toString("utf8");
    const eq = record.indexOf("=");
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    offset += len;
  }
  return out;
}

/** Minimal ustar/pax reader. Returns regular files only; links and special entries are rejected. */
export function readTar(buffer) {
  const files = [];
  let pendingPath = null;
  let offset = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/s, "");
    const prefix = header
      .subarray(345, 500)
      .toString("utf8")
      .replace(/\0.*$/s, "");
    const size = parseOctal(header.subarray(124, 136));
    const type = String.fromCharCode(header[156] || 0x30);
    const body = buffer.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === "g") continue;
    if (type === "x") {
      pendingPath = parsePax(body).path ?? null;
      continue;
    }
    if (type === "L") {
      pendingPath = body.toString("utf8").replace(/\0.*$/s, "");
      continue;
    }
    const entryPath = pendingPath ?? (prefix ? `${prefix}/${name}` : name);
    pendingPath = null;
    if (type === "5") continue;
    // Symbolic and hard links are never materialised (upstream uses a few convenience symlinks).
    if (type === "1" || type === "2") continue;
    if (type !== "0")
      throw new Error(`UNSUPPORTED_TAR_ENTRY ${type} ${entryPath}`);
    files.push({ path: entryPath, data: body });
  }
  return files;
}

/** Strip the single top-level folder and reject anything that could escape the destination. */
export function safeRelative(entryPath) {
  const parts = entryPath.split("/").filter((p) => p !== "" && p !== ".");
  parts.shift();
  if (parts.length === 0) return null;
  if (parts.some((p) => p === ".." || p.includes("\\") || p.includes("\0")))
    throw new Error(`UNSAFE_TAR_PATH ${entryPath}`);
  if (path.isAbsolute(parts.join("/")))
    throw new Error(`UNSAFE_TAR_PATH ${entryPath}`);
  return parts.join("/");
}

export async function ensureSuite(key) {
  const pin = pins.suites[key];
  if (!pin) throw new Error(`UNKNOWN_SUITE ${key}`);
  const dest = path.join(cacheDir, key);
  const marker = path.join(dest, ".pin");
  if (
    existsSync(marker) &&
    (await readFile(marker, "utf8")).trim() === pin.tarball.sha256
  )
    return dest;
  let body;
  let lastError;
  for (let attempt = 1; attempt <= 3 && !body; attempt++) {
    try {
      const response = await fetch(pin.tarball.url, { redirect: "follow" });
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      body = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
    }
  }
  if (!body) throw new Error(`DOWNLOAD_FAILED ${key}: ${lastError?.message}`);
  const digest = createHash("sha256").update(body).digest("hex");
  if (digest !== pin.tarball.sha256)
    throw new Error(
      `DIGEST_MISMATCH ${key}: expected ${pin.tarball.sha256} got ${digest}`,
    );
  await rm(dest, { recursive: true, force: true });
  const root = path.resolve(dest);
  for (const entry of readTar(gunzipSync(body))) {
    const rel = safeRelative(entry.path);
    if (rel === null) continue;
    const target = path.resolve(root, rel);
    if (!target.startsWith(root + path.sep))
      throw new Error(`UNSAFE_TAR_PATH ${entry.path}`);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, entry.data);
  }
  await writeFile(marker, `${pin.tarball.sha256}\n`);
  return dest;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const requested = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const keys = requested.length ? requested : Object.keys(pins.suites);
  for (const key of keys) {
    const dest = await ensureSuite(key);
    console.log(`ok ${key} ${pins.suites[key].commit.slice(0, 12)} ${dest}`);
  }
}
