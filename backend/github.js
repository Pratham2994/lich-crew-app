// GitHub client. `ghRaw` is the only place that reads the token file and sets Authorization.
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { mkdir, readFile, stat } from "node:fs/promises";
import { loadConfig } from "./config.js";
import * as fixtures from "./fixtures.js";
import { setSecret } from "./runner.js";

const API = "https://api.github.com";

/** @returns {Promise<boolean>} */
async function useFixtures() {
  return Boolean((await loadConfig()).fixtures);
}

/** The token file is missing or readable by group or others. The message never holds the contents. */
export class TokenFileError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "TokenFileError";
  }
}

/** @type {{ file: string, mtimeMs: number, token: string } | null} */
let cachedToken = null;

/**
 * Reads the token file, refusing any mode with a group or other bit set.
 * @returns {Promise<string>}
 */
async function readToken() {
  const file = (await loadConfig()).tokenFile;
  let info;
  try {
    info = await stat(file);
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") {
      throw new TokenFileError(`GitHub token file ${file} not found`);
    }
    throw err;
  }
  if (info.mode & 0o077) {
    throw new TokenFileError(`GitHub token file ${file} must be mode 600 (it is ${(info.mode & 0o777).toString(8)})`);
  }
  if (!cachedToken || cachedToken.file !== file || cachedToken.mtimeMs !== info.mtimeMs) {
    cachedToken = { file, mtimeMs: info.mtimeMs, token: (await readFile(file, "utf8")).trim() };
  }
  setSecret(cachedToken.token);
  return cachedToken.token;
}

/**
 * @param {string} method
 * @param {string} path  API path starting with "/"
 * @param {unknown} [body]
 * @param {string} [accept]
 * @returns {Promise<Response>} the response, whatever its status
 */
