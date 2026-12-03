// Nightly Scan: run lich scan on each watched repo's default branch lockfile,
// compare with scan-last.json and post one death notice per newly dead package.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "./config.js";
import { getDefaultBranch, getFile } from "./github.js";
import { post } from "./chat.js";
import { withLock } from "./lock.js";
import { lich, log, StepError } from "./runner.js";
import { readScan, writeScan } from "./store.js";

const BAD_TIERS = new Set(["dead", "fix-now"]);

/**
 * @typedef {{ tier: string, advisories: string[] }} PairState
 * @typedef {{
 *   name: string, tier: string,
 *   reasons?: { kind: string, advisories?: { id: string }[] }[],
 *   recommended?: { fix?: string, command?: string },
 * }} DeadEntry
 */

/**
 * lich may print text before or after the JSON object, so fall back to the outer braces.
 * @param {string} stdout
 * @returns {any}
 */
function parseOutput(stdout) {
  try {
    return JSON.parse(stdout);
  } catch {
    const start = stdout.indexOf("{");
    const end = stdout.lastIndexOf("}");
    if (start < 0 || end <= start) throw new StepError("scan", "no JSON in output");
    return JSON.parse(stdout.slice(start, end + 1));
  }
}

/**
 * Scan one repo's default branch lockfile without installing anything.
 * @param {string} repo
 * @returns {Promise<DeadEntry[] | null>} null when the repo could not be scanned
 */
async function scanRepo(repo) {
  const dir = await mkdtemp(join(tmpdir(), "night-shift-scan-"));
  try {
    const branch = await getDefaultBranch(repo);
    const pkgText = await getFile(repo, "package.json", branch);
    const lockText = await getFile(repo, "package-lock.json", branch);
    if (pkgText === null || lockText === null) {
      log(`[scan] ${repo}: no package.json or package-lock.json on ${branch}`);
      return null;
    }
    await writeFile(join(dir, "package.json"), pkgText);
    await writeFile(join(dir, "package-lock.json"), lockText);
    const { stdout } = await lich("scan", ["scan", "--json"], dir);
    const dead = parseOutput(stdout)?.data?.dead;
    return Array.isArray(dead) ? dead : [];
  } catch (err) {
    log(`[scan] ${repo} failed:`, err instanceof Error ? err.message : String(err));
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** @param {DeadEntry} entry @returns {string[]} */
function advisoryIds(entry) {
  const ids = [];
  for (const reason of entry.reasons ?? []) {
    for (const adv of reason.advisories ?? []) ids.push(adv.id);
  }
  return [...new Set(ids)];
}

/** @param {DeadEntry[]} entries @returns {string} */
function reasonLine(entries) {
  const parts = [];
  for (const entry of entries) {
    for (const reason of entry.reasons ?? []) parts.push(reason.kind);
    parts.push(...advisoryIds(entry));
  }
  return [...new Set(parts)].join(", ");
}

/**
 * @param {string} pkg
 * @param {Map<string, DeadEntry>} byRepo repo to the package's entry
 * @returns {string}
 */
function noticeText(pkg, byRepo) {
  const entries = [...byRepo.values()];
  const main = entries.find((e) => BAD_TIERS.has(e.tier)) ?? entries[0];
  const lines = [
    `Death notice: ${pkg}`,
    `reason: ${reasonLine(entries)}`,
    `repos: ${[...byRepo.keys()].join(", ")}`,
    `fix: ${main.recommended?.fix ?? ""}`,
  ];
  if (main.recommended?.command) lines.push(`run: ${main.recommended.command}`);
  return lines.join("\n");
}

/**
 * @returns {Promise<{ notices?: number, busy?: boolean }>}
 */
export function scan() {
  return withLock("scan", runScan);
}

/** @returns {Promise<{ notices: number }>} */
async function runScan() {
  const { repos } = await loadConfig();
  const previous = await readScan();
  const time = new Date().toISOString();

  /** @type {Record<string, Record<string, PairState>>} */
  const state = {};
  /** @type {Map<string, Map<string, DeadEntry>>} package to repo to entry */
  const found = new Map();
  /** @type {Set<string>} */
  const triggered = new Set();

  for (const repo of repos) {
    const dead = await scanRepo(repo);
    if (dead === null) {
      // Keep the old state so a failed scan neither hides nor re-raises a notice.
      if (previous?.repos?.[repo]) state[repo] = previous.repos[repo];
      continue;
    }
    state[repo] = {};
    for (const entry of dead) {
      state[repo][entry.name] = { tier: entry.tier, advisories: advisoryIds(entry) };
      if (!found.has(entry.name)) found.set(entry.name, new Map());
      found.get(entry.name)?.set(repo, entry);

      /** @type {PairState | undefined} */
      const before = previous?.repos?.[repo]?.[entry.name];
      const wasBad = before ? BAD_TIERS.has(before.tier) : false;
      const newlyBad = BAD_TIERS.has(entry.tier) && !wasBad;
      const oldIds = new Set(before?.advisories ?? []);
      const newAdvisory = advisoryIds(entry).some((id) => !oldIds.has(id));
      if (previous && (newlyBad || newAdvisory)) triggered.add(entry.name);
    }
  }

  /** @type {Record<string, { repos: string[], time: string }>} */
  const notices = { ...(previous?.notices ?? {}) };
  /** @type {string[]} */
  const texts = [];
  for (const pkg of triggered) {
    const byRepo = found.get(pkg);
    if (!byRepo) continue;
    texts.push(noticeText(pkg, byRepo));
    notices[pkg] = { repos: [...byRepo.keys()], time };
  }

  await writeScan({ time, repos: state, notices });
  for (const text of texts) await post(text);
  return { notices: texts.length };
}
