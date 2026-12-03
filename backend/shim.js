// Phase 3: ask the Surgeon for a Shim, re-check with it, push it when every call matches.
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { loadConfig } from "./config.js";
import { prepareCopies } from "./check.js";
import { commitFiles, getPull } from "./github.js";
import { cut, cutPair, entry, render } from "./report.js";
import { StepError, lich, log, run } from "./runner.js";
import { latestFor } from "./store.js";

const TRIES = 3;

/**
 * @typedef {{ input: string, oldAnswer: string, newAnswer: string, size: number }} Call
 */

/** @param {any} x */
function word(x) {
  if (typeof x === "string") return x;
  if (x && typeof x.v === "string") return x.v;
  return "";
}

/** @param {any} x @returns {any[]} */
function items(x) {
  if (Array.isArray(x)) return x;
  if (x && Array.isArray(x.v)) return x.v;
  return [];
}

/**
 * Recorded failures of a Report as full-text calls. Input is rendered as in report.js,
 * without the 200 character cut, which happens when the line is posted.
 * @param {any} report
 * @param {string} pkg
 * @returns {Call[]}
 */
function recordedCalls(report, pkg) {
  /** @type {Call[]} */
  const calls = [];
  for (const f of report.failures || []) {
    if (!f || !f.from || typeof f.from !== "object" || !("soulChecksum" in f.from)) continue;
    const member = word(entry(f.input, "member"));
    const head = member || items(entry(f.input, "exportPath")).map(word).join(".") || pkg;
    const args = items(entry(f.input, "args")).map((i) => (i && i.hole === true ? "" : render(i)));
    calls.push({
      input: `${head}(${args.join(", ")})`,
      oldAnswer: answer(f.oldOutcome),
      newAnswer: answer(f.newOutcome),
      size: JSON.stringify(f.input).length,
    });
  }
  return calls;
}

/** @param {any} outcome */
function answer(outcome) {
  const kind = word(entry(outcome, "outcome"));
  if (kind === "returned") return render(entry(outcome, "value"));
  if (kind === "threw") return `throws ${render(entry(outcome, "value"))}`;
  return kind;
}

/**
 * Runs `lich check` against `newDir` in the base copy and reads the Report. The exit code
 * is ignored, as in check.js, and an old Report is removed first so it cannot be read twice.
 * @param {string} base
 * @param {string} pkg
 * @param {string} newDir
 * @returns {Promise<any>}
 */
async function recheck(base, pkg, newDir) {
  const reportPath = join(base, ".lich", "reports", `${pkg}.json`);
  await rm(reportPath, { force: true });
  try {
    await lich("check", ["check", pkg, "--new", newDir, "--json"], base);
  } catch (err) {
    if (!(err instanceof StepError)) throw err;
    try {
      await readFile(reportPath);
    } catch {
      throw err;
    }
  }
  try {
    return JSON.parse(await readFile(reportPath, "utf8"));
  } catch {
    throw new StepError("report");
  }
}

/**
 * npm refuses an override that conflicts with a direct dependency, so a direct dependency
 * points at the Shim itself and the override refers to it with `$<pkg>`.
 * @param {any} original the head's package.json before any change
 * @param {string} pkg
 */
function shimPackageJson(original, pkg) {
  const out = structuredClone(original);
  const target = `file:./.lich/shims/${pkg}`;
  const section = ["dependencies", "devDependencies"].find((s) => out[s] && typeof out[s][pkg] === "string");
  if (section) {
    out[section][pkg] = target;
    out.overrides = { ...out.overrides, [pkg]: `$${pkg}` };
  } else {
    out.overrides = { ...out.overrides, [pkg]: target };
  }
  return out;
}

/**
 * Lich copies the --new folder into its own work folder and installs only the dependencies
 * that folder's package.json declares, so the Shim declares the dependencies of the real copy.
 * @param {string} shimDir
 * @param {string} pkg
 */
async function addRealDependencies(shimDir, pkg) {
  try {
    const shimFile = join(shimDir, "package.json");
    const shimJson = JSON.parse(await readFile(shimFile, "utf8"));
    const realJson = JSON.parse(await readFile(join(shimDir, "real", "package.json"), "utf8"));
    shimJson.dependencies = { ...realJson.dependencies, ...shimJson.dependencies };
    await writeFile(shimFile, `${JSON.stringify(shimJson, null, 2)}\n`);
  } catch {
    log(`[shim] ${pkg}: the Surgeon did not leave a readable package.json`);
    throw new StepError("surgeon", "no shim package.json");
  }
}

/**
 * @param {string} pkg
 * @param {string} oldVersion
 * @param {string} newVersion
 * @param {Call[]} calls
 */
function specText(pkg, oldVersion, newVersion, calls) {
  const list = calls
    .map((c, i) => `${i + 1}. input: ${c.input}\n   old answer: ${c.oldAnswer}\n   new answer: ${c.newAnswer}`)
    .join("\n");
  return [
    `# Shim spec for ${pkg}`,
    "",
    `${pkg} ${oldVersion} -> ${newVersion}. The calls below give a different answer in ${newVersion}.`,
    "",
    "Write two files and nothing else:",
    `- .lich/shims/${pkg}/package.json: name "${pkg}", version "${newVersion}", main "index.js".`,
    `- .lich/shims/${pkg}/index.js: a CommonJS module with the same exports as ${pkg}. It gives the old answer for the calls below and the new version's answer for every other call.`,
    "",
    `A copy of the new version is already in .lich/shims/${pkg}/real/. Use require("./real") in index.js. Do not require "${pkg}" and do not edit real/. The backend adds the dependencies of real/ to package.json.`,
    "",
    "Calls that differ:",
    list,
    "",
  ].join("\n");
}

