# Design Document: Lich Night Shift

## Overview

Night Shift is a Crew App with a plain Node backend, one chat skill, four agents, two crons and one UI page. All real work happens in the backend, so it runs end to end in Fixture_Mode with no agent.

The backend uses `node:` modules, the global `fetch` and `@kirocrew/app-sdk`, which only `backend/sdk.js` imports. 

## Architecture

Agents and the UI page call the backend routes below.

## File layout

```
app.json                      manifest: settings, agents, skill, crons, permissions, dependencies.commands
package.json                  "type": "module", engines.node ">=22.12", scripts, devDependencies only
tsconfig.json                 allowJs, checkJs, strict, noEmit
types/kirocrew-app-sdk.d.ts   local types for the host-provided SDK
backend/
  sdk.js                      the only @kirocrew/app-sdk import
  server.js                   HTTP server, verifyProxy, route table
  config.js                   settings via readSettings, env, Fixture_Mode switch
  github.js                   GitHub client (pulls, contents, tarball, merge, Git Data API)
  chat.js                     post(text): notify, or the Outbox
  fixtures.js                 Fixture_Mode stand-ins for github.js and the Catalogue; Outbox writer
  runner.js                   child process runner, Safe_Env, Lich_CLI splitting
  lockfile.js                 one-package lockfile diff
  check.js                    one upgrade check: download, install, record, check, read Report
  report.js                   Report to Result record, Tagged_Value rendering, message lines
  store.js                    results.json and scan-last.json, atomic writes
  tick.js                     phase 1 loop over Watched_Repos
  commands.js                 status, why, merge, confirm state
  scan.js                     phase 2 nightly Scan (reads `data.dead`), death notices
  catalogue.js                Catalogue parser (the only file that knows its shape)
  revive.js                   phase 2 revival pull requests
  shim.js                     phase 3 Shim loop, dispatchSurgeon or NIGHT_SHIFT_SURGEON_CMD
skills/night-shift/SKILL.md   frontmatter name, description, triggers, always; command list and route
agents/coroner.json           name, model, description, prompt, tools
agents/medium.json
agents/inspector.json
agents/surgeon.json
ui/src/index.jsx              results page source
ui/dist/index.mjs             committed build output from the Crew UI build
scripts/check-syntax.js       runs node --check on every source file
test/e2e/helpers.js           start backend in Fixture_Mode, test secret, sign requests, read Outbox
test/e2e/phase1.test.js
test/e2e/phase2.test.js
test/e2e/phase3.test.js
test/fixtures/night-shift/
  settings.json               repos, chatTarget, lichCli (overwritten by the test)
  prs.json
  catalogue.json              { "formatVersion": 1, "items": [] }
  base/                       package.json, package-lock.json, test/url.test.js
  head-same/                  same, with vendor/url-regex-5.0.1.tgz
  head-bad/                   same, with vendor/url-regex-5.0.2.tgz
  surgeon.js                  stand-in Surgeon for NIGHT_SHIFT_SURGEON_CMD
  src/url-regex-5.0.1/        unpacked sources the .tgz files are packed from
  src/url-regex-5.0.2/
README.md
```

## Components and interfaces

### sdk.js

It tries `await import("@kirocrew/app-sdk")` once. If that fails or an export is missing, it calls the gateway at `http://localhost:<KIROCREW_PORT or 5476>` with `fetch`. Exports (SDK call, else fallback):

- `verifyProxy(req)`: `verifyProxyRequest`, else checks `X-Crew-Proxy` `<timestamp>:<hex hmac>`, HMAC-SHA256 with the app secret over `timestamp:method:/api/path[?query]:sha256(body)`, ±60 s, `crypto.timingSafeEqual`
- `notify(text)` to `chatTarget` and `dispatchSurgeon(prompt)`: `sendNotification`, `dispatchAgent`, else the gateway notification and dispatch endpoints
- `dataDir()`: `getAppDataDir`, else the app's data folder under the Crew apps home
- `readSettings()`: `GET /api/apps/lich-night-shift/config`

