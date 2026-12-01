# Design Document: Lich Night Shift

## Overview

Night Shift is a Crew App with a plain Node backend, one chat skill, four agents, two crons and one UI page. Crons never run code themselves. Each cron sends a short message to an agent, and the agent calls one backend route. People talk to the Medium agent, whose skill forwards each command to a backend route through the gateway proxy. All real work (GitHub calls, child processes, storage, chat posts) happens in the backend, so it can be tested end to end in fixture mode without an agent or a network service other than the npm registry.

The backend is plain ESM JavaScript with JSDoc types. It uses only `node:` modules and the global `fetch`. Every module owns one concern, so tasks can build them in parallel against the interfaces below.

## Architecture

```mermaid
flowchart LR
  C1[cron every 600 s] --> I[Inspector] -->|POST /tick| B
  C2[cron 0 3 * * *] --> CO[Coroner] -->|POST /scan| B
  P[person in chat] --> M[Medium + night-shift skill] -->|POST /command| B
  UI[UI page] -->|GET /results| B
  B[Backend] --> GH[GitHub API]
  B --> N[gateway notification route]
  B --> K[child processes: npm, lich-cli, tar]
  B --> D[(Data_Folder)]
  B -.phase 3.-> S[Surgeon]
```

Every request reaches the backend through the gateway proxy and carries an `X-Crew-Proxy` signature. The backend checks it before routing.

## File layout

```
app.json                      manifest: settings, agents, crons, permissions, engines, commands
package.json                  "type": "module", scripts, devDependencies for type checking only
tsconfig.json                 allowJs, checkJs, strict, noEmit
backend/
  server.js                   HTTP server and route table
  proxy-auth.js               X-Crew-Proxy HMAC check
  config.js                   settings, env, fixture mode switch
  github.js                   GitHub client (pulls, contents, tarball, merge, Git Data API)
  chat.js                     post to Chat_Target through the notification route
  fixtures.js                 fixture-mode stand-ins for github.js, chat.js and the catalogue; Outbox writer
  runner.js                   child process runner, Safe_Env, Lich_CLI splitting
  lockfile.js                 one-package lockfile diff
  check.js                    one upgrade check: download, install, record, check, read Report
  report.js                   Report to Result record and message lines
  store.js                    results.json and scan-last.json, atomic writes
  tick.js                     phase 1 loop over Watched_Repos
  commands.js                 status, why, merge, confirm state
  scan.js                     phase 2 nightly scan and death notices
  catalogue.js                Catalogue parser (the only file that knows its shape)
  revive.js                   phase 2 revival pull requests
  shim.js                     phase 3 shim loop
skills/night-shift/SKILL.md   command list and the proxy route it calls
agents/coroner.md
agents/medium.md
agents/inspector.md
agents/surgeon.md
ui/src/index.jsx              results page source
ui/dist/index.mjs             committed build output from the Crew UI build
scripts/check-syntax.js       runs node --check on every source file
test/e2e/helpers.js           start backend in fixture mode, sign requests, read Outbox
test/e2e/phase1.test.js
test/e2e/phase2.test.js
test/e2e/phase3.test.js
test/fixtures/night-shift/
  settings.json               repos, chatTarget, lichCli for the tests
  prs.json
  catalogue.json
  base/                       package.json, package-lock.json, test/url.test.js
  head-same/                  same, with vendor/url-regex-5.0.1.tgz
  head-bad/                   same, with vendor/url-regex-5.0.2.tgz
  surgeon.js                  stand-in Surgeon for NIGHT_SHIFT_SURGEON_CMD
  src/url-regex-5.0.1/        unpacked sources the .tgz files are packed from
  src/url-regex-5.0.2/
README.md
```

## Components and interfaces

### server.js and proxy-auth.js

`server.js` reads the body, calls `verify(req, body)` from `proxy-auth.js`, and dispatches by method and path. `verify` computes HMAC-SHA256 over `<method>\n<path>\n<body>` with the proxy secret Crew gives the app, and compares with `crypto.timingSafeEqual`. A missing or wrong signature returns 401 with body `{"error":"unsigned"}` and nothing else runs. Tests sign requests with the same function and a test secret.