async function ghRaw(method, path, body, accept = "application/vnd.github+json") {
  /** @type {Record<string, string>} */
  const headers = { Accept: accept, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "lich-night-shift" };
  headers.Authorization = `Bearer ${await readToken()}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

/** Error carrying the HTTP status and GitHub's message, for "merge failed" replies. */
export class GitHubError extends Error {
  /** @param {number} status @param {string} apiMessage */
  constructor(status, apiMessage) {
    super(`${status} ${apiMessage}`);
    this.status = status;
    this.apiMessage = apiMessage;
  }
}

/** @param {Response} res */
async function fail(res) {
  let message = res.statusText;
  try {
    const j = await res.json();
    if (j && typeof j.message === "string") message = j.message;
  } catch {}
  return new GitHubError(res.status, message);
}

/**
 * JSON call. Throws GitHubError on a non-2xx reply.
 * @param {string} method
 * @param {string} path
 * @param {unknown} [body]
 * @returns {Promise<any>}
 */
export async function gh(method, path, body) {
  const res = await ghRaw(method, path, body);
  if (!res.ok) throw await fail(res);
  return res.status === 204 ? null : res.json();
}

/** Open pull requests, as GitHub returns them. @param {string} repo */
export async function listPulls(repo) {
  if (await useFixtures()) return fixtures.listPulls(repo);
  return gh("GET", `/repos/${repo}/pulls?state=open&per_page=100`);
}

/** @param {string} repo @param {number} n */
export async function getPull(repo, n) {
  if (await useFixtures()) return fixtures.getPull(repo, n);
  return gh("GET", `/repos/${repo}/pulls/${n}`);
}

/** @param {string} repo @returns {Promise<string>} */
export async function getDefaultBranch(repo) {
  if (await useFixtures()) return fixtures.getDefaultBranch(repo);
  return (await gh("GET", `/repos/${repo}`)).default_branch;
}

/**
 * File text at a ref, or null when it does not exist.
 * @param {string} repo @param {string} path @param {string} ref
 * @returns {Promise<string | null>}
 */
export async function getFile(repo, path, ref) {
  if (await useFixtures()) return fixtures.getFile(repo, path, ref);
  const res = await ghRaw(
    "GET",
    `/repos/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`,
    undefined,
    "application/vnd.github.raw+json",
  );
  if (res.status === 404) return null;
  if (!res.ok) throw await fail(res);
  return res.text();
}

/**
 * Unpack the repository at `sha` into `dir`. The tarball URL redirects to a signed
 * address; fetch drops Authorization on that cross-origin hop and the URL is never logged.
 * @param {string} repo @param {string} sha @param {string} dir
 */
export async function downloadTo(repo, sha, dir) {
  if (await useFixtures()) return fixtures.downloadTo(repo, sha, dir);
  await mkdir(dir, { recursive: true });
  const res = await ghRaw("GET", `/repos/${repo}/tarball/${sha}`, undefined, "application/vnd.github+json");
  if (!res.ok || !res.body) throw await fail(res);
  await new Promise((resolve, reject) => {
    const tar = spawn("tar", ["-xz", "--strip-components=1", "-C", dir], {
      shell: false,
      stdio: ["pipe", "ignore", "pipe"],
      env: { PATH: process.env.PATH ?? "" },
    });
    let stderr = "";
    tar.stderr.on("data", (d) => (stderr = (stderr + d).slice(-2048)));
    tar.on("error", reject);
    tar.on("close", (code) => (code === 0 ? resolve(undefined) : reject(new Error(`tar exited ${code}: ${stderr}`))));
    tar.stdin.on("error", () => {}); // tar closing early is reported by its exit code
    Readable.fromWeb(/** @type {any} */ (res.body)).on("error", reject).pipe(tar.stdin);
  });
}

/**
 * Merge only if the head is still `sha`.
 * @param {string} repo @param {number} n @param {string} sha
 */
export async function merge(repo, n, sha) {
  if (await useFixtures()) return fixtures.merge(repo, n, sha);
  return gh("PUT", `/repos/${repo}/pulls/${n}/merge`, { sha });
}

/**
 * Commit files on top of `baseSha` and point `branch` at the new commit
 * (creating the branch if needed).
 * @param {string} repo
 * @param {string} branch
 * @param {string} baseSha
 * @param {{ path: string, content: string | Buffer, executable?: boolean }[]} files content is sent as base64, so binary files survive
 * @param {string} message
 * @returns {Promise<string>} the new commit sha
 */
export async function commitFiles(repo, branch, baseSha, files, message) {
  if (await useFixtures()) return fixtures.commitFiles(repo, branch, baseSha, files, message);
  const base = await gh("GET", `/repos/${repo}/git/commits/${baseSha}`);
  const tree = [];
  for (const f of files) {
    const bytes = typeof f.content === "string" ? Buffer.from(f.content, "utf8") : f.content;
    const blob = await gh("POST", `/repos/${repo}/git/blobs`, { content: bytes.toString("base64"), encoding: "base64" });
    tree.push({ path: f.path, mode: f.executable ? "100755" : "100644", type: "blob", sha: blob.sha });
  }
  const newTree = await gh("POST", `/repos/${repo}/git/trees`, { base_tree: base.tree.sha, tree });
  const commit = await gh("POST", `/repos/${repo}/git/commits`, { message, tree: newTree.sha, parents: [baseSha] });
  const ref = `heads/${branch.split("/").map(encodeURIComponent).join("/")}`;
  const existing = await ghRaw("GET", `/repos/${repo}/git/ref/${ref}`);
  if (existing.ok) {
    await gh("PATCH", `/repos/${repo}/git/refs/${ref}`, { sha: commit.sha });
  } else if (existing.status === 404) {
    await gh("POST", `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
  } else {
    throw await fail(existing);
  }
  return commit.sha;
}

/**
 * @param {string} repo @param {string} head @param {string} base
 * @param {string} title @param {string} body
 * @returns {Promise<{ number: number }>}
 */
export async function openPull(repo, head, base, title, body) {
  if (await useFixtures()) return fixtures.openPull(repo, head, base, title, body);
  return gh("POST", `/repos/${repo}/pulls`, { title, head, base, body });
}
