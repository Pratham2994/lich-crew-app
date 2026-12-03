# Design Document: Lich Night Shift

## Overview

Night Shift is a Crew App with a plain Node backend, one chat skill, four agents, two crons and one UI page. All real work happens in backend code, so it runs end to end in Fixture_Mode with no agent.

The backend uses only `node:` modules and the global `fetch`. It listens on `process.env.PORT`. The Crew 0.14.0 gateway forwards `/apps/lich-night-shift/api/<path>` as `/api/<path>`. Agents reach the same code through the MCP_Server.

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
  lock.js                     cross-process lock file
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
mcp/server.js                 stdio MCP server, the only way agents reach the backend code
skills/night-shift/SKILL.md
agents/coroner.json, medium.json, inspector.json
agents/surgeon.json           unused (decision 31)
ui/src/index.jsx, ui/dist/index.mjs
scripts/check-syntax.js       node --check on every source file
test/e2e/helpers.js, phase1.test.js, phase2.test.js, phase3.test.js, mcp.test.js
test/fixtures/night-shift/    settings.json, prs.json, catalogue.json, surgeon.js,
                              base/, head-same/, head-bad/, src/url-regex-5.0.1/, src/url-regex-5.0.2/
README.md
```

## Components and interfaces

### gateway.js

The only file that talks to the gateway. It uses `fetch` and reads `KIROCREW_GATEWAY_ORIGIN`, `KIROCREW_PROXY_SECRET` and `KIROCREW_HOME`. Exports:

- `verifyProxy(req, body)`: synchronous. Reads `X-KiroCrew-Proxy` as `<ts>:<hex hmac>`, computes HMAC-SHA256 over `<ts>:<method>:<target>:<sha256 hex of body>`, with `<target>` the `req.url` as received, and compares with `crypto.timingSafeEqual`. `<ts>` must be within 60 s of now. It returns false for a missing header, bad shape, wrong length or unset secret.
- `token()`: `POST <origin>/api/apps/lich-night-shift/token` with header `X-App-Secret: <secret>` and no body. The reply `{ token, expires_in }` is cached and renewed with under a minute left.
- `readSettings()`: `GET <origin>/api/apps/lich-night-shift/config?token=<token>`.
- `notify(title, body)`: `POST <origin>/api/notifications/push?token=<token>` with JSON `{ "channel": "results", "title", "body" }`.
- `dataDir()`: `$KIROCREW_HOME/apps/lich-night-shift/data`, with `KIROCREW_HOME` defaulting to `~/.kiro/crew`.

`notify` returns at once when `KIROCREW_PROXY_SECRET` is unset, since no App_Token can be fetched.

### server.js

`GET /health` is unsigned and replies `{"ok":true}`. For every other route `server.js` calls `verifyProxy(req, body)` before routing, and on failure returns 401 with `{"error":"unsigned"}`. With `KIROCREW_PROXY_SECRET` unset every signed route returns 401. The test helper `sign` builds the header with the same formula (decision 27).

| Method | Backend path | Caller | Body | Reply |
| --- | --- | --- | --- | --- |
| GET | `/health` | gateway | none | `{"ok":true}` |
| POST | `/api/tick` | gateway | none | `{"checked":n,"skipped":n}`, `{"busy":true}` or `{"checked":n,"skipped":n,"error":"..."}` |
| POST | `/api/scan` | gateway | none | `{"notices":n}` or `{"busy":true}` |
| POST | `/api/command` | gateway | `{"text":"merge acme/demo#1"}` | `{"reply":"..."}` |
| GET | `/api/results` | UI page | none | `{"results":[record, ...]}` newest first |

`tick()` and `scan()` run inside `withLock`, and `server.js` maps `{ busy: true }` to the replies above, with no busy flag of its own. Agents never call these routes.

### lock.js

`withLock(name, fn)` creates `<dataDir>/<name>.lock` with flag `wx`, holding the pid and time. An existing lock is replaced when its pid is not alive (`process.kill(pid, 0)` throws) or it is over 30 minutes old. Otherwise it returns `{ busy: true }` without running `fn`. The lock is removed in `finally`. `tick` and `scan` use the names `"tick"` and `"scan"`.

### mcp/server.js

Plain Node, `node:` modules only. It imports `../backend/commands.js` and the rest through `import.meta.url`, so the working folder does not matter. It reads stdin one JSON message per line and writes one JSON line per reply to stdout. Nothing else writes to stdout; backend modules log through `log()` to stderr.

- `initialize`: `protocolVersion` echoing the client's, `capabilities { tools: {} }`, `serverInfo { name: "night-shift", version }`.
- `tools/list`: one tool `night_shift_command`, `inputSchema { type: "object", properties: { text: { type: "string", maxLength: 200 } }, required: ["text"] }`.
- `tools/call`: `name` must match and `text` must be a string of at most 200 characters, else `isError: true` with a text saying why. Otherwise `await handle(text)` and reply `{ content: [{ type: "text", text: reply }], isError: false }`.
- `notifications/initialized` and any message without an `id` get no reply. `ping` gets an empty result, an unknown method with an `id` error -32601, a non-JSON line error -32700.

### config.js

`loadConfig()` returns `{ repos, tokenFile, lichCli: string[], dataDir, fixtures: string | null, surgeonCmd: string[] | null }`. Settings come from `readSettings()` and `dataDir` from `dataDir()`. When `KIROCREW_PROXY_SECRET` is unset and Fixture_Mode is off (the MCP_Server case), settings come from `<dataDir>/config.json` with the same defaults. `surgeonCmd` is `NIGHT_SHIFT_SURGEON_CMD` when set, else the setting. In Fixture_Mode, settings come from `<dir>/settings.json` and `dataDir` is `<dir>/data`.

### github.js

All GitHub calls go through `gh(method, path, body)`, the only place that sets `Authorization`. `gh` first calls `readToken()`, which expands `~` in `tokenFile`, runs `stat`, and throws `TokenFileError("GitHub token file <path> must be mode 600 (it is <octal mode>)")` when `mode & 0o077` is not 0, never including the contents. The trimmed contents are cached by `mtimeMs`, and `runner.setSecret(token)` registers them for redaction. Fixture_Mode never reads the token file. Exports:

`listPulls`, `getPull`, `getDefaultBranch`, `getFile(repo, path, ref)` (text or `null` for 404), `downloadTo(repo, sha, dir)` (pipes `/tarball/<sha>` into `tar -xz --strip-components=1 -C <dir>`), `merge(repo, n, sha)` (`PUT /pulls/{n}/merge` with `{ sha }`), `commitFiles(repo, branch, baseSha, files, message)` (blobs, tree, commit, then ref) and `openPull`.

### chat.js and fixtures.js

`chat.post(text)` splits `text` at the first line break into `title` (first line) and `body` (the other lines), and calls `notify(title, body)`. A failed post is logged and swallowed. With no `KIROCREW_PROXY_SECRET` it logs `[chat] no app token, notification skipped` to stderr and carries on, so the reply still reaches the agent. In Fixture_Mode it appends `{ "type": "post", "text": <whole text> }` to the Outbox. In Fixture_Mode `github.js` and `catalogue.js` delegate to `fixtures.js`: `listPulls` reads `prs.json`; `getFile` and `downloadTo` copy `base/` or a head folder by SHA, skipping `node_modules`; pull requests, merges and pushes append Outbox lines.

### runner.js

`run(step, cmd, args, { cwd, timeoutMs })` spawns with `shell: false` and the Safe_Env, and rejects with a `StepError` carrying `step` on non-zero exit, timeout or spawn failure. `lich(step, args, cwd)` prepends the split `lichCli`. `redact(text)` replaces the registered token with `***`.

### lockfile.js

`diffOne(baseText, headText)` compares versions of every `packages` key ending `node_modules/<name>`. When exactly one name differs it returns `{ pkg, old, new }` from the top-level entries, else `null`.

### check.js

`checkUpgrade({ repo, n, baseSha, headSha, pkg })` follows Req 2 and deletes both folders in `finally`. Step names: `download`, `npm ci base`, `npm ci head`, `record`, `check`, `report`. `check` fails only if the process cannot start or times out.

### report.js

`toRecord(report, meta)` builds the Result record. A `safety[]` entry becomes `{ name, detail }`; an `advisories[]` entry becomes `{ name: advisoryId, detail: "attack inputs slow" }`. `entry(obj, key)` finds an entry by key in a tagged object value's `v`. `render(tagged)` reads `t`:

`boolean`, `null`, `undefined` and `number` print `v` or the tag word (`v` may be `NaN`, `Infinity`, `-Infinity` or `-0`). `bigint` prints `v` plus `n`. `string` is a JSON string. `array` is `[a, b]`, a `{hole: true}` item printing empty. `object` is `{ key: value, ... }` from `{ key, value }` entries. `error` is `<name>: <message>`, `regexp` is `/source/flags`. Any other tag prints `<t>`.

A failure's input renders as `member`, else `exportPath` joined by `.`, then its `args` in brackets, such as `test("http://a.b")`. An answer reads the outcome's `outcome` entry: `returned` renders `value`, `threw` gives `throws ` plus the rendered `value`, and `timeout`, `crashed`, `blocked` or `not-run` print the word. Each input and answer is cut to 200 characters with `...`. `resultLines(record)` returns the result line, then a `note:` line per Failed_Check.

### store.js

`readResults()`, `putResult(record)`, `latestFor(repo, n)`, `readScan()` (`null` when missing) and `writeScan(state)`, under `dataDir()`. Writes use a temp file and rename, through one promise chain.

### tick.js and commands.js

`tick()` follows Req 1 and returns `{ busy: true }` or `{ checked, skipped, error? }`. For each repo whose `listPulls` fails it collects `could not list <repo>: <message>`, the message being the GitHubError `<status> <apiMessage>` such as `401 Bad credentials`; `error` joins those lines with newlines. A `TokenFileError` message wins over them. `scan()` returns `{ notices }` or `{ busy: true }`.

`commands.js` parses `text`. `tick` and `check now` share one function: the counts line, then the `error` lines, with the counts line left out when `checked + skipped` is 0 and there are errors. `scan` replies `scan done: <n> death notices`, `a scan is already running`, or the TokenFileError message. `/api/tick` keeps returning the JSON above.

### Skill and agents

`SKILL.md` tells the Medium to call `night_shift_command` with the user's text and show the reply. The Inspector and Coroner prompts call it with `tick` and `scan`. All three list `tools: ["@kirocrew-core", "@night-shift"]`, and no prompt holds HTTP instructions. `app.json` adds `mcpServers.night-shift` (`command` `node`, `args` `["mcp/server.js"]`, `autoApprove` `["night_shift_command"]`). The Surgeon prompt is unused (decision 31).

### UI page

`ui/src/index.jsx` fetches `GET /apps/lich-night-shift/api/results` and renders `PageHeader` ("Night Shift") and a `Card` with a plain `<table>` of repo, PR, package, `old -> new`, calls same (`matched of replayed`), result as a `Badge`, and time. With no records it renders `EmptyState` ("No checks yet. Night Shift looks for bot pull requests every hour.").

## Phase flows

**Phase 2.** For each Watched_Repo the backend writes the default branch `package.json` and `package-lock.json` to a temp folder and runs `lich-cli scan --json` there. A `TokenFileError` is logged per repo. `scan.js` compares every (repo, package) pair with `scan-last.json` (Req 8, decision 14). A notice lists every Watched_Repo containing the package, and the new state records those repos.

`revive all <pkg>` follows Req 9 for each repo of the last notice.

**Phase 3 (stretch).** Without a Surgeon_Cmd the command replies as in decision 31. Otherwise the backend rebuilds both copies, writes `<Head_Copy>/.lich/shim-spec.md` listing each Recorded_Failure, and runs the Surgeon_Cmd with the spec path as last argument and the Head_Copy as working folder. The Shim requires the new version from `real/` (Decision 29). Overrides, install, re-check and the 3-try loop follow Req 10. Ties for shortest input go to the lowest position.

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

`firstDiff` holds rendered strings, `null` without a Recorded_Failure. For errors, counts are 0.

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

`<Head_Line>` is as in the Glossary. `<sha7>` is the first 7 characters. M and N are as in Req 3. Inputs and answers render as in report.js.

| When | Text |
| --- | --- |
| same | `<Head_Line>: N of N calls give the same answer` |
| differs | `<Head_Line>: M of N calls differ, first: <input>, <old answer>, <new answer>` |
| differs, no Recorded_Failure | `<Head_Line>: M of N calls differ` |
| not checked | `<Head_Line>: not checked: no test calls <pkg>` |
| error | `<Head_Line>: error: <step>` |
| note | `note: <name>: <detail>` or `note: <advisoryId>: attack inputs slow`, after the result line |
| status line | `<Head_Line>: <result> (<matched> of <replayed>)` |
| status, empty | `no checks yet` |
| why | the differs line (or `<repo>#<n>: no differing call`) then the note lines |
| no result | `no result for <repo>#<n>` |
| merged | `merged <repo>#<n> at <sha7>` |
| merge question | `<repo>#<n> has failed checks: <names>. Reply "merge <repo>#<n> confirm" within 30 minutes.` |
| refuse | `not merging <repo>#<n>: no result for head <sha7>` / `result is <result>` / `confirm came after 30 minutes` / `head changed from <sha7> to <sha7>` / `no pending question` |
| merge failed | `merge failed for <repo>#<n>: <status> <message>` |
| check now, tick | `checked <n>, skipped <n>`, then the listing error lines if any |
| listing error | `could not list <repo>: <status> <message>`, one line per repo; alone when nothing was checked |
| check busy | `a check is already running` |
| scan | `scan done: <n> death notices` |
| scan busy | `a scan is already running` |
| no app token | stderr only: `[chat] no app token, notification skipped` |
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

