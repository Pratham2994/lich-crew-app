// One pass over the Watched_Repos: check new bot upgrades and retry temporary failures.
import { loadConfig } from "./config.js";
import { listPulls, getFile, GitHubError, TokenFileError } from "./github.js";
import { withLock } from "./lock.js";
import { diffOne } from "./lockfile.js";
import { checkUpgrade } from "./check.js";
import { toRecord, errorRecord, resultLines } from "./report.js";
import { putResult, readResults, resultKey } from "./store.js";
import { post } from "./chat.js";
import { StepError, log } from "./runner.js";

const BOTS = new Set(["dependabot[bot]", "renovate[bot]"]);
const RETRY_AFTER_MS = 60 * 60 * 1000;
const RETRYABLE_RESULTS = new Set(["error: download", "error: npm ci base", "error: npm ci head"]);

/**
 * @param {string} repo
 * @param {any} pull
 * @returns {Promise<"checked" | "skipped">}
 */
async function handlePull(repo, pull) {
  const n = pull.number;
  const headSha = pull.head.sha;
  const baseSha = pull.base.sha;

  const previous = (await readResults())[resultKey(repo, n, headSha)];
  if (previous && (
    !RETRYABLE_RESULTS.has(previous.result) || Date.now() < Date.parse(previous.time) + RETRY_AFTER_MS
  )) return "skipped";

  let baseLock;
  let headLock;
  try {
    baseLock = await getFile(repo, "package-lock.json", baseSha);
    headLock = await getFile(repo, "package-lock.json", headSha);
  } catch (err) {
    log(`[tick] ${repo}#${n} lockfile fetch failed:`, err instanceof Error ? err.message : err);
    return "skipped"; // not stored, so the next tick retries
  }
  if (baseLock === null || headLock === null) return "skipped";

  let change;
  try {
    change = diffOne(baseLock, headLock);
  } catch (err) {
    log(`[tick] ${repo}#${n} lockfile unreadable:`, err instanceof Error ? err.message : err);
    return "skipped";
  }
  if (change === null) return "skipped";

  const meta = { repo, number: n, sha: headSha, pkg: change.pkg, old: change.old, new: change.new };
  let record;
  try {
    const report = await checkUpgrade({ repo, n, baseSha, headSha, pkg: change.pkg });
    record = toRecord(report, meta);
  } catch (err) {
    if (!(err instanceof StepError)) {
      log(`[tick] ${repo}#${n} check failed:`, err instanceof Error ? err.message : err);
      return "skipped";
    }
    record = errorRecord(meta, err.step);
  }

  await putResult(record);
  if (previous?.result !== record.result) await post(resultLines(record).join("\n"));
  return "checked";
}

/**
 * Check each qualifying pull request with no result or a retry due.
 * Returns `{ busy: true }` while another tick runs, and `error` when the token file is refused
 * or a repository could not be listed.
 * @returns {Promise<{ checked?: number, skipped?: number, busy?: boolean, error?: string }>}
 */
export function tick() {
  return withLock("tick", runTick);
}

/** @returns {Promise<{ checked: number, skipped: number, error?: string }>} */
async function runTick() {
  let checked = 0;
  let skipped = 0;
  /** @type {string[]} */
  const listErrors = [];
  try {
    const { repos } = await loadConfig();
    for (const repo of repos) {
      let pulls;
      try {
        pulls = await listPulls(repo);
      } catch (err) {
        if (err instanceof TokenFileError) throw err;
        const message = err instanceof GitHubError
          ? `${err.status} ${err.apiMessage}`
          : err instanceof Error ? err.message : String(err);
        log(`[tick] ${repo} list failed:`, message);
        listErrors.push(`could not list ${repo}: ${message}`);
        continue;
      }
      for (const pull of pulls) {
        if (!BOTS.has(pull?.user?.login)) continue;
        const outcome = await handlePull(repo, pull);
        if (outcome === "checked") checked++;
        else skipped++;
      }
    }
    return listErrors.length > 0
      ? { checked, skipped, error: listErrors.join("\n") }
      : { checked, skipped };
  } catch (err) {
    if (!(err instanceof TokenFileError)) throw err;
    log("[tick]", err.message);
    return { checked, skipped, error: err.message };
  }
}