The fallback reads `.app_secret` from the app's folder under the Crew apps home (`KIROCREW_APPS_HOME`, else the default) and exchanges it for a short-lived token at `POST /api/apps/lich-night-shift/token`.

### server.js

`server.js` reads the body and calls `verifyProxy(req)` before routing. On failure it returns 401 with `{"error":"unsigned"}` and nothing else runs. The test helper `sign(method, path, body, secret)` builds `X-Crew-Proxy` with the same formula (decision 27).

| Method | Path | Caller | Body | Reply |
| --- | --- | --- | --- | --- |
| POST | `/tick` | Inspector | none | `{"checked":n,"skipped":n}` or `{"busy":true}` |
| POST | `/scan` | Coroner | none | `{"notices":n}` or `{"busy":true}` |
| POST | `/command` | Skill | `{"text":"merge acme/demo#1"}` | `{"reply":"..."}` |
| GET | `/results` | UI page | none | `{"results":[record, ...]}` newest first |

`/tick` and `/scan` each hold a busy flag, so checks never overlap.

### config.js

`loadConfig()` returns `{ repos, chatTarget, lichCli: string[], dataDir, fixtures: string | null, surgeonCmd: string[] | null }`. Settings come from `readSettings()` and `dataDir` from `dataDir()`. In Fixture_Mode, settings come from `<dir>/settings.json` and `dataDir` is `<dir>/data`.

### github.js

All GitHub calls go through `gh(method, path, body)`, the only place that reads `process.env.GITHUB_TOKEN` and sets `Authorization`. Exports:

- `listPulls(repo)`, `getPull(repo, n)`, `getDefaultBranch(repo)`
- `getFile(repo, path, ref)` returns text or `null` for 404
- `downloadTo(repo, sha, dir)` pipes `/tarball/<sha>` into `tar -xz --strip-components=1 -C <dir>`
- `merge(repo, n, sha)` calls `PUT /pulls/{n}/merge` with `{ sha }`
- `commitFiles(repo, branch, baseSha, files, message)` creates base64 blobs (so binary files survive; executable files keep mode 100755), a tree with `base_tree`, a commit, and creates or updates the ref
- `openPull(repo, head, base, title, body)`

The tarball endpoint redirects to a signed URL. `fetch` drops `Authorization` on a cross-origin redirect, and the redirect URL is never logged.

### chat.js and fixtures.js

`chat.post(text)` calls `notify(text)`, or appends a `post` line to the Outbox in Fixture_Mode. In Fixture_Mode `github.js` and `catalogue.js` delegate to `fixtures.js`: `listPulls` reads `prs.json`; `getFile` and `downloadTo` map a SHA to a folder (`baseSha` to `base/`, each `headSha` to its `headDir`) and copy it with `fs.cp`, skipping `node_modules`; pull requests, merges and pushes append Outbox lines.

### runner.js

`run(step, cmd, args, { cwd, timeoutMs })` spawns with `shell: false` and `env: safeEnv()`, and rejects with a `StepError` carrying `step` on non-zero exit, timeout or spawn failure. `safeEnv()` builds a new object holding only the Safe_Env keys. `lich(step, args, cwd)` prepends the split `lichCli`. 

### lockfile.js

`diffOne(baseText, headText)` compares the version of every `packages` key matching `node_modules/<name>` or `.../node_modules/<name>`, grouped by name. When exactly one name differs it returns `{ pkg, old, new }` from the top-level entries, else `null`.

### check.js

`checkUpgrade({ repo, n, baseSha, headSha, pkg })` makes two temp folders, downloads both, runs `npm ci` in each, `lich record <pkg>` in the Base_Copy, then `lich check <pkg> --new <Head_Copy>/node_modules/<pkg> --json`, and reads `<Base_Copy>/.lich/reports/<pkg>.json`. It deletes both folders in `finally`. Step names: `download`, `npm ci base`, `npm ci head`, `record`, `check`, `report`. The `check` step fails only if the process cannot start or times out.

