// HTTP server and route table. Every route except /health checks the proxy signature first.
import http from "node:http";
import { verifyProxy } from "./sdk.js";
import { readResults } from "./store.js";
import { handle } from "./commands.js";
import { tick } from "./tick.js";
import { scan } from "./scan.js";
import { log } from "./runner.js";

const DEFAULT_PORT = 8787;
const MAX_BODY_BYTES = 1024 * 1024;

// Each long job holds a flag, so checks never overlap.
let tickBusy = false;
let scanBusy = false;

/**
 * The route path without the query, the gateway's `/api/apps/lich-night-shift`
 * prefix, or a leading `/api`. The signature is checked on the raw `req.url`, not on this.
 * @param {string} url
 * @returns {string}
 */
function routeOf(url) {
  let p = new URL(url, "http://localhost").pathname;
  for (const prefix of ["/api/apps/lich-night-shift", "/api"]) {
    if (p === prefix || p.startsWith(`${prefix}/`)) {
      p = p.slice(prefix.length) || "/";
      break;
    }
  }
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

/**
 * @param {import("node:http").IncomingMessage} req
 * @returns {Promise<string>}
 */
function readBody(req) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    req.on("data", (/** @type {Buffer} */ chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * @param {import("node:http").ServerResponse} res
 * @param {number} status
 * @param {unknown} body
 */
function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}

/**
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 */
async function onRequest(req, res) {
  const method = req.method ?? "GET";
  const route = routeOf(req.url ?? "/");

  if (method === "GET" && route === "/health") return send(res, 200, { ok: true });

  const body = await readBody(req);
  if (!(await verifyProxy(req, body))) return send(res, 401, { error: "unsigned" });

  if (method === "POST" && route === "/tick") {
    if (tickBusy) return send(res, 200, { busy: true });
    tickBusy = true;
    try {
      return send(res, 200, await tick());
    } finally {
      tickBusy = false;
    }
  }

  if (method === "POST" && route === "/scan") {
    if (scanBusy) return send(res, 200, { busy: true });
    scanBusy = true;
    try {
      return send(res, 200, await scan());
    } finally {
      scanBusy = false;
    }
  }

  if (method === "POST" && route === "/command") {
    let text;
    try {
      text = JSON.parse(body || "{}").text;
    } catch {
      return send(res, 400, { error: "invalid json" });
    }
    if (typeof text !== "string") return send(res, 400, { error: "text must be a string" });
    return send(res, 200, { reply: await handle(text) });
  }

  if (method === "GET" && route === "/results") {
    const results = Object.values(await readResults()).sort((a, b) =>
      a.time < b.time ? 1 : a.time > b.time ? -1 : 0,
    );
    return send(res, 200, { results });
  }

  return send(res, 404, { error: "not found" });
}

const server = http.createServer((req, res) => {
  onRequest(req, res).catch((err) => {
    log(`request failed: ${err instanceof Error ? err.message : String(err)}`);
    if (!res.headersSent) send(res, 500, { error: "internal error" });
    else res.end();
  });
});

// The real port variable is confirmed at first install; the manifest says port "auto".
const port = Number(process.env.PORT || process.env.KIROCREW_APP_PORT) || DEFAULT_PORT;
server.listen(port, "127.0.0.1", () => log(`night-shift backend listening on ${port}`));
