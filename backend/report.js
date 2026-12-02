// Turns a lich Report into a Result record and chat lines.

const CUT = 200;

/**
 * @typedef {{ repo: string, number: number, sha: string, pkg: string, old: string, new: string, time?: string }} Meta
 * @typedef {{ input: string, oldAnswer: string, newAnswer: string }} FirstDiff
 * @typedef {{ name: string, detail: string }} FailedCheck
 * @typedef {{
 *   repo: string, number: number, sha: string, pkg: string, old: string, new: string,
 *   matched: number, replayed: number, result: string, firstDiff: FirstDiff | null,
 *   failedChecks: FailedCheck[], time: string
 * }} ResultRecord
 */

/** @param {string} s */
export function cut(s) {
  return s.length > CUT ? `${s.slice(0, CUT)}...` : s;
}

/**
 * Finds an entry of a tagged object value by key. Plain objects are read by property.
 * @param {any} obj
 * @param {string} key
 * @returns {any}
 */
export function entry(obj, key) {
  if (obj === null || typeof obj !== "object") return undefined;
  if (Array.isArray(obj.v)) {
    const found = obj.v.find((/** @type {any} */ e) => e && word(e.key) === key);
    return found ? found.value : undefined;
  }
  return obj[key];
}

/**
 * Renders a Tagged_Value as text.
 * @param {any} tagged
 * @returns {string}
 */
export function render(tagged) {
  if (tagged === undefined) return "undefined";
  if (tagged === null) return "null";
  if (typeof tagged !== "object") return JSON.stringify(tagged);
  switch (tagged.t) {
    case "boolean":
      return String(tagged.v);
    case "null":
      return "null";
    case "undefined":
      return "undefined";
    case "number":
      return String(tagged.v);
    case "bigint":
      return `${tagged.v}n`;
    case "string":
      return JSON.stringify(tagged.v);
    case "array": {
      const items = Array.isArray(tagged.v) ? tagged.v : [];
      return `[${items.map((/** @type {any} */ i) => (i && i.hole === true ? "" : render(i))).join(", ")}]`;
    }
    case "object": {
      const items = Array.isArray(tagged.v) ? tagged.v : [];
      if (items.length === 0) return "{}";
      return `{ ${items.map((/** @type {any} */ e) => `${word(e.key)}: ${render(e.value)}`).join(", ")} }`;
    }
    case "error":
      return `${tagged.name}: ${tagged.message}`;
    case "regexp":
      return `/${tagged.source}/${tagged.flags}`;
    default:
      return `<${tagged.t}>`;
  }
}

/** A string that may be plain or a tagged string. @param {any} x */
function word(x) {
  if (typeof x === "string") return x;
  if (x && typeof x.v === "string") return x.v;
  return "";
}

/** @param {any} x @returns {any[]} */
function items(x) {
  if (Array.isArray(x)) return x;
  if (x && Array.isArray(x.v)) return x.v;
  return [];
}

/**
 * The call name is the member, else the export path, else the package name (a default export).
 * @param {any} input
 * @param {string} pkg
 */
function renderInput(input, pkg) {
  const member = word(entry(input, "member"));
  const head = member || items(entry(input, "exportPath")).map(word).join(".") || pkg;
  const args = items(entry(input, "args")).map((i) => (i && i.hole === true ? "" : render(i)));
  return cut(`${head}(${args.join(", ")})`);
}

/** The answer as full text; cutting happens later, once both answers are known. @param {any} outcome */
function renderAnswer(outcome) {
  const kind = word(entry(outcome, "outcome"));
  if (kind === "returned") return render(entry(outcome, "value"));
  if (kind === "threw") return `throws ${render(entry(outcome, "value"))}`;
  return kind;
}

const CONTEXT = 40;

/**
 * Cuts two answers for chat. When they differ, both start CONTEXT characters before the
 * first character that differs, with "..." in front, so the difference is visible.
 * @param {string} a
 * @param {string} b
 * @returns {[string, string]}
 */
export function cutPair(a, b) {
  if (a === b) return [cut(a), cut(b)];
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const start = Math.max(0, i - CONTEXT);
  const front = start > 0 ? "..." : "";
  return [cut(front + a.slice(start)), cut(front + b.slice(start))];
}

/**
 * @param {any} report
 * @param {Meta} meta
 * @returns {ResultRecord}
 */
export function toRecord(report, meta) {
  const totals = report.totals || {};
  const matched = Number(totals.recordedMatched) || 0;
  const replayed = Number(totals.recordedReplayed) || 0;
  const result = replayed === 0 ? "not checked" : matched === replayed ? "same" : "differs";

  const failure = (report.failures || []).find(
    (/** @type {any} */ f) => f && f.from && typeof f.from === "object" && "soulChecksum" in f.from,
  );
  /** @type {FirstDiff | null} */
  let firstDiff = null;
  if (result === "differs" && failure) {
    const [oldAnswer, newAnswer] = cutPair(renderAnswer(failure.oldOutcome), renderAnswer(failure.newOutcome));
    firstDiff = { input: renderInput(failure.input, meta.pkg), oldAnswer, newAnswer };
  }

  /** @type {FailedCheck[]} */
  const failedChecks = [];
  for (const s of report.safety || []) {
    if (s && s.status !== "pass") {
      failedChecks.push({ name: String(s.name ?? s.check ?? ""), detail: String(s.detail ?? s.message ?? "") });
    }
  }
  for (const a of report.advisories || []) {
    if (a && a.status === "fail") {
      failedChecks.push({ name: String(a.advisoryId), detail: "attack inputs slow" });
    }
  }

  return {
    repo: meta.repo,
    number: meta.number,
    sha: meta.sha,
    pkg: meta.pkg,
    old: meta.old,
    new: meta.new,
    matched,
    replayed,
    result,
    firstDiff,
    failedChecks,
    time: meta.time ?? new Date().toISOString(),
  };
}

/**
 * @param {Meta} meta
 * @param {string} step
 * @returns {ResultRecord}
 */
export function errorRecord(meta, step) {
  return {
    repo: meta.repo,
    number: meta.number,
    sha: meta.sha,
    pkg: meta.pkg,
    old: meta.old,
    new: meta.new,
    matched: 0,
    replayed: 0,
    result: `error: ${step}`,
    firstDiff: null,
    failedChecks: [],
    time: meta.time ?? new Date().toISOString(),
  };
}

/**
 * The result line, then one note line per Failed_Check.
 * @param {ResultRecord} r
 * @returns {string[]}
 */
export function resultLines(r) {
  const prefix = `${r.repo}#${r.number} ${r.pkg} ${r.old} -> ${r.new}: `;
  let text;
  if (r.result === "same") {
    text = `${r.replayed} of ${r.replayed} calls give the same answer`;
  } else if (r.result === "differs") {
    text = `${r.replayed - r.matched} of ${r.replayed} calls differ`;
    if (r.firstDiff) text += `, first: ${r.firstDiff.input}, ${r.firstDiff.oldAnswer}, ${r.firstDiff.newAnswer}`;
  } else if (r.result === "not checked") {
    text = `not checked: no test calls ${r.pkg}`;
  } else {
    text = r.result;
  }
  return [prefix + text, ...r.failedChecks.map((c) => `note: ${c.name}: ${c.detail}`)];
}