| Method | Path | Caller | Body | Reply |
| --- | --- | --- | --- | --- |
| POST | `/tick` | Inspector | none | `{"checked":n,"skipped":n}` or `{"busy":true}` |
| POST | `/scan` | Coroner | none | `{"notices":n}` or `{"busy":true}` |
| POST | `/command` | Skill | `{"text":"merge acme/demo#1"}` | `{"reply":"..."}` |
| GET | `/results` | UI page | none | `{"results":[record, ...]}` newest first |

`/tick` and `/scan` each hold an in-process busy flag, so a slow check never overlaps the next cron.

### config.js

Exports `loadConfig()` returning `{ repos, chatTarget, lichCli: string[], dataDir, fixtures: string | null, surgeonCmd: string[] | null }`. `lichCli` is split on spaces. In fixture mode, settings come from `<dir>/settings.json` and the Data_Folder is `<dir>/data` unless Crew sets one.

### github.js

All GitHub calls go through `gh(method, path, body)`, which is the only place that reads `GITHUB_TOKEN` and the only place the `Authorization` header is set. Exported functions:

- `listPulls(repo)`, `getPull(repo, n)`, `getDefaultBranch(repo)`
- `getFile(repo, path, ref)` returns text or `null` for 404
- `downloadTo(repo, sha, dir)` fetches `/tarball/<sha>` and pipes the body into `tar -xz --strip-components=1 -C <dir>`
- `merge(repo, n, sha)` calls `PUT /pulls/{n}/merge` with `{ sha }`
- `commitFiles(repo, branch, baseSha, files, message)` creates blobs, a tree with `base_tree`, a commit and the ref (or updates the ref for a push to an existing branch)
- `openPull(repo, head, base, title, body)`

The tarball endpoint redirects to a signed download URL. `fetch` drops `Authorization` on a cross-origin redirect, and the redirect URL is never logged.

### fixtures.js

When `fixtures` is set, `github.js`, `chat.js` and `catalogue.js` delegate to this module. `listPulls` reads `prs.json`. `getFile` and `downloadTo` map a SHA to a folder (`baseSha` to `base/`, each `headSha` to its `headDir`) and copy it with `fs.cp`, skipping `node_modules`. Posts, pull requests, merges and pushes append one JSON line to `outbox.jsonl`. No request leaves the machine except npm's own registry traffic.

### runner.js

`run(step, cmd, args, { cwd, timeoutMs })` spawns with `shell: false`, `env: safeEnv()`, and rejects with a `StepError` carrying `step` on non-zero exit, timeout or spawn failure. `safeEnv()` copies `process.env` and deletes `GITHUB_TOKEN`, `GH_TOKEN` and every key ending in `_TOKEN`. `lich(step, args, cwd)` prepends the split `lichCli`. Stderr tail (2 KB) goes to the log for debugging.

### lockfile.js

`diffOne(baseText, headText)` parses both lockfiles and compares the version of every `packages` key matching `node_modules/<name>` or `.../node_modules/<name>`, grouping by name. It returns `{ pkg, old, new }` taken from the top-level `node_modules/<pkg>` entries when exactly one name differs, else `null`.

### check.js

`checkUpgrade({ repo, n, baseSha, headSha, pkg })` makes two temp folders, downloads both, runs `npm ci` in each, runs `lich record <pkg>` in the Base_Copy, runs `lich check <pkg> --new <Head_Copy>/node_modules/<pkg> --json` ignoring its exit code and output, then reads `<Base_Copy>/.lich/reports/<pkg>.json`. It deletes both folders in a `finally` block and returns the parsed Report or throws `StepError`. Step names: `download`, `npm ci base`, `npm ci head`, `record`, `check`, `report`. The `check` step only fails if the process cannot start or times out.

### report.js

`toRecord(report, meta)` builds the Result record. `resultLines(record)` returns the result line followed by one `note:` line per failed Safety_Check. Answers and inputs are rendered with `JSON.stringify` and cut to 200 characters with `...`.

### store.js

