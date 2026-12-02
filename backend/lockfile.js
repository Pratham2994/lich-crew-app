const MARKER = "node_modules/";

/**
 * Collects every installed version per package name from a lockfile's
 * `packages` map. Nested copies count, so a changed transitive copy shows up.
 * @param {string} text
 * @returns {{ versions: Map<string, Set<string>>, top: Map<string, string> }}
 */
function readVersions(text) {
  const lock = JSON.parse(text);
  const packages = lock && typeof lock.packages === "object" && lock.packages ? lock.packages : {};
  /** @type {Map<string, Set<string>>} */
  const versions = new Map();
  /** @type {Map<string, string>} */
  const top = new Map();
  for (const [key, entry] of Object.entries(packages)) {
    const at = key.lastIndexOf(MARKER);
    if (at === -1 || (at !== 0 && key[at - 1] !== "/")) continue;
    const name = key.slice(at + MARKER.length);
    const version = entry && typeof entry.version === "string" ? entry.version : null;
    if (!name || version === null) continue;
    if (!versions.has(name)) versions.set(name, new Set());
    versions.get(name)?.add(version);
    if (at === 0) top.set(name, version);
  }
  return { versions, top };
}

/**
 * @param {Set<string> | undefined} a
 * @param {Set<string> | undefined} b
 */
function sameSet(a, b) {
  if (!a || !b) return false;
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

/**
 * Finds the one package whose version changed between two lockfiles.
 * Returns null when no name or more than one name differs, or when the
 * changed package has no top-level entry on both sides.
 * @param {string} baseText
 * @param {string} headText
 * @returns {{ pkg: string, old: string, new: string } | null}
 */
export function diffOne(baseText, headText) {
  const base = readVersions(baseText);
  const head = readVersions(headText);
  const names = new Set([...base.versions.keys(), ...head.versions.keys()]);
  /** @type {string[]} */
  const changed = [];
  for (const name of names) {
    if (!sameSet(base.versions.get(name), head.versions.get(name))) changed.push(name);
  }
  if (changed.length !== 1) return null;
  const pkg = changed[0];
  const oldVersion = base.top.get(pkg);
  const newVersion = head.top.get(pkg);
  if (oldVersion === undefined || newVersion === undefined || oldVersion === newVersion) return null;
  return { pkg, old: oldVersion, new: newVersion };
}