A `StepError` becomes an `error: <step>` Result, blocking further checks of that SHA. A `TokenFileError` is not a Result: the tick returns it, commands reply it, and scan logs it. A listing failure goes to the tick's `error` lines. Other GitHub errors in the tick loop are logged and retried; in a command they become its reply. Logs pass through `redact()`.

## Testing Strategy

Four end-to-end tests, no unit or property tests. `helpers.js` fails with `NIGHT_SHIFT_LICH_CLI is not set` when the variable is missing. The helper copies the fixture to a temp folder, writes the variable into `settings.json` `lichCli`, starts `backend/server.js` with `NIGHT_SHIFT_FIXTURES`, a test `KIROCREW_PROXY_SECRET`, `PORT` and a temporary `KIROCREW_HOME`, sends signed requests, and reads `outbox.jsonl`. Assertions use `strictEqual` on fixed strings and counts, never time. Run with `node --test test/e2e` on Node 22 and 24.

The fixture `base/` depends on `url-regex@5.0.0`, and its test calls `urlRegex` several ways, once with `{ strict: false }`. `head-same/` uses `file:vendor/url-regex-5.0.1.tgz`, 5.0.0 repacked with a new version. `head-bad/` uses `file:vendor/url-regex-5.0.2.tgz`, which changes only the `strict: false` path. `prs.json` holds `acme/demo#1` (same) and `acme/demo#2` (bad) by `dependabot[bot]`, plus one human pull request that must be ignored.