`readResults()`, `putResult(record)`, `latestFor(repo, n)`, `readScan()`, `writeScan(state)`. Each write goes to `<file>.tmp-<pid>` and is renamed over the target. Writes are serialised through one promise chain.

### tick.js

For each Watched_Repo: list pulls, keep authors `dependabot[bot]` and `renovate[bot]`, fetch both lockfiles, run `diffOne`, skip if `null` or if a Result exists for the Result_Key, then check, store and post. Lockfile fetch errors are logged and the pull request is retried on the next tick, since no Result was stored.

### commands.js

Parses `text` and calls the right handler. The pending confirm map (`merge` and `revive`) lives in memory and is lost on restart, which only means the person asks again.

### scan.js, catalogue.js, revive.js, shim.js

Described under the phase flows below.

### Skill and agents

`SKILL.md` tells the Medium to send any message starting with `status`, `why`, `merge`, `revive all` or `shim` unchanged to `POST /api/apps/lich-night-shift/command` and to show the `reply` as is. The Inspector and Coroner prompts say to call one route and report the JSON reply. The Surgeon prompt says to read the spec file, write only `.lich/shims/<pkg>/package.json` and `index.js`, and stop.

### UI page

`ui/src/index.jsx` fetches `GET /results` and renders `PageHeader` ("Night Shift"), a `Card` with a table of repo, PR, package, `old -> new`, calls same (`matched of replayed`), result as a `Badge`, and time. With no records it renders `EmptyState` ("No checks yet. Night Shift looks for bot pull requests every 10 minutes."). The Crew UI build writes `ui/dist/index.mjs`, which is committed so installs need no build step.

## Phase flows

**Phase 1: check an upgrade.** Every 600 seconds the cron messages the Inspector, which calls `POST /tick`. The backend lists open pull requests in each Watched_Repo, keeps the bot ones, and uses the lockfile diff to find the one package that changed. For each Head_SHA without a stored Result, it downloads base and head code as tarballs, installs both with `npm ci`, records the base tests' calls with `lich record`, replays them with `lich check` against the head's installed package, and reads the Report from its fixed path. It stores one Result under `<owner/name>#<n>@<sha>` and posts the result line plus any `note:` lines. Any failed step stores `error: <step>` and posts it once. A person then uses `status`, `why` and `merge` in chat. Merge always re-reads the current head SHA from GitHub and passes the stored SHA to the merge call, so GitHub refuses if the branch moved in between.

**Phase 2: death notices and revivals.** At 03:00 the cron messages the Coroner, which calls `POST /scan`. For each Watched_Repo the backend fetches the default branch `package-lock.json` (and `package.json`) into a temp folder and runs `lich scan --json` there with the Safe_Env and no install. It merges all repos into one view per package, compares with `scan-last.json`, posts one message per package that is newly `dead` or has a reason string not seen before, then writes the new state, including the list of repos named in each notice. `revive all <pkg>` reads the Catalogue, picks the repos from the last notice for that package whose locked version the revival covers, asks for `confirm` if more than one pull request would open, and for each repo downloads the default branch, adds `overrides.<pkg>`, runs `npm install --package-lock-only --ignore-scripts`, commits both files to `lich/revive-<pkg>` through the Git Data API and opens a pull request.

**Phase 3: shims (stretch).** `shim <repo>#<n>` needs a latest Result of `differs`. The backend rebuilds both copies as in phase 1, writes a bugfix spec to `<Head_Copy>/.lich/shim-spec.md` listing each differing call (input, old answer, new answer), and dispatches the Surgeon, or runs `NIGHT_SHIFT_SURGEON_CMD` with the spec path as the last argument and the Head_Copy as working folder. The shim's `index.js` requires the real new version under the alias `<pkg>-lich-real`. The backend adds that alias as a dependency with the head's spec for the package, sets `overrides.<pkg>` to `file:./.lich/shims/<pkg>`, runs `npm install --ignore-scripts` with the Safe_Env, and re-runs the check with `--new <Head_Copy>/.lich/shims/<pkg>`. It loops at most 3 times, passing only the calls that still differ. On full agreement it pushes the shim files, `package.json` and `package-lock.json` to the pull request branch. After 3 failed tries it posts the still-differing call with the shortest `JSON.stringify(input)` (lowest index on a tie) and pushes nothing.

