// Shared setup for the end-to-end tests: copy the fixture, start the real backend, sign requests.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = path.join(ROOT, "test", "fixtures", "night-shift");
const SERVER = path.join(ROOT, "backend", "server.js");

export const TEST_SECRET = "night-shift-test-secret";

/**
 * Builds the X-KiroCrew-Proxy header the same way backend/gateway.js checks it:
 * `<seconds>:<hex hmac-sha256 over seconds:method:path-and-query:sha256(body)>`.
 * @param {string} method
 * @param {string} urlPath path as sent, with any query
 * @param {string} body
 * @param {string} secret
 */
export function sign(method, urlPath, body, secret) {
  const stamp = String(Math.floor(Date.now() / 1000));
  const bodyHash = crypto.createHash("sha256").update(body).digest("hex");
  const mac = crypto.createHmac("sha256", secret).update(`${stamp}:${method}:${urlPath}:${bodyHash}`).digest("hex");
  return `${stamp}:${mac}`;
}

/** @returns {Promise<number>} */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = /** @type {net.AddressInfo} */ (s.address());
      s.close(() => resolve(port));
    });
  });
}

/**
 * @typedef {object} Backend
 * @property {string} dir fixture copy
 * @property {(method: string, urlPath: string, body?: string, signed?: boolean, secret?: string) => Promise<{ status: number, json: any }>} request
 * @property {() => Promise<string[]>} posts text of every `post` line in outbox.jsonl
 * @property {() => Promise<any[]>} outbox every outbox.jsonl line
 * @property {() => Promise<void>} stop stops the server and deletes the temp folders
 */

/**
 * Copies the fixture to a temp folder and starts backend/server.js in Fixture_Mode.
 * Paths passed to `request` are the full path, for example `/api/tick`.
 * @param {Record<string, string>} [extraEnv]
 * @returns {Promise<Backend>}
 */
export async function startBackend(extraEnv = {}) {
  const lichCli = process.env.NIGHT_SHIFT_LICH_CLI;
  if (!lichCli) throw new Error("NIGHT_SHIFT_LICH_CLI is not set");

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-e2e-"));
  const dir = path.join(tmp, "fixture");
  const crewHome = path.join(tmp, "crew");
  await fs.cp(FIXTURE, dir, { recursive: true });
  const settingsFile = path.join(dir, "settings.json");
  const settings = JSON.parse(await fs.readFile(settingsFile, "utf8"));
  settings.lichCli = lichCli;
  await fs.writeFile(settingsFile, JSON.stringify(settings, null, 2));
  await fs.mkdir(crewHome, { recursive: true });

  const port = await freePort();
  // Under `node --test` this variable makes the fixture's own `node --test` run skip every file as "recursive".
  // The surgeon command and the gateway settings never leak in from the test environment.
  const {
    NODE_TEST_CONTEXT: _context,
    NIGHT_SHIFT_SURGEON_CMD: _surgeon,
    KIROCREW_GATEWAY_ORIGIN: _origin,
    ...inherited
  } = process.env;
  const child = spawn(process.execPath, [SERVER], {
    env: {
      ...inherited,
      NIGHT_SHIFT_FIXTURES: dir,
      KIROCREW_PROXY_SECRET: TEST_SECRET,
      KIROCREW_HOME: crewHome,
      PORT: String(port),
      ...extraEnv,
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  let exited = false;
  child.on("exit", () => {
    exited = true;
  });

  const stop = async () => {
    if (!exited) {
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        child.on("exit", resolve);
        setTimeout(resolve, 5000).unref();
      });
    }
    await fs.rm(tmp, { recursive: true, force: true });
  };

  /** @type {Backend["request"]} */
  const request = async (method, urlPath, body = "", signed = true, secret = TEST_SECRET) => {
    /** @type {Record<string, string>} */
    const headers = { "content-type": "application/json" };
    if (signed) headers["x-kirocrew-proxy"] = sign(method, urlPath, body, secret);
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers,
      body: method === "GET" ? undefined : body,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };

  try {
    const deadline = Date.now() + 15000;
    for (;;) {
      if (exited) throw new Error("backend exited before it was ready");
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.ok) break;
      } catch {
        // not listening yet
      }
      if (Date.now() > deadline) throw new Error("backend did not become ready in 15 seconds");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  } catch (err) {
    await stop();
    throw err;
  }

  const outbox = async () => {
    try {
      const text = await fs.readFile(path.join(dir, "outbox.jsonl"), "utf8");
      return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
    } catch (err) {
      if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") return [];
      throw err;
    }
  };
  const posts = async () => (await outbox()).filter((l) => l.type === "post").map((l) => String(l.text));

  return { dir, request, posts, outbox, stop };
}