**Phase 1** calls `/api/tick` twice, sends `status`, then `check now` and expects `checked 0, skipped 2`. It asserts 2 result lines, the same and differs messages with N, M, input and answers fixed as literals from the first real fixture run (0 < M < N) with any `note:` lines, and 401 for an unsigned `/api/tick`.

**Phase 2** needs network (registry and advisory sources), noted in the file. It seeds `data/scan-last.json` as `{"version":1,"repos":{},"notices":{}}`, calls `/api/scan` twice, and asserts exactly one post, first line `Death notice: url-regex`, with the line `repos: acme/demo` and no `run:` line (Decision 28).

**Phase 3** sends `shim acme/demo#2` after the phase 1 state, with `NIGHT_SHIFT_SURGEON_CMD="node <fixture>/surgeon.js"`. The stand-in writes a Shim that restores the 5.0.0 answer for that one path. The test asserts the shim pushed message with N of N and exactly one `push` line.

**MCP** (`mcp.test.js`) spawns `node mcp/server.js` with `NIGHT_SHIFT_FIXTURES` (a temporary fixture copy), a temporary `KIROCREW_HOME`, `NIGHT_SHIFT_LICH_CLI` and no `KIROCREW_PROXY_SECRET`. It sends `initialize`, `notifications/initialized` and `tools/list`, then `tools/call` with `tick` (expects `checked 2, skipped 0`) and `status` (expects the two exact status lines), and asserts the reply texts. A text over 200 characters must return `isError: true`. The other tests keep their routes, and all run lich-cli 0.1.2.

