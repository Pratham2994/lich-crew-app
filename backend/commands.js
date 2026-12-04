// Chat commands: status, why, merge, revive all and shim. `handle(text)` returns the reply text.
import { readResults, latestFor, resultKey } from "./store.js";
import { getPull, merge, GitHubError, TokenFileError } from "./github.js";
import { resultLines } from "./report.js";
import { revive } from "./revive.js";
import { shim } from "./shim.js";
import { tick } from "./tick.js";
import { scan } from "./scan.js";

const CONFIRM_MS = 30 * 60 * 1000;

/** Pending merge questions, in memory, keyed `<repo>#<n>`. @type {Map<string, { sha: string, time: number }>} */
const pending = new Map();

const PR_REF = /^([^\s#]+\/[^\s#]+)#(\d+)$/;

/**
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function handle(text) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  try {
    return await dispatch(words);
  } catch (err) {
    if (err instanceof TokenFileError) return err.message;
    throw err;
  }
}

/** @param {string[]} words */
async function dispatch(words) {
  switch (words[0]?.toLowerCase()) {
    case "status":
      return status();
    case "why":
      return why(words.slice(1));
    case "merge":
      return mergeCommand(words.slice(1));
    case "revive":
      return reviveCommand(words.slice(1));
    case "shim":
      return shimCommand(words.slice(1));
    case "tick":
      return words.length === 1 ? checkNow() : "unknown command: tick";
    case "scan":
      return words.length === 1 ? scanNow() : "unknown command: scan";
    case "check":
      if (words.length === 2 && words[1].toLowerCase() === "now") return checkNow();
      return `unknown command: ${words[0]}`;
    default:
      return `unknown command: ${words[0] ?? ""}`.trimEnd();
  }
}

// `check now` and `tick` share this. The counts line is left out when nothing was checked and a listing failed.
async function checkNow() {
  const r = await tick();
  if (r.busy) return "a check is already running";
  const checked = r.checked ?? 0;
  const skipped = r.skipped ?? 0;
  const counts = `checked ${checked}, skipped ${skipped}`;
  if (!r.error) return counts;
  return checked + skipped === 0 ? r.error : `${counts}\n${r.error}`;
}

async function scanNow() {
  const r = await scan();
  if (r.busy) return "a scan is already running";
  return `scan done: ${r.notices} death notices`;
}

/** One line per pull request, from its latest Result. */
async function status() {
  /** @type {Map<string, any>} */
  const latest = new Map();
  for (const r of Object.values(await readResults())) {
    const k = `${r.repo}#${r.number}`;
    const prev = latest.get(k);
    if (!prev || r.time >= prev.time) latest.set(k, r);
  }
  if (latest.size === 0) return "no checks yet";
  return [...latest.values()]
    .sort((a, b) => (a.repo === b.repo ? a.number - b.number : a.repo < b.repo ? -1 : 1))
    .map((r) => `${r.repo}#${r.number} ${r.pkg} ${r.old} -> ${r.new}: ${r.result} (${r.matched} of ${r.replayed})`)
    .join("\n");
}

/** @param {string[]} args */
async function reviveCommand(args) {
  const usage = "usage: revive all <pkg> [confirm]";
  if (args[0]?.toLowerCase() !== "all" || args.length < 2 || args.length > 3) return usage;
  const confirm = args.length === 3 && args[2].toLowerCase() === "confirm";
  if (args.length === 3 && !confirm) return usage;
  return revive(args[1], confirm);
}

/** @param {string[]} args */
async function shimCommand(args) {
  const m = args.length === 1 ? PR_REF.exec(args[0]) : null;
  if (!m) return "usage: shim <repo>#<n>";
  return shim(m[1], Number(m[2]));
}

/** @param {string[]} args */
async function why(args) {
  const m = args.length === 1 ? PR_REF.exec(args[0]) : null;
  if (!m) return "usage: why <repo>#<n>";
  const repo = m[1];
  const n = Number(m[2]);
  const r = await latestFor(repo, n);
  if (!r) return `no result for ${repo}#${n}`;
  const lines = resultLines(/** @type {any} */ (r));
  if (r.result !== "differs") lines[0] = `${repo}#${n}: no differing call`;
  return lines.join("\n");
}

/** @param {string[]} args */
async function mergeCommand(args) {
  const m = args.length >= 1 ? PR_REF.exec(args[0]) : null;
  const confirm = args.length === 2 && args[1].toLowerCase() === "confirm";
  if (!m || args.length > 2 || (args.length === 2 && !confirm)) return "usage: merge <repo>#<n> [confirm]";
  const repo = m[1];
  const n = Number(m[2]);
  const ref = `${repo}#${n}`;
  const refuse = (/** @type {string} */ why) => `not merging ${ref}: ${why}`;

  try {
    const head = String((await getPull(repo, n)).head.sha);

    if (confirm) {
      const q = pending.get(ref);
      if (!q) return refuse("no pending question");
      pending.delete(ref);
      if (Date.now() - q.time > CONFIRM_MS) return refuse("confirm came after 30 minutes");
      if (q.sha !== head) return refuse(`head changed from ${q.sha.slice(0, 7)} to ${head.slice(0, 7)}`);
    }

    const r = (await readResults())[resultKey(repo, n, head)];
    if (!r) return refuse(`no result for head ${head.slice(0, 7)}`);
    if (r.result !== "same") return refuse(`result is ${r.result}`);

    const checks = /** @type {{ name: string }[]} */ (r.failedChecks ?? []);
    if (checks.length > 0 && !confirm) {
      pending.set(ref, { sha: head, time: Date.now() });
      return `${ref} has failed checks: ${checks.map((c) => c.name).join(", ")}. Reply "merge ${ref} confirm" within 30 minutes to merge.`;
    }

    await merge(repo, n, head);
    return `merged ${ref} at ${head.slice(0, 7)}`;
  } catch (err) {
    if (err instanceof GitHubError) return `merge failed for ${ref}: ${err.status} ${err.apiMessage}`;
    throw err;
  }
}
