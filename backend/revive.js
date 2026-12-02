// Revival pull requests: point a dead package at its checked revival through overrides.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchCatalogue } from "./catalogue.js";
import { loadConfig } from "./config.js";
import * as fixtures from "./fixtures.js";
import { commitFiles, downloadTo, getDefaultBranch, gh, openPull } from "./github.js";
import { log, redact, run } from "./runner.js";
import { readScan } from "./store.js";

/**
 * Head commit sha of a branch. github.js has no helper for it, so this uses its `gh`.
 * Fixtures ignore the value.
 * @param {string} repo
 * @param {string} branch
 * @returns {Promise<string>}
 */
async function branchSha(repo, branch) {
  if ((await loadConfig()).fixtures) return "fixture-base";
  const ref = branch.split("/").map(encodeURIComponent).join("/");
  return (await gh("GET", `/repos/${repo}/git/ref/heads/${ref}`)).object.sha;
}

/**
 * @param {string} repo
 * @param {string} pkg
 * @param {string} override
 * @returns {Promise<number>} the new pull request number
 */
async function reviveOne(repo, pkg, override) {
  const dir = await mkdtemp(join(tmpdir(), "night-shift-revive-"));
  try {
    const branch = await getDefaultBranch(repo);
    const baseSha = await branchSha(repo, branch);
    await downloadTo(repo, branch, dir);

    const pkgFile = join(dir, "package.json");
    const manifest = JSON.parse(await readFile(pkgFile, "utf8"));
    manifest.overrides = { ...(manifest.overrides ?? {}), [pkg]: override };
    await writeFile(pkgFile, JSON.stringify(manifest, null, 2) + "\n");

    await run("npm install", "npm", ["install", "--package-lock-only", "--ignore-scripts"], { cwd: dir });

    const files = [
      { path: "package.json", content: await readFile(pkgFile, "utf8") },
      { path: "package-lock.json", content: await readFile(join(dir, "package-lock.json"), "utf8") },
    ];
    const head = `lich/revive-${pkg}`;
    const title = `Revive ${pkg}`;
    const body = `Sets overrides.${pkg} to ${override}.`;
    await commitFiles(repo, head, baseSha, files, title);
    const paths = files.map((f) => f.path);
    const pull = (await loadConfig()).fixtures
      ? await fixtures.openPull(repo, head, branch, title, body, paths)
      : await openPull(repo, head, branch, title, body);
    return pull.number;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * @param {string} pkg
 * @param {boolean} confirmed
 * @returns {Promise<string>} the reply
 */
export async function revive(pkg, confirmed) {
  const notice = (await readScan())?.notices?.[pkg];
  /** @type {string[]} */
  const repos = notice?.repos ?? [];
  if (repos.length === 0) return `no death notice for ${pkg} yet`;

  const found = (await fetchCatalogue()).get(pkg);
  if (!found) return `no checked revival in the catalogue for ${pkg}`;

  if (repos.length > 1 && !confirmed) {
    return `revive all ${pkg} would open ${repos.length} pull requests: ${repos.join(", ")}. Reply "revive all ${pkg} confirm" to open them.`;
  }

  const override = `npm:${found.revival}@${found.latestVersion}`;
  const lines = [];
  for (const repo of repos) {
    try {
      const number = await reviveOne(repo, pkg, override);
      lines.push(`opened ${repo}#${number}: revive ${pkg}`);
    } catch (err) {
      log(`[revive] ${repo} failed:`, err instanceof Error ? err.message : String(err));
      lines.push(`revive failed for ${repo}: ${redact(err instanceof Error ? err.message : String(err))}`);
    }
  }
  return lines.join("\n");
}