### report.js

`toRecord(report, meta)` builds the Result record from `totals`, the first Recorded_Failure, and the Failed_Checks. A `safety[]` entry becomes `{ name, detail }`; an `advisories[]` entry becomes `{ name: advisoryId, detail: "attack inputs slow" }`. `entry(obj, key)` finds an entry by key in a tagged object value's `v`. `render(tagged)` reads `t`:

- `boolean`, `null`, `undefined`: the value or tag word
- `number`: `v`, which may be the string `NaN`, `Infinity`, `-Infinity` or `-0`, printed as is
- `bigint`: the string `v` plus `n`
- `string`: a JSON string
- `array`: `[a, b]` from `v` items, a `{hole: true}` item printing empty between commas
- `object`: `{ key: value, ... }` from `v`'s `{ key, value }` entries
- `error`: `<name>: <message>` from top-level fields
- `regexp`: `/source/flags` from top-level fields
- any other tag: `<t>`

A failure's input renders as `member`, else `exportPath` joined by `.`, then its `args` items joined by `, ` in brackets, such as `test("http://a.b")`. An answer reads the outcome's `outcome` entry: `returned` renders `value`, `threw` gives `throws ` plus rendered `value` (so `throws TypeError: x`), and `timeout`, `crashed`, `blocked` or `not-run` print the word. Each input and answer is cut to 200 characters with `...`. `resultLines(record)` returns the result line, then `note: <name>: <detail>` per Failed_Check.

### store.js

`readResults()`, `putResult(record)`, `latestFor(repo, n)`, `readScan()` (returns `null` when the file is missing), `writeScan(state)`, all under `dataDir()`. Writes go to `<file>.tmp-<pid>`, are renamed over the target, and run through one promise chain.

### tick.js and commands.js

`tick.js` follows Req 1 using `diffOne`. `commands.js` parses `text` and calls a handler.

### Skill and agents

`SKILL.md` tells the Medium to send any message starting with `status`, `why`, `merge`, `revive all` or `shim` unchanged to `POST /api/apps/lich-night-shift/command` and show `reply` as is. The Inspector and Coroner prompts call one route and report the JSON reply. The Surgeon prompt says to read the spec file, write only `.lich/shims/<pkg>/package.json` and `index.js`, and stop.

### UI page

`ui/src/index.jsx` fetches `GET /results` and renders `PageHeader` ("Night Shift"), then a `Card` holding a plain HTML `<table>` of repo, PR, package, `old -> new`, calls same (`matched of replayed`), result as a `Badge`, and time. With no records it renders `EmptyState` ("No checks yet. Night Shift looks for bot pull requests every 10 minutes.").

## Phase flows

**Phase 1.** Each new Head_SHA of a Qualifying_PR goes through `checkUpgrade`, gets one Result, and its result and `note:` lines are posted.

**Phase 2.** For each Watched_Repo the backend writes the default branch `package.json` and `package-lock.json` to a temp folder and runs `lich-cli scan --json` there. It prints `{ command, status, message, data }`, and `scan.js` reads `data.dead[]`, whose entries are `{ name, versions, tier, reasons[{kind,...}], recommended{fix, reason, command?} }`. It compares every (repo, package) pair with `scan-last.json`. A package gets a notice when any pair is newly `dead` or `fix-now`, or has an advisory id in `reasons` the pair lacked last run. Baselines follow decision 14. The notice lists every Watched_Repo containing the package, and the new state records those repos.

`revive all <pkg>` targets the repos from the last notice, then for each one downloads the default branch, sets the override, runs the lockfile-only install, commits both files and opens a pull request (Req 9).

