// The only file that talks to the Crew gateway. It uses fetch and node: modules only.
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";

const APP = "lich-night-shift";
const MAX_SKEW_SECONDS = 60;
const RENEW_MARGIN_SECONDS = 60;

function origin() {
  return (process.env.KIROCREW_GATEWAY_ORIGIN || "").replace(/\/+$/, "");
}

/** @param {string | string[] | undefined} value */
function firstHeader(value) {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Checks the `X-KiroCrew-Proxy` header: `<ts>:<hex hmac>`, HMAC-SHA256 with
 * KIROCREW_PROXY_SECRET over `<ts>:<method>:<target>:<sha256 hex of body>`.
 * `<ts>` is in seconds and must be within 60 s of now.
 * @param {import("node:http").IncomingMessage} req
 * @param {string | Buffer} body the request body, already read
 * @returns {boolean}
 */
export function verifyProxy(req, body) {
  const secret = process.env.KIROCREW_PROXY_SECRET;
  if (!secret) return false;
  const header = firstHeader(req.headers["x-kirocrew-proxy"]);
  if (!header) return false;
  const colon = header.indexOf(":");
  if (colon < 1) return false;
  const stamp = header.slice(0, colon);
  const given = header.slice(colon + 1);
  if (!/^\d+$/.test(stamp) || !/^[0-9a-f]+$/i.test(given) || given.length % 2 !== 0) return false;
  if (Math.abs(Date.now() / 1000 - Number(stamp)) > MAX_SKEW_SECONDS) return false;

  const bodyHash = crypto.createHash("sha256").update(body).digest("hex");
  const message = `${stamp}:${req.method ?? ""}:${req.url ?? ""}:${bodyHash}`;
  const expected = crypto.createHmac("sha256", secret).update(message).digest();
  const actual = Buffer.from(given, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** @type {{ token: string, expires: number } | null} */
let cached = null;

/**
 * Exchanges the app secret for a short-lived token, cached until a minute before expiry.
 * @returns {Promise<string>}
 */
export async function getToken() {
  if (cached && cached.expires > Date.now()) return cached.token;
  const res = await fetch(`${origin()}/api/apps/${APP}/token`, {
    method: "POST",
    headers: { "X-App-Secret": process.env.KIROCREW_PROXY_SECRET || "" },
  });
  if (!res.ok) throw new Error(`token request failed: ${res.status}`);
  const data = /** @type {any} */ (await res.json());
  const token = String(data?.token ?? "");
  if (!token) throw new Error("token reply had no token");
  const seconds = Number(data.expires_in) || 0;
  cached = { token, expires: Date.now() + Math.max(seconds - RENEW_MARGIN_SECONDS, 0) * 1000 };
  return token;
}

/**
 * @param {string} method
 * @param {string} apiPath
 * @param {unknown} [body]
 * @returns {Promise<any>}
 */
async function call(method, apiPath, body) {
  const url = `${origin()}${apiPath}?token=${encodeURIComponent(await getToken())}`;
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${apiPath} failed: ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/**
 * Reads the app settings (repos, lichCli, tokenFile, surgeonCmd).
 * @returns {Promise<Record<string, any>>}
 */
export async function readSettings() {
  return (await call("GET", `/api/apps/${APP}/config`)) ?? {};
}

/**
 * Pushes a notification on the `results` channel.
 * @param {string} title
 * @param {string} body
 */
export async function notify(title, body) {
  // Without the secret no app token can be fetched, so there is nothing to post to.
  if (!process.env.KIROCREW_PROXY_SECRET) return;
  await call("POST", "/api/notifications/push", { channel: "results", title, body });
}

/**
 * The app's data folder.
 * @returns {string}
 */
export function dataDir() {
  const home = process.env.KIROCREW_HOME || path.join(os.homedir(), ".kiro", "crew");
  return path.join(home, "apps", APP, "data");
}
