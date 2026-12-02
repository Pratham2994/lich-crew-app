# Design Document: Lich Night Shift

## Overview

Night Shift is a Crew App with a plain Node backend, one chat skill, four agents, two crons and one UI page. All real work happens in the backend, so it runs end to end in Fixture_Mode with no agent.

The backend uses only `node:` modules and the global `fetch`. It listens on `process.env.PORT`. The Crew 0.14.0 gateway forwards `/apps/lich-night-shift/api/<path>` as `/api/<path>`.

## Architecture

The gateway forwards signed requests to the routes below.

## File layout

```
app.json                      manifest
package.json                  "type": "module", engines.node ">=22.12", devDependencies only
tsconfig.json
backend/
  gateway.js                  proxy check, app token, settings, notify, dataDir
  server.js                   HTTP server, routes
  config.js                   settings, env, Fixture_Mode switch
  github.js                   GitHub client and token file
  chat.js                     post(text)
  fixtures.js                 Fixture_Mode stand-ins, Outbox writer
  runner.js                   child processes, Safe_Env, redact
  lockfile.js                 one-package lockfile diff
  check.js                    one upgrade check
  report.js                   Report to Result record, rendering
  store.js                    results.json, scan-last.json
  tick.js                     phase 1 loop, busy guard
  commands.js                 chat commands
  scan.js                     phase 2 Scan, death notices
  catalogue.js                Catalogue parser
  revive.js                   phase 2 revival pull requests
  shim.js                     phase 3 Shim loop
skills/night-shift/SKILL.md
agents/coroner.json, medium.json, inspector.json
agents/surgeon.json           unused until Crew gives apps an agent route
ui/src/index.jsx, ui/dist/index.mjs
scripts/check-syntax.js       node --check on every source file
test/e2e/helpers.js, phase1.test.js, phase2.test.js, phase3.test.js
test/fixtures/night-shift/    settings.json, prs.json, catalogue.json, surgeon.js,
                              base/, head-same/, head-bad/, src/url-regex-5.0.1/, src/url-regex-5.0.2/
README.md
```

## Components and interfaces

### gateway.js

The only file that talks to the gateway. It uses `fetch` and reads `KIROCREW_GATEWAY_ORIGIN`, `KIROCREW_PROXY_SECRET` and `KIROCREW_HOME`. Exports:

- `verifyProxy(req, body)`: synchronous. Reads `X-KiroCrew-Proxy` as `<ts>:<hex hmac>`, computes HMAC-SHA256 with the secret over `<ts>:<method>:<target>:<sha256 hex of body>`, where `<target>` is `req.url` (path and query as received), and compares with `crypto.timingSafeEqual`. `<ts>` is in seconds and must be within 60 s of now. It returns false for a missing header, a bad shape, a wrong length or an unset secret.
- `token()`: `POST <origin>/api/apps/lich-night-shift/token` with header `X-App-Secret: <secret>` and no body. The reply `{ token, expires_in }` is cached and renewed when less than one minute of `expires_in` remains. Later calls add `?token=<token>`.
- `readSettings()`: `GET <origin>/api/apps/lich-night-shift/config?token=<token>`.
- `notify(title, body)`: `POST <origin>/api/notifications/push?token=<token>` with JSON `{ "channel": "results", "title", "body" }`.
- `dataDir()`: `$KIROCREW_HOME/apps/lich-night-shift/data`.

### server.js

`GET /health` is unsigned and replies `{"ok":true}`. For every other route `server.js` reads the body and calls `verifyProxy(req, body)` before routing. On failure it returns 401 with `{"error":"unsigned"}` and nothing else runs. With `KIROCREW_PROXY_SECRET` unset every signed route returns 401. The test helper `sign(method, target, body, secret)` builds the header with the same formula (decision 27).