Lint is `tsc -p .` then `node scripts/check-syntax.js`. Revivals are checked by hand, since the Catalogue has no items.

## Decisions

1. Crons message an agent, which calls the MCP tool with `tick` or `scan`, so all logic stays in tested backend code.
2. One job per agent.
3. Every route except `GET /health` checks `verifyProxy` and returns 401 on failure, including when the secret is unset.
4. Crew 0.14.0 gives the backend no SDK, so `gateway.js` uses `fetch` only and the package has no runtime dependency.
5. Code comes from the tarball API piped into `tar`, never `git clone`, so the token stays out of URLs and `.git/config`.
6. The GitHub token comes only from `tokenFile`, since the Crew `.env` does not reach the backend. A group or other mode bit is refused.
7. Children get an allowlisted Safe_Env, since watched repository tests are untrusted.
8. The Report is the only source of truth, since check exits non-zero when calls differ.
9. Differs uses the first Recorded_Failure; with none, the line ends after `calls differ`.
10. Advisory failures and non-pass safety entries are both Failed_Checks with one `note:` form, so `why` and the merge question treat them alike.
11. Rendering follows lich core's report shapes, reading object values by key.
12. Writes use a temp file and rename.
13. Merge passes the stored `sha`, and a confirm expires after 30 minutes or a head change, so the merged code is the checked code.
14. `scan-last.json` keeps tier and advisory ids per repo per package. A missing file is a silent baseline run.
15. One message per death notice.
16. The Catalogue shape is `{ formatVersion: 1, items[] }`, known only to `catalogue.js`; the override is `npm:<revival>@<latestVersion>`.
17. Revive targets the last notice's repos, uses a lockfile-only install with `--ignore-scripts`, and asks for confirm above one pull request.
18. The Shim push includes `package-lock.json`, because `npm ci` fails on a stale lockfile.
19. The shim loop stops after 3 tries and reports the shortest JSON input.
20. Fixture_Mode and `NIGHT_SHIFT_SURGEON_CMD` run every phase offline.
21. The fixture uses real `url-regex@5.0.0` and repacked tarballs, so counts are real.
22. Plain ESM JavaScript with JSDoc, checked by `tsc --noEmit --checkJs --strict` and `node --check`.
23. `engines.node` lives in `package.json` only; `app.json` declares `dependencies.commands`.
24. `permissions.api` lists the token, config and push routes.
25. Confirms live in memory.
26. The gateway and the UI use `/apps/lich-night-shift/api/<path>`, which arrives as `/api/<path>`. Agents use the MCP tool only, since their HTTP calls get 403.
27. The E2E helper signs requests itself with a test `KIROCREW_PROXY_SECRET`, using the formula in `gateway.js`.
28. lich-cli 0.1.1 scans `url-regex` 5.0.0 as tier `dead` with `recommended.fix` `revive` and no `command`, so the fixture notice has no `run:` line.
29. `lich check --new` copies only the Shim folder and sandboxes reads, so the backend copies the real new version into `.lich/shims/<pkg>/real/`, the Shim requires `./real`, and the Shim's `package.json` gets the dependencies of `real/`. A direct dependency is set to the Shim with `overrides.<pkg>` `$<pkg>` (else EOVERRIDE); a transitive one gets the override alone.
30. Each cron fires one agent turn, which costs credits, so the Inspector runs every 3600 s. `check now` and `tick` share one function and one lock.
31. Crew 0.14 has no app route to start an agent, so the Surgeon runs only through `surgeonCmd`. Without it `shim` changes nothing. `agents/surgeon.json` stays, unused.

32. Agents use a stdio MCP server in the package, since their HTTP calls get 403.
33. The server resolves imports with `import.meta.url`, so any working folder works.
34. Without the proxy secret the server reads `<dataDir>/config.json`, since it has no token for the config route.
35. `KIROCREW_HOME` defaults to `~/.kiro/crew` in `dataDir()`, so both processes share one folder.
36. A skipped notification logs to stderr only, since stdout carries JSON-RPC.
37. `withLock` checks pid and age, since two processes share the lock and a crash must not block checks.
38. `tick` and `scan` are chat commands sharing handlers with `check now`, giving one code path.
39. Listing failures are reported per repo, so a bad token no longer reads `checked 0, skipped 0`.
40. Long input returns `isError: true` with the reason.

## Needs the user

- **Notification channel and app token form**, checked at first install: that channel `results` is accepted by `/api/notifications/push`, and that `?token=<token>` works as stated for config and push.
- **MCP start**, checked at first install: whether Crew starts the MCP_Server with a working folder or needs an absolute path, and whether `config.json` is what the gateway config route serves.
- **Surgeon route**, open until Crew gives apps a way to start an agent.
- The app default `lichCli` stays `lich-cli@0.1.1`; only the tests use 0.1.2.
