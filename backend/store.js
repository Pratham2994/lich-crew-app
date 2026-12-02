// results.json and scan-last.json under the app data folder.
// Writes go to a temp file and are renamed over the target, one at a time.
import fs from "node:fs/promises";
import path from "node:path";
import { dataDir } from "./gateway.js";
import { loadConfig } from "./config.js";

const RESULTS_FILE = "results.json";
const SCAN_FILE = "scan-last.json";

/**
 * @typedef {{ repo: string, number: number, sha: string, time: string, [k: string]: any }} ResultRecord
 */

/** @type {Promise<unknown>} */
let writeChain = Promise.resolve();

/** @returns {Promise<string>} */
async function folder() {
  const cfg = await loadConfig();
  return cfg.fixtures ? cfg.dataDir : await dataDir();
}

/**
 * @param {string} name
 * @returns {Promise<any | null>} parsed JSON, or null when the file is missing
 */
async function readJson(name) {
  const file = path.join(await folder(), name);
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * @param {string} name
 * @param {any} value
 * @returns {Promise<void>}
 */
function writeJson(name, value) {
  const run = async () => {
    const dir = await folder();
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, name);
    const tmp = `${file}.tmp-${process.pid}`;
    await fs.writeFile(tmp, JSON.stringify(value, null, 2));
    await fs.rename(tmp, file);
  };
  const next = writeChain.then(run, run);
  writeChain = next.catch(() => {});
  return next;
}

/**
 * @param {string} repo
 * @param {number} n
 * @param {string} sha
 * @returns {string}
 */
export function resultKey(repo, n, sha) {
  return `${repo}#${n}@${sha}`;
}

/** @returns {Promise<Record<string, ResultRecord>>} keyed `<owner/name>#<n>@<sha>` */
export async function readResults() {
  const file = await readJson(RESULTS_FILE);
  return file?.results ?? {};
}

/**
 * Read, change and write inside the write chain so concurrent puts do not lose records.
 * @param {ResultRecord} record
 * @returns {Promise<void>}
 */
export function putResult(record) {
  const run = async () => {
    const results = await readResults();
    results[resultKey(record.repo, record.number, record.sha)] = record;
    const dir = await folder();
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, RESULTS_FILE);
    const tmp = `${file}.tmp-${process.pid}`;
    await fs.writeFile(tmp, JSON.stringify({ version: 1, results }, null, 2));
    await fs.rename(tmp, file);
  };
  const next = writeChain.then(run, run);
  writeChain = next.catch(() => {});
  return next;
}

/**
 * @param {string} key `<owner/name>#<n>@<sha>`
 * @returns {Promise<boolean>}
 */
export async function hasResult(key) {
  return key in (await readResults());
}

/**
 * The newest record (by `time`) for a pull request, any head.
 * @param {string} repo
 * @param {number} n
 * @returns {Promise<ResultRecord | null>}
 */
export async function latestFor(repo, n) {
  const matches = Object.values(await readResults()).filter(
    (r) => r.repo === repo && r.number === n,
  );
  if (matches.length === 0) return null;
  return matches.reduce((a, b) => (b.time >= a.time ? b : a));
}

/** @returns {Promise<any | null>} the scan state, or null when no scan has run */
export function readScan() {
  return readJson(SCAN_FILE);
}

/**
 * @param {any} state
 * @returns {Promise<void>}
 */
export function writeScan(state) {
  return writeJson(SCAN_FILE, { version: 1, ...state });
}