| Method | Backend path | Caller | Body | Reply |
| --- | --- | --- | --- | --- |
| GET | `/health` | gateway | none | `{"ok":true}` |
| POST | `/api/tick` | Inspector | none | `{"checked":n,"skipped":n}`, `{"busy":true}` or `{"checked":n,"skipped":n,"error":"..."}` |
| POST | `/api/scan` | Coroner | none | `{"notices":n}` or `{"busy":true}` |
| POST | `/api/command` | Skill | `{"text":"merge acme/demo#1"}` | `{"reply":"..."}` |
| GET | `/api/results` | UI page | none | `{"results":[record, ...]}` newest first |

`tick.js` and `scan.js` each hold a busy flag, so checks never overlap.

### config.js

`loadConfig()` returns `{ repos, tokenFile, lichCli: string[], dataDir, fixtures: string | null, surgeonCmd: string[] | null }`. Settings come from `readSettings()` and `dataDir` from `dataDir()`. `surgeonCmd` is `NIGHT_SHIFT_SURGEON_CMD` when set, else the setting. In Fixture_Mode, settings come from `<dir>/settings.json` and `dataDir` is `<dir>/data`.

### github.js

All GitHub calls go through `gh(method, path, body)`, the only place that sets `Authorization`. `gh` first calls `readToken()`, which expands `~` in `tokenFile` (default `~/.config/lich-night-shift/github-token`), runs `stat`, and throws `TokenFileError("GitHub token file <path> must be mode 600 (it is <octal mode>)")` when `mode & 0o077` is not 0. The message never holds the contents. The trimmed contents are cached with the `mtimeMs` and re-read when it changes, and `runner.setSecret(token)` registers the value for redaction. Fixture_Mode never reads the token file. Exports:

`listPulls`, `getPull`, `getDefaultBranch`, `getFile(repo, path, ref)` (text or `null` for 404), `downloadTo(repo, sha, dir)` (pipes `/tarball/<sha>` into `tar -xz --strip-components=1 -C <dir>`), `merge(repo, n, sha)` (`PUT /pulls/{n}/merge` with `{ sha }`), `commitFiles(repo, branch, baseSha, files, message)` (base64 blobs, a tree with `base_tree`, a commit, then create or update the ref) and `openPull`.

The tarball redirect URL is never logged.

### chat.js and fixtures.js

`chat.post(text)` splits `text` at the first line break into `title` (first line) and `body` (the other lines), and calls `notify(title, body)`. A failed post is logged and swallowed. In Fixture_Mode it instead appends `{ "type": "post", "text": <whole text> }` to the Outbox instead. In Fixture_Mode `github.js` and `catalogue.js` delegate to `fixtures.js`: `listPulls` reads `prs.json`; `getFile` and `downloadTo` map a SHA to `base/` or its head folder and copy it, skipping `node_modules`; pull requests, merges and pushes append Outbox lines.

### runner.js

`run(step, cmd, args, { cwd, timeoutMs })` spawns with `shell: false` and only the Safe_Env, and rejects with a `StepError` carrying `step` on non-zero exit, timeout or spawn failure. `lich(step, args, cwd)` prepends the split `lichCli`. `setSecret(token)` stores the GitHub token value, and `redact(text)` replaces it with `***` if it appears.

### lockfile.js

`diffOne(baseText, headText)` compares versions of every `packages` key ending `node_modules/<name>`, grouped by name. When exactly one name differs it returns `{ pkg, old, new }` from the top-level entries, else `null`.

### check.js

`checkUpgrade({ repo, n, baseSha, headSha, pkg })` follows Req 2 and deletes both folders in `finally`. Step names: `download`, `npm ci base`, `npm ci head`, `record`, `check`, `report`. The `check` step fails only if the process cannot start or times out.

### report.js

`toRecord(report, meta)` builds the Result record. A `safety[]` entry becomes `{ name, detail }`; an `advisories[]` entry becomes `{ name: advisoryId, detail: "attack inputs slow" }`. `entry(obj, key)` finds an entry by key in a tagged object value's `v`. `render(tagged)` reads `t`:

`boolean`, `null`, `undefined` and `number` print `v` or the tag word (`v` may be the string `NaN`, `Infinity`, `-Infinity` or `-0`). `bigint` prints `v` plus `n`. `string` is a JSON string. `array` is `[a, b]` from `v` items, a `{hole: true}` item printing empty. `object` is `{ key: value, ... }` from `v`'s `{ key, value }` entries. `error` is `<name>: <message>`, `regexp` is `/source/flags`, both from top-level fields. Any other tag prints `<t>`.

