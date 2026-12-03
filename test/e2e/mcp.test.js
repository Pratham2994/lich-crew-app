// MCP end-to-end: real stdio server, real lich-cli, fixture repo acme/demo, no proxy secret.
import { spawn } from "node:child_process";
import assert from "node:assert";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = path.join(ROOT, "test", "fixtures", "night-shift");
const MCP = path.join(ROOT, "mcp", "server.js");

test("the MCP server runs tick and status, refuses long text and exits 0 when stdin closes", async () => {
  const lichCli = process.env.NIGHT_SHIFT_LICH_CLI;
  if (!lichCli) throw new Error("NIGHT_SHIFT_LICH_CLI is not set");

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-mcp-"));
  const dir = path.join(tmp, "fixture");
  const crewHome = path.join(tmp, "crew");
  /** @type {import("node:child_process").ChildProcess | undefined} */
  let child;
  try {
    await fs.cp(FIXTURE, dir, { recursive: true });
    const settingsFile = path.join(dir, "settings.json");
    const settings = JSON.parse(await fs.readFile(settingsFile, "utf8"));
    settings.lichCli = lichCli;
    await fs.writeFile(settingsFile, JSON.stringify(settings, null, 2));
    await fs.mkdir(crewHome, { recursive: true });

    const {
      NODE_TEST_CONTEXT: _context,
      NIGHT_SHIFT_SURGEON_CMD: _surgeon,
      KIROCREW_PROXY_SECRET: _secret,
      KIROCREW_GATEWAY_ORIGIN: _origin,
      ...inherited
    } = process.env;
    const proc = spawn(process.execPath, [MCP], {
      env: { ...inherited, NIGHT_SHIFT_FIXTURES: dir, KIROCREW_HOME: crewHome },
      stdio: ["pipe", "pipe", "inherit"],
    });
    child = proc;
    const exit = new Promise((resolve) => proc.on("exit", (code) => resolve(code)));

    /** @type {string[]} */
    const lines = [];
    /** @type {((line: string) => void)[]} */
    const waiting = [];
    let buffer = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      buffer += chunk;
      let i;
      while ((i = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        lines.push(line);
        const next = waiting.shift();
        if (next) next(line);
      }
    });

    /** @param {object} msg */
    const send = (msg) => proc.stdin.write(`${JSON.stringify(msg)}\n`);
    const reply = () =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no reply in 120 seconds")), 120000);
        /** @param {string} line */
        const take = (line) => {
          clearTimeout(timer);
          resolve(JSON.parse(line));
        };
        const queued = lines.length > seen ? lines[seen] : null;
        if (queued !== null) take(queued);
        else waiting.push(take);
        seen += 1;
      });
    let seen = 0;
    /** @param {number} id @param {string} text */
    const call = async (id, text) => {
      send({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "night_shift_command", arguments: { text } } });
      return reply();
    };

    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
    const init = await reply();
    assert.strictEqual(init.result.protocolVersion, "2025-03-26");
    assert.strictEqual(init.result.serverInfo.name, "night-shift");

    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const list = await reply();
    assert.strictEqual(list.id, 2);
    assert.strictEqual(list.result.tools.length, 1);
    assert.strictEqual(list.result.tools[0].name, "night_shift_command");
    assert.strictEqual(JSON.stringify(list.result.tools[0].inputSchema.required), '["text"]');
    assert.strictEqual(list.result.tools[0].inputSchema.properties.text.maxLength, 200);

    const tick = await call(3, "tick");
    assert.strictEqual(tick.result.isError, false);
    assert.strictEqual(tick.result.content[0].text, "checked 2, skipped 0");

    const status = await call(4, "status");
    assert.strictEqual(status.result.isError, false);
    assert.strictEqual(
      status.result.content[0].text,
      "acme/demo#1 url-regex 5.0.0 -> 5.0.1: same (10 of 10)\nacme/demo#2 url-regex 5.0.0 -> 5.0.2: differs (8 of 10)",
    );

    const long = await call(5, "x".repeat(201));
    assert.strictEqual(long.result.isError, true);

    proc.stdin.end();
    assert.strictEqual(await exit, 0);

    // Stdout carries protocol only: every line must be JSON.
    assert.strictEqual(lines.length, 5);
    for (const line of lines) JSON.parse(line);
    assert.strictEqual(buffer, "");
  } finally {
    if (child && child.exitCode === null) child.kill("SIGKILL");
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
