import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { dataDir, readSettings } from "./gateway.js";

const DEFAULT_LICH_CLI = "npx -y lich-cli@0.1.2";
const DEFAULT_TOKEN_FILE = "~/.config/lich-night-shift/github-token";

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function splitWords(value) {
  return String(value ?? "")
    .split(" ")
    .filter(Boolean);
}

/** @param {string} file */
function expandHome(file) {
  if (file === "~") return os.homedir();
  return file.startsWith("~/") ? path.join(os.homedir(), file.slice(2)) : file;
}

/**
 * Reads the settings file. A missing file means defaults.
 * @param {string} file
 * @returns {Promise<Record<string, any>>}
 */
async function readConfigFile(file) {
  let text;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === "ENOENT") return {};
    throw err;
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("expected a JSON object");
    }
    return parsed;
  } catch (err) {
    throw new Error(`settings file ${file} is not valid JSON: ${/** @type {Error} */ (err).message}`);
  }
}

/**
 * @typedef {object} Config
 * @property {string[]} repos
 * @property {string[]} lichCli
 * @property {string} tokenFile
 * @property {string[]} surgeonCmd empty when no Surgeon_Cmd is set
 * @property {string} dataDir
 * @property {string | null} fixtures Fixture_Mode folder, or null
 */

/**
 * Loads settings. With NIGHT_SHIFT_FIXTURES=<dir>, settings come from
 * `<dir>/settings.json` and the data folder is `<dir>/data`.
 * @returns {Promise<Config>}
 */
export async function loadConfig() {
  const fixtures = process.env.NIGHT_SHIFT_FIXTURES || null;
  /** @type {Record<string, any>} */
  let settings;
  let data;
  if (fixtures) {
    settings = JSON.parse(await fs.readFile(path.join(fixtures, "settings.json"), "utf8"));
    data = path.join(fixtures, "data");
  } else if (process.env.KIROCREW_PROXY_SECRET) {
    settings = await readSettings();
    data = dataDir();
  } else {
    // The MCP server has no app token, so it reads the config file in the data folder.
    data = dataDir();
    settings = await readConfigFile(path.join(data, "config.json"));
  }
  return {
    repos: Array.isArray(settings.repos) ? settings.repos.map(String) : [],
    lichCli: splitWords(settings.lichCli || DEFAULT_LICH_CLI),
    tokenFile: expandHome(String(settings.tokenFile || DEFAULT_TOKEN_FILE)),
    surgeonCmd: splitWords(process.env.NIGHT_SHIFT_SURGEON_CMD || settings.surgeonCmd),
    dataDir: data,
    fixtures,
  };
}