A failure's input renders as `member`, else `exportPath` joined by `.`, then its `args` items joined by `, ` in brackets, such as `test("http://a.b")`. An answer reads the outcome's `outcome` entry: `returned` renders `value`, `threw` gives `throws ` plus rendered `value` (so `throws TypeError: x`), and `timeout`, `crashed`, `blocked` or `not-run` print the word. Each input and answer is cut to 200 characters with `...`. `resultLines(record)` returns the result line, then `note: <name>: <detail>` per Failed_Check.

### store.js

`readResults()`, `putResult(record)`, `latestFor(repo, n)`, `readScan()` (`null` when missing) and `writeScan(state)`, under `dataDir()`. Writes go to a temp file, are renamed over the target, and run through one promise chain.

### tick.js and commands.js

`tick.js` follows Req 1. `tick()` returns `{ busy: true }` when a tick is running, else `{ checked, skipped }`. On a `TokenFileError` it logs the message and returns `{ checked, skipped, error: <message> }`. `/api/tick` and `check now` both call it. `commands.js` parses `text` and calls a handler. A `TokenFileError` becomes the reply.

### Skill and agents

`SKILL.md` tells the Medium to send command messages unchanged to `POST /apps/lich-night-shift/api/command` and show `reply` as is. The Inspector and Coroner prompts call `/apps/lich-night-shift/api/tick` or `/scan` and report the reply. The Surgeon prompt is unused (decision 31).

### UI page

`ui/src/index.jsx` fetches `GET /apps/lich-night-shift/api/results` and renders `PageHeader` ("Night Shift"), then a `Card` holding a plain HTML `<table>` of repo, PR, package, `old -> new`, calls same (`matched of replayed`), result as a `Badge`, and time. With no records it renders `EmptyState` ("No checks yet. Night Shift looks for bot pull requests every hour.").

## Phase flows

**Phase 2.** For each Watched_Repo the backend writes the default branch `package.json` and `package-lock.json` to a temp folder and runs `lich-cli scan --json` there. A `TokenFileError` is logged per repo. `scan.js` reads the CLI's `data.dead[]` entries `{ name, tier, reasons[{kind,...}], recommended{fix, command?} }`. It compares every (repo, package) pair with `scan-last.json` (Req 8, decision 14). A notice lists every Watched_Repo containing the package, and the new state records those repos.

`revive all <pkg>` targets the repos from the last notice, then for each one downloads the default branch, sets the override, runs the lockfile-only install, commits both files and opens a pull request (Req 9).

**Phase 3 (stretch).** Without a Surgeon_Cmd the command replies as in decision 31. Otherwise the backend rebuilds both copies, writes `<Head_Copy>/.lich/shim-spec.md` listing each Recorded_Failure, and runs the Surgeon_Cmd with the Safe_Env, the spec path as last argument and the Head_Copy as working folder. The Shim's `index.js` requires the new version from a `real/` copy inside the Shim folder (Decision 29). Overrides, install, re-check and the 3-try loop follow Req 10, passing only the calls still differing. A tie for shortest JSON input goes to the lowest position.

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

