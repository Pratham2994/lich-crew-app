// The only file that knows the shape of the Catalogue.
import * as fixtures from "./fixtures.js";

const CATALOGUE_URL = "https://lich-teal.vercel.app/api/catalogue";
const TIMEOUT_MS = 15_000;

/**
 * Returns the checked revivals: items with alive true, keyed by original package name.
 * @param {any} json
 * @returns {Map<string, { revival: string, latestVersion: string }>}
 */
export function parseCatalogue(json) {
  if (!json || json.formatVersion !== 1) {
    throw new Error(
      `unsupported catalogue formatVersion: ${json && json.formatVersion}, expected 1`,
    );
  }
  const items = Array.isArray(json.items) ? json.items : [];
  /** @type {Map<string, { revival: string, latestVersion: string }>} */
  const map = new Map();
  for (const item of items) {
    if (item && item.alive === true) {
      map.set(item.original, { revival: item.revival, latestVersion: item.latestVersion });
    }
  }
  return map;
}

/**
 * Fetches and parses the Catalogue. No token is sent.
 * @returns {Promise<Map<string, { revival: string, latestVersion: string }>>}
 */
export async function fetchCatalogue() {
  if (process.env.NIGHT_SHIFT_FIXTURES) {
    return parseCatalogue(await fixtures.getCatalogue());
  }
  const res = await fetch(CATALOGUE_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`catalogue fetch failed: ${res.status}`);
  return parseCatalogue(await res.json());
}
