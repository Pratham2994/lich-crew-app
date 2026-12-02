// The only file that imports @kirocrew/app-sdk. The host provides it at runtime
// (it is not on npm), so every call falls back to the gateway over HTTP.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const APP = "lich-night-shift";
const MAX_SKEW_SECONDS = 60;

// Unconfirmed paths, to be checked at first install (design decision 24).
const NOTIFY_PATH = "/api/notifications";
const DISPATCH_PATH = "/api/dispatch";

/** @type {Promise<any> | null} */
let sdkPromise = null;

/** Loads the host SDK once. Resolves to `null` when it is not available. */
function loadSdk() {
  sdkPromise ??= (async () => {
    try {
      return await import("@kirocrew/app-sdk");
    } catch {
      return null;
    }
  })();
  return sdkPromise;
}

/**
 * @param {string} name
 * @returns {Promise<((...args: any[]) => any) | null>}
 */
async function sdkFn(name) {
  const mod = await loadSdk();
  const fn = mod?.[name] ?? mod?.default?.[name];
  return typeof fn === "function" ? fn : null;
}

function appsHome() {
  return process.env.KIROCREW_APPS_HOME || path.join(os.homedir(), ".kirocrew", "apps");
}

function gatewayUrl() {
  return `http://localhost:${process.env.KIROCREW_PORT || 5476}`;
}

/** @type {string | null} */
let cachedSecret = null;

/** Reads `.app_secret` from the app's folder. The value is never logged. */
async function appSecret() {
  if (cachedSecret) return cachedSecret;
  const file = path.join(appsHome(), APP, ".app_secret");
  cachedSecret = (await fs.readFile(file, "utf8")).trim();
  return cachedSecret;
}

/** @type {{ token: string, expires: number } | null} */
let cachedToken = null;

/** Exchanges the app secret for a short-lived gateway token. */
async function gatewayToken() {
  if (cachedToken && cachedToken.expires > Date.now()) return cachedToken.token;
  const res = await fetch(`${gatewayUrl()}/api/apps/${APP}/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret: await appSecret() }),
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
  const data = /** @type {any} */ (await res.json());
  const token = String(data.token ?? data.access_token ?? "");
  if (!token) throw new Error("token exchange returned no token");
  // Refresh a minute early; assume 5 minutes when the gateway gives no expiry.
  const seconds = Number(data.expires_in ?? 300);
  cachedToken = { token, expires: Date.now() + Math.max(seconds - 60, 10) * 1000 };
  return token;
}

/**
 * @param {string} method
 * @param {string} apiPath
 * @param {unknown} [body]
 * @returns {Promise<any>}
 */
async function gatewayCall(method, apiPath, body) {
  const res = await fetch(`${gatewayUrl()}${apiPath}`, {
    method,
    headers: {
      authorization: `Bearer ${await gatewayToken()}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${apiPath} failed: ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** @param {string | string[] | undefined} value */
function firstHeader(value) {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Checks the `X-Crew-Proxy` header: `<timestamp>:<hex hmac>`, HMAC-SHA256 over
 * `timestamp:method:/api/path[?query]:sha256(body)`, within 60 seconds.
 * @param {import("node:http").IncomingMessage} req
 * @param {string | Buffer} body the request body, already read
 * @param {string} secret
 */
function checkProxyHeader(req, body, secret) {
  const header = firstHeader(req.headers["x-crew-proxy"]);
  if (!header) return false;
  const colon = header.indexOf(":");
  if (colon < 1) return false;
  const stamp = header.slice(0, colon);
  const given = header.slice(colon + 1);
  if (!/^\d+$/.test(stamp) || !/^[0-9a-f]+$/i.test(given)) return false;

  // Accept seconds or milliseconds.
  const seconds = Number(stamp) > 1e12 ? Number(stamp) / 1000 : Number(stamp);
  if (Math.abs(Date.now() / 1000 - seconds) > MAX_SKEW_SECONDS) return false;

  const bodyHash = crypto.createHash("sha256").update(body).digest("hex");
  const message = `${stamp}:${req.method ?? ""}:${req.url ?? ""}:${bodyHash}`;
  const expected = crypto.createHmac("sha256", secret).update(message).digest();
  const actual = Buffer.from(given, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/**
 * Verifies a request came through the gateway proxy.
 * @param {import("node:http").IncomingMessage} req
 * @param {string | Buffer} body the request body, already read; only the fallback check uses it
 * @returns {Promise<boolean>}
 */
export async function verifyProxy(req, body) {
  const fn = await sdkFn("verifyProxyRequest");
  if (fn) {
    try {
      const result = await fn(req, APP);
      return result === true || result?.valid === true || result?.ok === true;
    } catch {
      return false;
    }
  }
  try {
    return checkProxyHeader(req, body, await appSecret());
  } catch {
    return false;
  }
}

/**
 * Reads the app settings (repos, chatTarget, lichCli).
 * @returns {Promise<Record<string, any>>}
 */
export async function readSettings() {
  const fn = await sdkFn("getAppConfig");
  if (fn) return (await fn(APP)) ?? {};
  return (await gatewayCall("GET", `/api/apps/${APP}/config`)) ?? {};
}

/**
 * Posts a chat message to the configured `chatTarget`.
 * @param {string} text
 */
export async function notify(text) {
  const settings = await readSettings();
  const fn = await sdkFn("sendNotification");
  if (fn) {
    await fn(text, { target: settings.chatTarget });
    return;
  }
  await gatewayCall("POST", NOTIFY_PATH, { target: settings.chatTarget, text });
}

/**
 * Asks the Surgeon agent to write a Shim.
 * @param {string} prompt
 * @returns {Promise<any>}
 */
export async function dispatchSurgeon(prompt) {
  const fn = await sdkFn("dispatchAgent");
  if (fn) return fn("surgeon", prompt);
  return gatewayCall("POST", DISPATCH_PATH, { agent: "surgeon", prompt });
}

/**
 * The app's data folder.
 * @returns {Promise<string>}
 */
export async function dataDir() {
  const fn = await sdkFn("getAppDataDir");
  if (fn) return String(await fn(APP));
  return path.join(appsHome(), APP, "data");
}