**Phase 3 (stretch).** The backend rebuilds both copies, writes `<Head_Copy>/.lich/shim-spec.md` listing each Recorded_Failure, and calls `dispatchSurgeon`, or runs `NIGHT_SHIFT_SURGEON_CMD` with the Safe_Env, the spec path as last argument and the Head_Copy as working folder. The Shim's `index.js` requires the new version from a `real/` copy inside the Shim folder (Decision 29). Overrides, install, re-check and the 3-try loop follow Req 10, passing only the calls still differing. On a tie for shortest JSON input, the lowest position wins.

## Data models

### Result record (`results.json`)

```json
{
  "version": 1,
  "results": {
    "acme/demo#2@bad00002": {
      "repo": "acme/demo", "number": 2, "sha": "bad00002",
      "pkg": "url-regex", "old": "5.0.0", "new": "5.0.2",
      "matched": 11, "replayed": 12,
      "result": "differs",
      "firstDiff": { "input": "test(\"http://a.b\")", "oldAnswer": "true", "newAnswer": "false" },
      "failedChecks": [{ "name": "example-check", "detail": "..." }],
      "time": "2026-11-02T03:10:00.000Z"
    }
  }
}
```

`firstDiff` holds rendered strings and is `null` for `same`, `not checked`, errors, and `differs` with no Recorded_Failure. For errors, counts are 0.

### Scan state (`scan-last.json`)

```json
{
  "version": 1,
  "time": "2026-11-02T03:00:00.000Z",
  "repos": { "acme/demo": { "url-regex": { "tier": "fix-now", "advisories": ["GHSA-xxxx"] } } },
  "notices": { "url-regex": { "repos": ["acme/demo"], "time": "2026-11-02T03:00:00.000Z" } }
}
```

### Outbox line (`outbox.jsonl`)

```json
{"type":"post","target":"#deps","text":"..."}
{"type":"pull","repo":"acme/demo","branch":"lich/revive-url-regex","title":"...","files":["package.json","package-lock.json"]}
{"type":"merge","repo":"acme/demo","number":1,"sha":"same0001"}
{"type":"push","repo":"acme/demo","branch":"dependabot/npm_and_yarn/url-regex-5.0.2","files":[".lich/shims/url-regex/index.js",".lich/shims/url-regex/package.json","package.json","package-lock.json"]}
```

### Catalogue

`catalogue.js` exports `parseCatalogue(json)`, which rejects any `formatVersion` other than 1 and returns `Map<original, { revival, latestVersion }>` holding only items with `alive` true. Today `items` is empty.

## Messages

Variables are in angle brackets. `<sha7>` is the first 7 characters. M and N are as in Req 3. Inputs and answers render as in report.js.

| When | Text |
| --- | --- |
| same | `<repo>#<n> <pkg> <old> -> <new>: N of N calls give the same answer` |
| differs | `<repo>#<n> <pkg> <old> -> <new>: M of N calls differ, first: <input>, <old answer>, <new answer>` |
| differs, no Recorded_Failure | `<repo>#<n> <pkg> <old> -> <new>: M of N calls differ` |
| not checked | `<repo>#<n> <pkg> <old> -> <new>: not checked: no test calls <pkg>` |
| error | `<repo>#<n> <pkg> <old> -> <new>: error: <step>` |
| note | `note: <name>: <detail>` or `note: <advisoryId>: attack inputs slow`, after the result line |
| status line | `<repo>#<n> <pkg> <old> -> <new>: <result> (<matched> of <replayed>)` |
| status, empty | `no checks yet` |
| why | the differs line (or `<repo>#<n>: no differing call`) then the note lines |
| no result | `no result for <repo>#<n>` |
| merged | `merged <repo>#<n> at <sha7>` |
| merge question | `<repo>#<n> has failed checks: <names>. Reply "merge <repo>#<n> confirm" within 30 minutes to merge.` |
| refuse | `not merging <repo>#<n>: no result for head <sha7>` / `result is <result>` / `confirm came after 30 minutes` / `head changed from <sha7> to <sha7>` / `no pending question` |
| merge failed | `merge failed for <repo>#<n>: <status> <message>` |
| death notice | `Death notice: <pkg>` then `reason: <kinds and advisory ids joined by ", ">`, `repos: <a, b>`, `fix: <recommended.fix>`, and `run: <recommended.command>` when present |
| no revival | `no checked revival in the catalogue for <pkg>` |
| no notice | `no death notice for <pkg> yet` |
| revive question | `revive all <pkg> would open <n> pull requests: <repos>. Reply "revive all <pkg> confirm" to open them.` |
| revived | `opened <repo>#<n>: revive <pkg>` (one line per pull request) |
| shim refused | `not shimming <repo>#<n>: result is <result>` |
| shim pushed | `<repo>#<n> <pkg>: shim gives the same answer on N of N calls, pushed to <branch>. Dependabot will no longer rebase this pull request.` |
| shim gave up | `<repo>#<n> <pkg>: shim still differs after 3 tries: <input>, <old answer>, <new answer>` |

