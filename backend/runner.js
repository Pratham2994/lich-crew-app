import { spawn } from "node:child_process";
import { loadConfig } from "./config.js";

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const STDERR_TAIL = 2048;
const SAFE_KEYS = new Set(["PATH", "HOME", "TMPDIR", "LANG"]);

/** A child process step that failed. `step` names the step for the error Result. */
export class StepError extends Error {
  /**
   * @param {string} step
   * @param {string} [detail]
   */
  constructor(step, detail = "") {
    super(detail ? `${step}: ${detail}` : step);
    this.name = "StepError";
    this.step = step;
  }
}

/**
 * The only environment children get. Watched repository tests are untrusted,
 * so GITHUB_TOKEN and every other secret stay out.
 * @returns {Record<string, string>}
 */
export function safeEnv() {
  /** @type {Record<string, string>} */
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (SAFE_KEYS.has(key) || key.startsWith("NODE_") || key.startsWith("npm_config_")) {
      env[key] = value;
    }
  }
  return env;
}

/** @type {string | null} */
let secret = null;

/**
 * Register the GitHub token so `redact` can hide it.
 * @param {string} value
 */
export function setSecret(value) {
  secret = value || null;
}

/**
 * Replace the registered GitHub token (and GITHUB_TOKEN if set) with a marker.
 * @param {unknown} text
 * @returns {string}
 */
export function redact(text) {
  let out = String(text);
  for (const value of [secret, process.env.GITHUB_TOKEN]) {
    if (value) out = out.split(value).join("***");
  }
  return out;
}

/**
 * Write a redacted line to stderr.
 * @param {...unknown} parts
 */
export function log(...parts) {
  console.error(redact(parts.map(String).join(" ")));
}

/**
 * Run a command without a shell and with the Safe_Env.
 * @param {string} step
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ cwd?: string, timeoutMs?: number }} [options]
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
export function run(step, cmd, args, { cwd, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env: safeEnv(),
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    /** @param {() => void} done */
    const finish = (done) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done();
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      if (stderr.length > STDERR_TAIL * 8) stderr = stderr.slice(-STDERR_TAIL * 2);
    });

    child.on("error", (err) => {
      finish(() => {
        log(`[${step}] failed to start: ${err.message}`);
        reject(new StepError(step, "spawn failed"));
      });
    });

    child.on("close", (code) => {
      finish(() => {
        if (!timedOut && code === 0) {
          resolve({ stdout, stderr });
          return;
        }
        log(`[${step}] ${timedOut ? "timed out" : `exit ${code}`}`, stderr.slice(-STDERR_TAIL));
        reject(new StepError(step, timedOut ? "timeout" : `exit ${code}`));
      });
    });
  });
}

/**
 * Run the configured Lich_CLI, for example `npx -y lich-cli@0.1.2`, with extra arguments.
 * @param {string} step
 * @param {string[]} args
 * @param {string} cwd
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
export async function lich(step, args, cwd, options = {}) {
  const { lichCli } = await loadConfig();
  const [cmd, ...prefix] = lichCli;
  if (!cmd) throw new StepError(step, "lichCli is empty");
  return run(step, cmd, [...prefix, ...args], { cwd, ...options });
}