`firstDiff` holds rendered strings and is `null` unless a Recorded_Failure exists. For errors, counts are 0.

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
{"type":"post","text":"..."}
{"type":"pull","repo":"acme/demo","branch":"lich/revive-url-regex","title":"...","files":["package.json","package-lock.json"]}
{"type":"merge","repo":"acme/demo","number":1,"sha":"same0001"}
{"type":"push","repo":"acme/demo","branch":"dependabot/npm_and_yarn/url-regex-5.0.2","files":[".lich/shims/url-regex/index.js","package.json"]}
```

### Catalogue

`parseCatalogue(json)` rejects any `formatVersion` other than 1 and returns `Map<original, { revival, latestVersion }>` of items with `alive` true. Today `items` is empty.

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
| check now | `checked <n>, skipped <n>` |
| check busy | `a check is already running` |
| token file | `GitHub token file <path> must be mode 600 (it is <octal mode>)` |
| death notice | `Death notice: <pkg>` then `reason: <kinds and advisory ids joined by ", ">`, `repos: <a, b>`, `fix: <recommended.fix>`, and `run: <recommended.command>` when present |
| no revival | `no checked revival in the catalogue for <pkg>` |
| no notice | `no death notice for <pkg> yet` |
| revive question | `revive all <pkg> would open <n> pull requests: <repos>. Reply "revive all <pkg> confirm" to open them.` |
| revived | `opened <repo>#<n>: revive <pkg>` (one line per pull request) |
| shim refused | `not shimming <repo>#<n>: result is <result>` |
| shim no command | `shim needs the surgeonCmd setting: Crew 0.14 has no app route to start an agent` |
| shim pushed | `<repo>#<n> <pkg>: shim gives the same answer on N of N calls, pushed to <branch>. Dependabot will no longer rebase this pull request.` |
| shim gave up | `<repo>#<n> <pkg>: shim still differs after 3 tries: <input>, <old answer>, <new answer>` |

## Error handling

A `StepError` becomes an `error: <step>` Result, blocking further checks of that SHA. A `TokenFileError` is not a Result: the tick returns it, commands reply it, and scan logs it. Other GitHub errors in the tick loop are logged and retried next tick. GitHub and gateway errors inside a command become its reply. Logs pass through `redact()`.

## Testing Strategy

Three end-to-end tests, no unit or property tests. `helpers.js` fails at once with `NIGHT_SHIFT_LICH_CLI is not set` when the variable is missing. The helper copies the fixture to a temp folder, writes the variable into `settings.json` `lichCli`, starts `backend/server.js` with `NIGHT_SHIFT_FIXTURES`, `KIROCREW_PROXY_SECRET` (a test value), `PORT` and a temporary `KIROCREW_HOME`, sends requests to `/api/<path>` signed with `X-KiroCrew-Proxy`, and reads `outbox.jsonl`. Assertions use `strictEqual` on fixed strings and counts, comparing `text` and never time. Run with `node --test test/e2e` on Node 22 and 24.

The fixture `base/` depends on `url-regex@5.0.0` from npm, and its test calls `urlRegex` several ways, once with `{ strict: false }`. `head-same/` uses `file:vendor/url-regex-5.0.1.tgz`, which is 5.0.0 repacked with a new version. `head-bad/` uses `file:vendor/url-regex-5.0.2.tgz`, which changes only the `strict: false` path. `prs.json` holds `acme/demo#1` (same) and `acme/demo#2` (bad) by `dependabot[bot]`, plus one human pull request that must be ignored.

**Phase 1** calls `/api/tick` twice, sends `status`, then sends `check now` and expects the reply `checked 0, skipped 2`. It asserts exactly 2 result lines, the same and differs messages with N, M, input and answers fixed as literals from the first real fixture run (0 < M < N), any `note:` lines it produced, and 401 for an unsigned `/api/tick`. Together these are the exact Outbox lines of that run.

**Phase 2** needs network (registry and advisory sources), noted in the file. It seeds `data/scan-last.json` as `{"version":1,"repos":{},"notices":{}}`, calls `/api/scan` twice, and asserts exactly one post, first line `Death notice: url-regex`, with the line `repos: acme/demo` and no `run:` line (Decision 28).

**Phase 3** sends `shim acme/demo#2` after the phase 1 state, with `NIGHT_SHIFT_SURGEON_CMD="node <fixture>/surgeon.js"`. The stand-in writes a Shim that restores the 5.0.0 answer for that one path. The test asserts the shim pushed message with N of N and exactly one `push` line.

Lint is `tsc -p .` then `node scripts/check-syntax.js`. Revivals are checked by hand, since the Catalogue has no items.

## Decisions

