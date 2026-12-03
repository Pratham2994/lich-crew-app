// Cross-process lock. The backend and the MCP server share one data folder,
// so a plain in-memory flag cannot stop two ticks from running at once.
import fs from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "./config.js";

const MAX_AGE_MS = 30 * 60 * 1000;

/** @param {number} pid */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to someone else.
    return /** @type {NodeJS.ErrnoException} */ (err).code === "EPERM";
  }
}

/**
 * True when the lock file belongs to a dead process or is over 30 minutes old.
 * A file that cannot be read or parsed is judged by its age alone.
 * @param {string} file
 */
async function isStale(file) {
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    return true; // gone already, so the next create can succeed
  }
  let time = stat.mtimeMs;
  /** @type {number | null} */
  let pid = null;
  try {
    const held = JSON.parse(await fs.readFile(file, "utf8"));
    pid = Number(held.pid);
    const written = Date.parse(held.time);
    if (!Number.isNaN(written)) time = written;
  } catch {
    // keep mtime
  }
  if (Date.now() - time > MAX_AGE_MS) return true;
  return pid !== null && !pidAlive(pid);
}

/**
 * Runs `fn` while holding `<dataDir>/<name>.lock`.
 * @template T
 * @param {string} name
 * @param {() => Promise<T> | T} fn
 * @returns {Promise<T | { busy: true }>}
 */
export async function withLock(name, fn) {
  const { dataDir } = await loadConfig();
  await fs.mkdir(dataDir, { recursive: true });
  const file = path.join(dataDir, `${name}.lock`);

  let held = false;
  for (let attempt = 0; attempt < 2 && !held; attempt++) {
    try {
      await fs.writeFile(file, JSON.stringify({ pid: process.pid, time: new Date().toISOString() }), {
        flag: "wx",
      });
      held = true;
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code !== "EEXIST") throw err;
      if (!(await isStale(file))) return { busy: true };
      await fs.rm(file, { force: true });
    }
  }
  if (!held) return { busy: true };

  try {
    return await fn();
  } finally {
    await fs.rm(file, { force: true });
  }
}
