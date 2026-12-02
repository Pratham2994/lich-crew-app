// Fixture_Mode stand-ins for github.js and the Catalogue. No network requests.
// Reads NIGHT_SHIFT_FIXTURES directly so it does not depend on config.js.
import fs from "node:fs/promises";
import path from "node:path";

/** @returns {string} */
function dir() {
  const d = process.env.NIGHT_SHIFT_FIXTURES;
  if (!d) throw new Error("NIGHT_SHIFT_FIXTURES is not set");
  return d;
}

/**
 * @param {string} name
 * @returns {Promise<any>}
 */
async function readJson(name) {
  return JSON.parse(await fs.readFile(path.join(dir(), name), "utf8"));
}

/**
 * Appends one line to outbox.jsonl.
 * @param {Record<string, unknown>} line
 */
async function outbox(line) {
  await fs.appendFile(path.join(dir(), "outbox.jsonl"), JSON.stringify(line) + "\n");
}

// prs.json is { "<owner/name>": { pulls: [{ number, title, user, branch, baseSha, headSha, headDir }] } }.
// Each pull is returned in the GitHub shape the rest of the backend reads, plus headDir.
/** @returns {Promise<any[]>} */
async function allPulls() {
  const repos = await readJson("prs.json");
  return Object.entries(repos).flatMap(([repo, entry]) =>
    entry.pulls.map((/** @type {any} */ p) => ({
      repo,
      number: p.number,
      title: p.title,
      user: { login: p.user },
      head: { sha: p.headSha, ref: p.branch },
      base: { sha: p.baseSha, ref: entry.defaultBranch },
      headDir: p.headDir,
    })),
  );
}
/**
 * Maps a SHA or branch name to a code folder inside the fixture folder.
 * @param {string} sha
 * @returns {Promise<string>}
 */
async function folderFor(sha) {
  const pulls = await allPulls();
  for (const p of pulls) {
    if (sha === p.base.sha || sha === p.base.ref) return path.join(dir(), "base");
    if (sha === p.head.sha) return path.join(dir(), p.headDir);
  }
  if (sha === "main") return path.join(dir(), "base");
  throw new Error(`fixtures: unknown ref ${sha}`);
}

/** @param {string} repo */
export async function listPulls(repo) {
  return (await allPulls()).filter((p) => p.repo === repo);
}

/**
 * @param {string} repo
 * @param {number} n
 */
export async function getPull(repo, n) {
  const pull = (await listPulls(repo)).find((p) => p.number === n);
  if (!pull) throw new Error(`fixtures: no pull ${repo}#${n}`);
  return pull;
}

/** @param {string} _repo */
export async function getDefaultBranch(_repo) {
  return "main";
}

/**
 * @param {string} _repo
 * @param {string} file
 * @param {string} ref
 * @returns {Promise<string | null>}
 */
export async function getFile(_repo, file, ref) {
  const root = await folderFor(ref);
  try {
    return await fs.readFile(path.join(root, file), "utf8");
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * @param {string} _repo
 * @param {string} sha
 * @param {string} target
 */
export async function downloadTo(_repo, sha, target) {
  const root = await folderFor(sha);
  await fs.mkdir(target, { recursive: true });
  await fs.cp(root, target, {
    recursive: true,
    filter: (src) => path.basename(src) !== "node_modules",
  });
}

/**
 * @param {string} repo
 * @param {number} number
 * @param {string} sha
 */
export async function merge(repo, number, sha) {
  await outbox({ type: "merge", repo, number, sha });
  return { merged: true, sha };
}

/**
 * Records a push to an existing branch. files is a list of { path, content }.
 * @param {string} repo
 * @param {string} branch
 * @param {string} _baseSha
 * @param {{ path: string, content: string | Buffer, executable?: boolean }[]} files
 * @param {string} _message
 */
export async function commitFiles(repo, branch, _baseSha, files, _message) {
  await outbox({ type: "push", repo, branch, files: files.map((f) => f.path).sort() });
  return "fixture-commit";
}

/**
 * The Outbox pull line has no file list source here, so openPull records
 * the files passed to the last commitFiles for the same branch when present.
 * @param {string} repo
 * @param {string} head
 * @param {string} _base
 * @param {string} title
 * @param {string} _body
 * @param {string[]} [files]
 */
export async function openPull(repo, head, _base, title, _body, files) {
  const lines = await readOutbox();
  const number = 100 + lines.filter((l) => l.type === "pull").length;
  const fileList = files ?? lines.filter((l) => l.type === "push" && l.repo === repo && l.branch === head).flatMap((l) => l.files);
  await outbox({ type: "pull", repo, branch: head, title, files: [...new Set(fileList)].sort() });
  return { number, html_url: `https://github.invalid/${repo}/pull/${number}` };
}

/** @returns {Promise<any[]>} */
async function readOutbox() {
  try {
    const text = await fs.readFile(path.join(dir(), "outbox.jsonl"), "utf8");
    return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") return [];
    throw err;
  }
}

/** @param {string} text */
export async function post(text) {
  const settings = await readJson("settings.json");
  await outbox({ type: "post", target: settings.chatTarget, text });
}

export async function getCatalogue() {
  return readJson("catalogue.json");
}