/**
 * Every file under a folder, as paths relative to `root` with forward slashes.
 * @param {string} dir
 * @param {string} root
 * @returns {Promise<string[]>}
 */
async function listFiles(dir, root) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(full, root)));
    else if (e.isFile()) out.push(relative(root, full).split(sep).join("/"));
  }
  return out;
}

/**
 * @param {string} repo
 * @param {number} n
 * @returns {Promise<string>} the reply
 */
export async function shim(repo, n) {
  const ref = `${repo}#${n}`;
  const config = await loadConfig();
  if (config.surgeonCmd.length === 0) {
    return "shim needs the surgeonCmd setting: Crew 0.14 has no app route to start an agent";
  }
  const result = await latestFor(repo, n);
  if (!result) return `no result for ${ref}`;
  if (result.result !== "differs") return `not shimming ${ref}: result is ${result.result}`;

  const pull = await getPull(repo, n);
  const headSha = String(pull.head.sha);
  if (result.sha !== headSha) {
    return `not shimming ${ref}: head changed from ${result.sha.slice(0, 7)} to ${headSha.slice(0, 7)}`;
  }
  const branch = String(pull.head.ref);
  const { pkg } = result;
  const input = { repo, n, baseSha: String(pull.base.sha), headSha, pkg };

  try {
    const copies = await prepareCopies(input);
    try {
      return await loop(copies, input, branch, result);
    } finally {
      await copies.cleanup();
    }
  } catch (err) {
    if (err instanceof StepError) return `shim failed for ${ref}: ${err.step}`;
    throw err;
  }
}

/**
 * @param {{ base: string, head: string }} copies
 * @param {{ repo: string, n: number, headSha: string, pkg: string }} input
 * @param {string} branch
 * @param {Record<string, any>} result
 */
async function loop({ base, head }, { repo, n, headSha, pkg }, branch, result) {
  const { old: oldVersion, new: newVersion } = result;
  const ref = `${repo}#${n}`;
  const config = await loadConfig();
  const packageFile = join(head, "package.json");
  const original = JSON.parse(await readFile(packageFile, "utf8"));
  const shimDir = join(head, ".lich", "shims", pkg);
  const specPath = join(head, ".lich", "shim-spec.md");

  // node_modules/<pkg> turns into a link to the Shim after the first install, so keep the real files now.
  const realSource = join(head, ".lich", "real-src");
  await rm(realSource, { recursive: true, force: true });
  await cp(join(head, "node_modules", pkg), realSource, {
    recursive: true,
    dereference: true,
    filter: (src) => src.split(sep).pop() !== "node_modules",
  });

  await lich("record", ["record", pkg], base);
  let report = await recheck(base, pkg, join(head, "node_modules", pkg));
  let calls = recordedCalls(report, pkg);

  for (let attempt = 1; attempt <= TRIES; attempt++) {
    const spec = specText(pkg, oldVersion, newVersion, calls);
    await rm(shimDir, { recursive: true, force: true });
    await mkdir(shimDir, { recursive: true });
    await cp(realSource, join(shimDir, "real"), { recursive: true });
    await writeFile(specPath, spec);

    const [cmd, ...prefix] = config.surgeonCmd;
    await run("surgeon", cmd, [...prefix, specPath], { cwd: head });

    await addRealDependencies(shimDir, pkg);
    await writeFile(packageFile, `${JSON.stringify(shimPackageJson(original, pkg), null, 2)}\n`);
    await run("npm install", "npm", ["install", "--ignore-scripts"], { cwd: head });

    report = await recheck(base, pkg, shimDir);
    const totals = report.totals || {};
    const replayed = Number(totals.recordedReplayed) || 0;
    const matched = Number(totals.recordedMatched) || 0;
    if (replayed > 0 && matched === replayed) {
      const shimFiles = await listFiles(shimDir, shimDir);
      const files = [];
      for (const path of [...shimFiles.map((f) => `.lich/shims/${pkg}/${f}`), "package.json", "package-lock.json"]) {
        // Read bytes, not text: real/ may hold binary files. Keep the executable bit.
        const full = join(head, path);
        files.push({ path, content: await readFile(full), executable: ((await stat(full)).mode & 0o111) !== 0 });
      }
      await commitFiles(repo, branch, headSha, files, `Add ${pkg} shim`);
      return `${ref} ${pkg}: shim gives the same answer on ${replayed} of ${replayed} calls, pushed to ${branch}. Dependabot will no longer rebase this pull request.`;
    }
    calls = recordedCalls(report, pkg);
    log(`[shim] ${ref} try ${attempt}: ${calls.length} calls still differ`);
  }

  if (calls.length === 0) return `${ref} ${pkg}: shim still differs after ${TRIES} tries`;
  const worst = calls.reduce((a, b) => (b.size < a.size ? b : a));
  const [oldAnswer, newAnswer] = cutPair(worst.oldAnswer, worst.newAnswer);
  return `${ref} ${pkg}: shim still differs after ${TRIES} tries: ${cut(worst.input)}, ${oldAnswer}, ${newAnswer}`;
}