## Error handling

Each child process step maps to a `StepError`, which `check.js` turns into an `error: <step>` Result. That blocks further checks of the SHA until the bot pushes a new head. GitHub errors in the tick loop are logged and retried next tick. GitHub and SDK errors inside a command become its reply. Logs pass through `redact()`, which replaces the token value if it ever appears.

## Testing Strategy

Three end-to-end tests, no unit or property tests. `helpers.js` fails at once with `NIGHT_SHIFT_LICH_CLI is not set` when the variable is missing. The test run sets it to `npx -y lich-cli@0.1.1`. The helper copies `test/fixtures/night-shift` to a temp folder, writes the variable into `settings.json` `lichCli`, writes the test secret (decision 27), starts `backend/server.js` with `NIGHT_SHIFT_FIXTURES` set, sends signed requests and reads `outbox.jsonl`. Assertions use `strictEqual` on fixed strings and counts, comparing `text` and never time. Run with `node --test test/e2e` on Node 22 and 24.

The fixture `base/` depends on `url-regex@5.0.0` from npm, and its test calls `urlRegex` several ways, once with `{ strict: false }`. The recorder records each returned RegExp and the calls on it, so N is large and M can exceed 1. `head-same/` uses `file:vendor/url-regex-5.0.1.tgz`, which is 5.0.0 repacked with a new version. `head-bad/` uses `file:vendor/url-regex-5.0.2.tgz`, which changes only the `strict: false` path. Tarballs make the lockfile record a real `version`. `prs.json` holds `acme/demo#1` (same) and `acme/demo#2` (bad) by `dependabot[bot]`, plus one human pull request that must be ignored.

**Phase 1** calls `/tick` twice, then sends `status`. It asserts exactly 2 result lines, the same and differs messages with N, M, input and answers fixed as literals from the first real fixture run (which must give 0 < M < N), any `note:` lines that run produced, and 401 for an unsigned `/tick`. Together these are the exact Outbox lines of that run. It asserts counts and messages, not a verdict.

**Phase 2** needs network (registry and advisory sources), noted in the file. It seeds `data/scan-last.json` as `{"version":1,"repos":{},"notices":{}}`, calls `/scan` twice, and asserts exactly one post, first line `Death notice: url-regex`, with the line `repos: acme/demo` and no `run:` line (Decision 28).

**Phase 3** sends `shim acme/demo#2` after the phase 1 state, with `NIGHT_SHIFT_SURGEON_CMD="node <fixture>/surgeon.js"`. The stand-in writes a Shim that restores the 5.0.0 answer for that one path. The test asserts the shim pushed message with N of N and exactly one `push` line.

Lint is `npm run lint` (`tsc -p .` then `node scripts/check-syntax.js`). Revivals are checked by hand against a sandbox repository, since the Catalogue has no items.

## Decisions