## Data models

### Result record (`results.json`)

```json
{
  "version": 1,
  "results": {
    "acme/demo#2@bad00002": {
      "repo": "acme/demo", "number": 2, "sha": "bad00002",
      "pkg": "url-regex", "old": "5.0.0", "new": "5.0.2",
      "matched": 3, "replayed": 4,
      "result": "differs",
      "firstDiff": { "k": 2, "input": "[\"http://a.b\"]", "oldAnswer": "true", "newAnswer": "false" },
      "failedSafety": [{ "name": "redos", "detail": "..." }],
      "time": "2026-11-02T03:10:00.000Z"
    }
  }
}
```

`result` is one of `same`, `differs`, `not checked`, `error: <step>`. For errors, counts are 0 and `firstDiff` is `null`.

### Scan state (`scan-last.json`)

```json
{
  "version": 1,
  "time": "2026-11-02T03:00:00.000Z",
  "packages": {
    "url-regex": { "tier": "dead", "reasons": ["..."], "repos": { "acme/demo": "5.0.0" },
                   "fix": "...", "command": "..." }
  },
  "notices": { "url-regex": { "repos": ["acme/demo"], "time": "2026-11-02T03:00:00.000Z" } }
}
```

A package counts as `dead` if any repo's scan gives it that tier. Reasons are the union across repos.

### Outbox line (`outbox.jsonl`)

```json
{"type":"post","target":"#deps","text":"..."}
{"type":"pull","repo":"acme/demo","branch":"lich/revive-url-regex","title":"...","files":["package.json","package-lock.json"]}
{"type":"merge","repo":"acme/demo","number":1,"sha":"same0001"}
{"type":"push","repo":"acme/demo","branch":"dependabot/npm_and_yarn/url-regex-5.0.2","files":[".lich/shims/url-regex/index.js",".lich/shims/url-regex/package.json","package.json","package-lock.json"]}
```

### Catalogue (assumed shape)

```json
{ "revivals": [ { "package": "url-regex", "checked": true, "from": ["5.0.0"], "override": "npm:url-regex-safe@4.0.0" } ] }
```

`catalogue.js` exports `parseCatalogue(json)` returning `Map<pkg, { from: string[] | null, override }>` with only `checked: true` entries. A missing `from` means every version.

## Messages

Variables are in angle brackets. `<sha7>` is the first 7 characters.

| When | Text |
| --- | --- |
| same | `<repo>#<n> <pkg> <old> -> <new>: N of N calls give the same answer` |
| differs | `<repo>#<n> <pkg> <old> -> <new>: call K of N differs: <input>, <old answer>, <new answer>` |
| not checked | `<repo>#<n> <pkg> <old> -> <new>: not checked: no test calls <pkg>` |
| error | `<repo>#<n> <pkg> <old> -> <new>: error: <step>` |
| safety note | `note: <name>: <detail>` (one per failed check, after the result line) |
| status line | `<repo>#<n> <pkg> <old> -> <new>: <result> (<matched> of <replayed>)` |
| status, empty | `no checks yet` |
| why | the differs line (or `<repo>#<n>: no differing call`) then the note lines |
| no result | `no result for <repo>#<n>` |
| merged | `merged <repo>#<n> at <sha7>` |
| merge question | `<repo>#<n> has failed safety checks: <names>. Reply "merge <repo>#<n> confirm" within 30 minutes to merge.` |
| refuse | `not merging <repo>#<n>: no result for head <sha7>` / `result is <result>` / `confirm came after 30 minutes` / `head changed from <sha7> to <sha7>` / `no pending question` |
| merge failed | `merge failed for <repo>#<n>: <status> <message>` |
| death notice | `Death notice: <pkg>` then lines `reason: <reasons joined by "; ">`, `repos: <a, b>`, `fix: <fix>`, `run: <command>` |
| no revival | `no checked revival in the catalogue for <pkg>` |
| no notice | `no death notice for <pkg> yet` |
| revive question | `revive all <pkg> would open <n> pull requests: <repos>. Reply "revive all <pkg> confirm" to open them.` |
| revived | `opened <repo>#<n>: revive <pkg>` (one line per pull request) |
| shim refused | `not shimming <repo>#<n>: result is <result>` |
| shim pushed | `<repo>#<n> <pkg>: shim gives the same answer on N of N calls, pushed to <branch>` |
| shim gave up | `<repo>#<n> <pkg>: shim still differs after 3 tries: <input>, <old answer>, <new answer>` |

