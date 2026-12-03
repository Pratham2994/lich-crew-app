import assert from "node:assert";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { test } from "node:test";
import { handle } from "../../backend/commands.js";
import { shim } from "../../backend/shim.js";
import { putResult, readResults } from "../../backend/store.js";
import { tick } from "../../backend/tick.js";

const REPO = "sample/project";
const PREFIX = "sample/project#1 sample-dependency 1.0.0 -> 1.1.0: ";
const START = Date.parse("2026-12-03T00:00:00Z");
const HOUR = 60 * 60 * 1000;

/** @param {import("node:test").TestContext} t */
async function fixture(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), "night-shift-retry-"));
  const previous = {
    NIGHT_SHIFT_FIXTURES: process.env.NIGHT_SHIFT_FIXTURES,
    NIGHT_SHIFT_SURGEON_CMD: process.env.NIGHT_SHIFT_SURGEON_CMD,
    PATH: process.env.PATH,
  };
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.rm(dir, { recursive: true, force: true });
  });
  const bin = join(dir, "bin");
  const calls = join(dir, "npm.jsonl");
  const failInstall = join(dir, "fail-install");
  const cli = join(bin, "lich.cjs");
  const surgeon = join(bin, "surgeon.cjs");

  await fs.mkdir(bin);
  process.env.NIGHT_SHIFT_FIXTURES = dir;
  process.env.NIGHT_SHIFT_SURGEON_CMD = "";
  process.env.PATH = [bin, previous.PATH].filter(Boolean).join(delimiter);
  await fs.writeFile(join(dir, "settings.json"), JSON.stringify({
    repos: [REPO],
    lichCli: process.execPath + " " + cli,
    surgeonCmd: process.execPath + " " + surgeon,
  }));
  await fs.writeFile(join(dir, "prs.json"), JSON.stringify({
    [REPO]: {
      defaultBranch: "main",
      pulls: [{ number: 1, user: "dependabot[bot]", branch: "upgrade", baseSha: "base", headSha: "head", headDir: "head" }],
    },
  }));
  for (const [folder, version] of [["base", "1.0.0"], ["head", "1.1.0"]]) {
    const project = join(dir, folder);
    await fs.mkdir(project);
    await fs.writeFile(join(project, "package.json"), JSON.stringify({ dependencies: { "sample-dependency": version } }));
    await fs.writeFile(join(project, "package-lock.json"), JSON.stringify({
      packages: { "node_modules/sample-dependency": { version } },
    }));
  }
  await fs.writeFile(join(bin, "npm"), [
    "#!/usr/bin/env node",
    "const fs = require('node:fs');",
    "const { basename } = require('node:path');",
    "const copy = basename(process.cwd()).startsWith('night-shift-head-') ? 'head' : 'base';",
    "fs.appendFileSync(" + JSON.stringify(calls) + ", JSON.stringify([copy, ...process.argv.slice(2)]) + '\\n');",
    "if (copy === 'head' && fs.existsSync(" + JSON.stringify(failInstall) + ")) process.exit(1);",
    "fs.mkdirSync('node_modules/sample-dependency', { recursive: true });",
    "fs.writeFileSync('node_modules/sample-dependency/package.json', '{\"name\":\"sample-dependency\",\"version\":\"1.1.0\"}');",
  ].join("\n"), { mode: 0o755 });
  await fs.writeFile(cli, [
    "const fs = require('node:fs');",
    "if (process.argv[2] !== 'check') process.exit(0);",
    "fs.mkdirSync('.lich/reports', { recursive: true });",
    "fs.writeFileSync('.lich/reports/sample-dependency.json', '{\"totals\":{\"recordedReplayed\":1,\"recordedMatched\":1}}');",
  ].join("\n"));
  await fs.writeFile(surgeon, [
    "const fs = require('node:fs');",
    "fs.writeFileSync('.lich/shims/sample-dependency/package.json', '{\"name\":\"sample-dependency\",\"version\":\"1.1.0\"}');",
  ].join("\n"));
  return { dir, calls, failInstall };
}