1. Crons message an agent, which calls `/tick` or `/scan`, and the Skill forwards raw text to one route, so all logic stays in tested backend code.
2. One job per agent.
3. Every route except `GET /health` checks `verifyProxy` and returns 401 on failure, including when the secret is unset.
4. Crew 0.14.0 gives the backend no SDK, so `gateway.js` uses `fetch` only and the package has no runtime dependency.
5. Code comes from the tarball API piped into `tar`, never `git clone`, so the token stays out of URLs and `.git/config`.
6. The GitHub token is read only from the file named by `tokenFile`, since the Crew `.env` does not reach the backend. A mode with any group or other bit is refused, and the token is registered for redaction.
7. Children get an allowlisted Safe_Env, since watched repository tests are untrusted.
8. The Report is the only source of truth, since check exits non-zero when calls differ.
9. Differs uses the first Recorded_Failure; with none, the line ends after `calls differ`.
10. Advisory failures and non-pass safety entries are both Failed_Checks with one `note:` form, so `why` and the merge question treat them alike.
11. Rendering follows lich core's report shapes, reading object values by key.
12. Writes use a temp file and rename.
13. Merge passes the stored `sha`, and a confirm expires after 30 minutes or a head change, so the merged code is the checked code.
14. `scan-last.json` keeps tier and advisory ids per repo per package. A missing file means a baseline run that posts nothing; a package missing from an existing file counts as new.
15. One standalone message per death notice: the first line is the title and the rest the body.
16. The Catalogue shape is `{ formatVersion: 1, items[] }`, known only to `catalogue.js`; the override is `npm:<revival>@<latestVersion>`.
17. Revive targets the repos from the last notice, sets `overrides`, runs a lockfile-only install with `--ignore-scripts`, and asks for confirm above one pull request.
18. The Shim push includes `package-lock.json`, because `npm ci` fails on a stale lockfile.
19. The shim loop stops after 3 tries and reports the shortest JSON input.
20. Fixture_Mode and `NIGHT_SHIFT_SURGEON_CMD` run every phase offline.
21. The fixture uses real `url-regex@5.0.0` and repacked tarballs, so counts come from real recorder output.
22. Plain ESM JavaScript with JSDoc, checked by `tsc --noEmit --checkJs --strict` and `node --check`.
23. `engines.node` lives in `package.json` only; `app.json` declares `dependencies.commands`.
24. `permissions.api` lists `/api/apps/lich-night-shift` (token, config) and `/api/notifications/push`, and `app.json` declares the `results` notification channel (as in Req 7.6).
25. Pending confirms live in memory.
26. Callers use the gateway path `/apps/lich-night-shift/api/<path>`, which arrives as `/api/<path>`.
27. The E2E helper signs requests itself with a test `KIROCREW_PROXY_SECRET`, using the formula in `gateway.js`.
28. In lich-cli 0.1.1, `url-regex` 5.0.0 scans as tier `dead` with an advisory (GHSA-v4rh-8p82-6h5w) and stale reasons, and `recommended.fix` is `revive` with no `command`. So the fixture death notice has no `run:` line.
29. A Shim cannot require `<pkg>-lich-real` from the Head_Copy, since `lich check --new` copies the folder, installs only its own dependencies and sandboxes reads. Instead the backend copies the real new version into `.lich/shims/<pkg>/real/`, the Shim requires `./real`, and the backend adds the dependencies of `real/` to the Shim's `package.json`. No `<pkg>-lich-real` alias is added. A direct dependency is set to the Shim, with `overrides.<pkg>` `$<pkg>` (npm gives EOVERRIDE otherwise); a transitive one gets the override alone.
30. Each cron fires one agent turn, which costs credits, so the Inspector runs every 3600 s. `check now` runs the same tick at once, and the busy guard in `tick.js` serves both.
31. Crew 0.14 has no app route to start an agent, so the Surgeon runs only through `surgeonCmd` (or `NIGHT_SHIFT_SURGEON_CMD` in tests). Without it `shim` replies and changes nothing. `agents/surgeon.json` stays in the manifest, unused.

## Needs the user

- **Notification channel and app token form**, checked at first install: that channel `results` is accepted by `/api/notifications/push`, and that `?token=<token>` works as stated for config and push.
- **Surgeon route**, open until Crew gives apps a way to start an agent.