K is the failure's 1-based index, or `matched + 1` when it has none.

## Error handling

Every child process step maps to a `StepError`; `check.js` turns it into an `error: <step>` Result, which blocks further checks of that SHA until the bot pushes a new head. GitHub errors in the tick loop are logged and retried next tick. GitHub errors inside a command become the command's reply. Temp folders are always removed. Logs pass through a `redact()` that replaces the token value if it ever appears, as a second guard after keeping it out of every call site.

## Testing Strategy

There are three end-to-end tests and no unit or property tests. Each test copies `test/fixtures/night-shift` to a temp folder, starts `backend/server.js` as a child with `NIGHT_SHIFT_FIXTURES` set, sends signed requests, and reads `outbox.jsonl`. Assertions use `strictEqual` on fixed strings and counts. Lines are compared by `text`, never by time. The tests run with `node --test test/e2e` on Node 22 and Node 24.

The fixture `base/` depends on `url-regex@5.0.0` from npm. Its test makes 4 fixed calls (`urlRegex({ exact: true }).test(s)` on 4 strings). `head-same/` depends on `file:vendor/url-regex-5.0.1.tgz`, which is 5.0.0 repacked with the version changed. `head-bad/` depends on `file:vendor/url-regex-5.0.2.tgz`, which changes one line so call 2 answers `false` instead of `true`. Tarballs (not folder links) are used so the lockfile records a real `version` under `node_modules/url-regex`. `prs.json` holds `acme/demo#1` (same) and `acme/demo#2` (bad), both by `dependabot[bot]`, plus one human pull request that must be ignored.

**Phase 1** calls `/tick` twice and then sends `status`. It asserts:

- exactly 2 result lines in the Outbox (the second tick checks nothing)
- `acme/demo#1 url-regex 5.0.0 -> 5.0.1: 4 of 4 calls give the same answer`
- `acme/demo#2 url-regex 5.0.0 -> 5.0.2: call 2 of 4 differs: <input>, true, false`, with `<input>` written into the test as the literal the fixture produces
- a line starting `note: redos: ` after each result line, because `url-regex` fails the redos check on both copies
- an unsigned `/tick` gets 401

It does not assert any merge verdict, since redos makes merge ask for `confirm` on both.

**Phase 2** calls `/scan` twice. It asserts exactly one post whose first line is `Death notice: url-regex` and whose `repos:` line is `repos: acme/demo`. The second scan adds no notice.

**Phase 3** runs after phase 1 state is in place and sends `shim acme/demo#2` with `NIGHT_SHIFT_SURGEON_CMD="node <fixture>/surgeon.js"`. The stand-in Surgeon writes a shim that returns `true` for the call 2 input. The test asserts `acme/demo#2 url-regex: shim gives the same answer on 4 of 4 calls, pushed to dependabot/npm_and_yarn/url-regex-5.0.2` and exactly one `push` line.

Between milestones, tasks end with `npm run lint` (`tsc -p .` then `node scripts/check-syntax.js`) and `npm run build:ui`. Revival pull requests are checked by hand against a sandbox repository, since the fixture cannot install an override target offline from the registry.

## Decisions