test("download and install errors retry on the same head without overlapping or repeating a notice", async (t) => {
  const { dir, failInstall } = await fixture(t);
  t.mock.timers.enable({ apis: ["Date"], now: START });
  await fs.writeFile(failInstall, "");
  const copy = fs.cp.bind(fs);
  let headCopies = 0;
  let started = () => {};
  let resume = () => {};
  /** @type {Promise<void>} */
  const copyStarted = new Promise((resolve) => { started = resolve; });
  /** @type {Promise<void>} */
  const copyGate = new Promise((resolve) => { resume = resolve; });
  /** @type {typeof fs.cp} */
  const copyWithFailure = async (source, ...args) => {
    if (basename(String(source)) === "head") {
      headCopies++;
      if (headCopies === 1) throw new Error("temporary fixture download failure");
      if (headCopies === 2) {
        started();
        await copyGate;
      }
    }
    return copy(source, ...args);
  };
  t.mock.method(fs, "cp", copyWithFailure);

  assert.strictEqual(JSON.stringify(await tick()), '{"checked":1,"skipped":0}');
  assert.strictEqual((await readResults())["sample/project#1@head"].result, "error: download");
  t.mock.timers.setTime(START + HOUR - 1);
  assert.strictEqual(await handle("check now"), "checked 0, skipped 1");
  assert.strictEqual(headCopies, 1);

  t.mock.timers.setTime(START + HOUR);
  const running = tick();
  await Promise.race([copyStarted, running]);
  try {
    assert.strictEqual(headCopies, 2);
    assert.strictEqual(await handle("check now"), "a check is already running");
  } finally {
    resume();
  }
  assert.strictEqual(JSON.stringify(await running), '{"checked":1,"skipped":0}');
  assert.strictEqual((await readResults())["sample/project#1@head"].result, "error: npm ci head");

  t.mock.timers.setTime(START + 2 * HOUR);
  assert.strictEqual(JSON.stringify(await tick()), '{"checked":1,"skipped":0}');
  assert.strictEqual((await readResults())["sample/project#1@head"].time, "2026-12-03T02:00:00.000Z");
  await fs.unlink(failInstall);
  t.mock.timers.setTime(START + 3 * HOUR);
  assert.strictEqual(JSON.stringify(await tick()), '{"checked":1,"skipped":0}');
  assert.strictEqual((await readResults())["sample/project#1@head"].result, "same");
  t.mock.timers.setTime(START + 4 * HOUR);
  assert.strictEqual(JSON.stringify(await tick()), '{"checked":0,"skipped":1}');
  assert.strictEqual(headCopies, 4);

  const outbox = await fs.readFile(join(dir, "outbox.jsonl"), "utf8");
  const posts = outbox.trim().split("\n").map((line) => JSON.parse(line).text);
  assert.strictEqual(JSON.stringify(posts), JSON.stringify([
    PREFIX + "error: download",
    PREFIX + "error: npm ci head",
    PREFIX + "1 of 1 calls give the same answer",
  ]));
});

test("shim check disables lifecycle scripts for both head installs", async (t) => {
  const { calls } = await fixture(t);
  await putResult({
    repo: REPO, number: 1, sha: "head", pkg: "sample-dependency", old: "1.0.0", new: "1.1.0",
    result: "differs", time: "2026-12-03T00:00:00.000Z",
  });
  const reply = await shim(REPO, 1);
  assert.strictEqual(reply.startsWith(REPO + "#1 sample-dependency: shim gives the same answer on 1 of 1 calls"), true);
  assert.strictEqual((await fs.readFile(calls, "utf8")).trim(), [
    '["base","ci"]',
    '["head","ci","--ignore-scripts"]',
    '["head","install","--ignore-scripts"]',
  ].join("\n"));
});