1. Crons message an agent, which calls `/tick` or `/scan`, and the Skill forwards raw text to one route: crons cannot run code, and all logic and parsing stay in tested backend code.
2. One narrow job per agent.
3. Every route checks `verifyProxy` and returns 401 on failure.
4. `@kirocrew/app-sdk` is not on npm (404) and the host resolves it at runtime, so there is no npm dependency: `sdk.js` imports it dynamically with a gateway fallback, the UI build marks host libraries external, and `types/kirocrew-app-sdk.d.ts` serves `tsc`.
5. Code comes from the tarball API piped into `tar`, never `git clone`, so the token never lands in a URL or `.git/config`.
6. The token is read only from `process.env.GITHUB_TOKEN`.
7. Children get an allowlisted Safe_Env, since watched repository tests are untrusted.
8. The Report is the only source of truth and check's exit code is ignored, since a non-zero exit is normal when calls differ.
9. Differs uses the first Recorded_Failure. With none (only generated calls differ), the line ends after `calls differ`.
10. Advisory failures and non-pass safety entries are both Failed_Checks with one `note:` form, so `why` and the merge question treat them alike.
11. Rendering follows lich core's report builder shapes, and object values are read by key, never by position.
12. Writes use a temp file and rename.
13. Merge passes the stored `sha`, and a confirm expires after 30 minutes or a head change, so the merged code is the checked code.
14. `scan-last.json` keeps tier and advisory ids per repo per package. A missing file means the first run is a baseline and posts nothing; a package missing from an existing file counts as new.
15. One standalone message per death notice, since the notification route has no thread parameter.
16. The Catalogue shape is `{ formatVersion: 1, items[] }`, known only to `catalogue.js`; the override is `npm:<revival>@<latestVersion>`.
17. Revive targets the repos from the last notice, sets `overrides`, runs a lockfile-only install with `--ignore-scripts`, and asks for confirm above one pull request.
18. The Shim push includes `package-lock.json`, because `npm ci` fails on a stale lockfile.
19. The shim loop stops after 3 tries and reports the shortest JSON input.
20. Fixture_Mode and `NIGHT_SHIFT_SURGEON_CMD` run every phase offline.
21. The fixture uses real `url-regex@5.0.0` and repacked tarballs, so counts come from real recorder output.
22. Plain ESM JavaScript with JSDoc, checked by `tsc --noEmit --checkJs --strict` and `node --check`; `typescript` and `@types/node` are the only devDependencies.
23. `engines.node` `>=22.12` lives in `package.json` only; `app.json` declares `dependencies.commands` `["node","npm","tar"]`.
24. `permissions.api` lists `/api/apps/lich-night-shift` (config, token) plus the notification and dispatch prefixes `sdk.js` calls, confirmed at first install.
25. Pending confirms live in memory.
26. The UI page reaches the backend through the gateway proxy `/apps/lich-night-shift/api/{path}`.
27. The E2E helper points `KIROCREW_APPS_HOME` at a temp folder holding a test `.app_secret`, which the fallback reads.
28. In lich-cli 0.1.1, `url-regex` 5.0.0 scans as tier `dead` with an advisory (GHSA-v4rh-8p82-6h5w) and stale reasons, and `recommended.fix` is `revive` with no `command`. So the fixture death notice has no `run:` line.
29. A Shim cannot require `<pkg>-lich-real` from the Head_Copy: `lich check --new` copies the folder into its own work folder, installs only the dependencies in its `package.json`, and sandboxes reads, so the load fails. Instead the backend copies the real new version into `.lich/shims/<pkg>/real/`, the Shim requires `./real`, and the backend adds the dependencies of `real/` to the Shim's `package.json`. No `<pkg>-lich-real` alias is added. A direct dependency is set to the Shim, with `overrides.<pkg>` `$<pkg>` (npm gives EOVERRIDE otherwise); a transitive one gets the override alone.

## Needs the user

- **Exact notification and dispatch paths and `permissions.api` prefixes**, checked at first install (decisions 4, 24).
- **`GITHUB_TOKEN` reaching the backend**, checked at first install.
