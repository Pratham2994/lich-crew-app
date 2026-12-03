// One upgrade check: download both copies, install, record, check, read the Report.
import { mkdtemp, readFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadTo } from "./github.js";
import { StepError, run, lich, log } from "./runner.js";

/**
 * @typedef {{ repo: string, n: number, baseSha: string, headSha: string, pkg: string }} CheckInput
 * @typedef {{ base: string, head: string, cleanup: () => Promise<void> }} Copies
 */

/**
 * Download the base and head commits and install both. The caller must call `cleanup`.
 * @param {CheckInput} input
 * @returns {Promise<Copies>}
 */
export async function prepareCopies({ repo, baseSha, headSha }) {
  const base = await mkdtemp(join(tmpdir(), "night-shift-base-"));
  const head = await mkdtemp(join(tmpdir(), "night-shift-head-"));
  const cleanup = async () => {
    await Promise.all([base, head].map((d) => rm(d, { recursive: true, force: true })));
  };
  try {
    try {
      await downloadTo(repo, baseSha, base);
      await downloadTo(repo, headSha, head);
    } catch (err) {
      // GitHub error text can name URLs, so log only the message through redact in log().
      log("[download] failed:", err instanceof Error ? err.message : err);
      throw new StepError("download");
    }
    await run("npm ci base", "npm", ["ci"], { cwd: base });
    await run("npm ci head", "npm", ["ci", "--ignore-scripts"], { cwd: head });
    return { base, head, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

/** @param {string} path */
async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Record the old version's behaviour, check the new one against it, and return the Report.
 * lich check exits non-zero when calls differ, so only the Report file decides the outcome.
 * @param {CheckInput} input
 * @returns {Promise<any>} the parsed Report
 */
export async function checkUpgrade(input) {
  const { pkg } = input;
  const copies = await prepareCopies(input);
  try {
    await lich("record", ["record", pkg], copies.base);
    const reportPath = join(copies.base, ".lich", "reports", `${pkg}.json`);
    try {
      await lich("check", ["check", pkg, "--new", join(copies.head, "node_modules", pkg), "--json"], copies.base);
    } catch (err) {
      if (!(err instanceof StepError) || !(await exists(reportPath))) throw err;
    }
    try {
      return JSON.parse(await readFile(reportPath, "utf8"));
    } catch {
      throw new StepError("report");
    }
  } finally {
    await copies.cleanup();
  }
}
