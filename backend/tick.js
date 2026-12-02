// One pass over the Watched_Repos: check each new bot upgrade pull request once per head.
import { loadConfig } from "./config.js";
import { listPulls, getFile } from "./github.js";
import { diffOne } from "./lockfile.js";
import { checkUpgrade } from "./check.js";
import { toRecord, errorRecord, resultLines } from "./report.js";
import { hasResult, putResult, resultKey } from "./store.js";
import { post } from "./chat.js";
import { StepError, log } from "./runner.js";

const BOTS = new Set(["dependabot[bot]", "renovate[bot]"]);

/**
 * @param {string} repo
 * @param {any} pull
 * @returns {Promise<"checked" | "skipped">}
 */
async function handlePull(repo, pull) {
  const n = pull.number;
  const headSha = pull.head.sha;
  const baseSha = pull.base.sha;

  // A stored Result for this head means it was already checked, so skip before any download.
  if (await hasResult(resultKey(repo, n, headSha))) return "skipped";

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
  await post(resultLines(record).join("\n"));
  return "checked";
}

/**
 * Check every qualifying pull request in every Watched_Repo that has no Result yet.
 * @returns {Promise<{ checked: number, skipped: number }>}
 */
export async function tick() {
  const { repos } = await loadConfig();
  let checked = 0;
  let skipped = 0;
  for (const repo of repos) {
    let pulls;
    try {
      pulls = await listPulls(repo);
    } catch (err) {
      log(`[tick] ${repo} list failed:`, err instanceof Error ? err.message : err);
      continue;
    }
    for (const pull of pulls) {
      if (!BOTS.has(pull?.user?.login)) continue;
      const outcome = await handlePull(repo, pull);
      if (outcome === "checked") checked++;
      else skipped++;
    }
  }
  return { checked, skipped };
}