1. Crons send a message to an agent, and the agent calls `POST /tick` or `POST /scan`: crons cannot run code, and the routes keep all logic testable in the backend.
2. Inspector ticks, Coroner scans, Medium carries the chat skill, Surgeon writes shims: one narrow job per agent keeps prompts short.
3. The skill forwards raw command text to one backend route: parsing stays in tested code, not in a prompt.
4. Every route checks the `X-Crew-Proxy` HMAC and returns 401 when unsigned (Req 4.2, kept): the backend can trigger merges, so nothing outside the proxy may reach it.
5. Code comes from the tarball API piped into `tar`: no `git clone`, so the token never lands in a remote URL or `.git/config`.
6. Child processes get the Safe_Env without `GITHUB_TOKEN`, `GH_TOKEN` or any `*_TOKEN`: test code from a public repository is untrusted.
7. Only pull requests that change exactly one package name in the lockfile qualify: the Report and the message describe one package.
8. The Report is read from `.lich/reports/<pkg>.json`, and the check step's output and exit code are ignored: one fixed source of truth, and a non-zero exit is normal when calls differ.
9. K is the failure's index or `matched + 1`; failed Safety_Checks add `note: <name>: <detail>` lines; a failed step posts `error: <step>` once: fixed, testable text.
10. `results.json` is keyed `<owner/name>#<n>@<sha>` and written by temp file and rename; `scan-last.json` is written the same way: a crash never leaves half a file.
11. Merge uses `PUT /pulls/{n}/merge` with the stored `sha`, and a `confirm` word expires after 30 minutes or a head change: the merged code is always the code that was checked.
12. A package is newly dead when its tier became `dead`, has a new advisory when a reason string is new, and gets one message with first line `Death notice: <pkg>`: simple rules with no repeat posts.
13. Revive targets the repos from the last death notice for that package (Req 9.1, kept): the notice is what the person just read, so the command acts on exactly that list.
14. Revive sets `overrides`, runs `npm install --package-lock-only --ignore-scripts`, commits through the Git Data API to `lich/revive-<pkg>`, asks for `confirm` above one pull request, and replies plainly when the Catalogue has nothing: no scripts run, no clone, no surprise batch.
15. The shim loop stops after 3 tries and reports the call with the shortest JSON input: bounded agent cost, and the shortest case is easiest to read.
16. `NIGHT_SHIFT_FIXTURES` swaps GitHub, chat and the Catalogue for files and an Outbox, and `NIGHT_SHIFT_SURGEON_CMD` swaps the Surgeon for a script: the whole flow runs locally with fixed results.
17. Fixtures use `url-regex@5.0.0` from npm and repacked 5.0.1 and 5.0.2 tarballs via `file:`: a real package with a known redos issue and a controlled answer change.
18. Plain ESM JavaScript with JSDoc, checked by `tsc --noEmit --checkJs --strict`; lint is that plus `node --check`; tests use `node --test` and `strictEqual` on fixed strings: no build step for the backend and no test library.
19. `engines.node` is `>=22.12` and the required commands are `node`, `npm` and `tar`: that Node line loads ESM and has a stable test runner on both 22 and 24.
20. Settings are `repos`, `chatTarget` and `lichCli`; permissions are storage, cron, network and API access to the notification route and `/api/apps/lich-night-shift`: the least the app needs.
21. The Catalogue shape is assumed to be `{ revivals: [{ package, checked, from, override }] }` and only `catalogue.js` knows it, with the fixture `catalogue.json` matching: when the real shape is known, one function changes.
22. Pending confirms live in memory: a restart only means asking again, and it avoids a third data file.
23. `typescript` and `@types/node` are dev dependencies used only by `npm run lint`: Req 7.6 is read as no runtime dependency.

## Needs the user

- **Catalogue shape.** The real JSON shape is unknown. The assumed shape is in decision 21.
- **Death-notice threads.** The gateway notification API has no thread parameter, so each package gets one standalone message for now.
- **Report path and fields with `--json`.** Assumed `.lich/reports/<pkg>.json` with `totals`, `failures` and `safety`, and scan output with `tier`, `reasons`, `fix` and `command`. The phase 1 `<input>` literal and the redos check name depend on this.
- **`GITHUB_TOKEN` in the backend env.** The design assumes Crew passes the `.env` value into the backend process.
- **Surgeon dispatch.** The listed API permissions do not include a route for dispatching an agent. Phase 3 needs one, or the Surgeon must be reached through the notification route.
- **Shim push contents.** The design pushes `package-lock.json` with the shim, beyond Req 10.6, because `npm ci` fails on a stale lockfile.
- **Dev dependencies.** Confirm that `typescript` and `@types/node` as dev dependencies are acceptable under Req 7.6.
