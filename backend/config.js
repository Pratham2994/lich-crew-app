import fs from "node:fs/promises";
import path from "node:path";
import { dataDir, readSettings } from "./sdk.js";

const DEFAULT_LICH_CLI = "npx -y lich-cli@0.1.1";

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function splitWords(value) {
  return String(value ?? "")
    .split(" ")
    .filter(Boolean);
}

/**
 * @typedef {object} Config
 * @property {string[]} repos
 * @property {string} chatTarget
 * @property {string[]} lichCli
 * @property {string} dataDir
 * @property {string | null} fixtures Fixture_Mode folder, or null
 * @property {string[] | null} surgeonCmd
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
  } else {
    settings = await readSettings();
    data = await dataDir();
  }
  const surgeon = process.env.NIGHT_SHIFT_SURGEON_CMD;
  return {
    repos: Array.isArray(settings.repos) ? settings.repos.map(String) : [],
    chatTarget: String(settings.chatTarget ?? ""),
    lichCli: splitWords(settings.lichCli || DEFAULT_LICH_CLI),
    dataDir: data,
    fixtures,
    surgeonCmd: surgeon ? splitWords(surgeon) : null,
  };
}
