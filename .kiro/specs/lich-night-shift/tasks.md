# Implementation Plan: Lich Night Shift

## Overview

Plain ESM JavaScript with JSDoc; only `backend/sdk.js` imports `@kirocrew/app-sdk`. Tasks in one wave own different files. Every non-milestone task ends with `npm run typecheck`, `npm run lint` and `npm run build:ui`. Each phase gets one end-to-end test (`node --test`, `strictEqual` on fixed values, never `deepStrictEqual` or `util.isDeepStrictEqual`, Node 22 and 24).

## Tasks

- [ ] 1. Scaffold the app
  - Owns: `package.json`, `tsconfig.json`, `types/kirocrew-app-sdk.d.ts`, `app.json`, `scripts/check-syntax.js`.
  - `package.json`: `"type": "module"`, `engines.node` `>=22.12`, no `dependencies`, devDependencies `typescript` and `@types/node` only (decision 4). Scripts: `typecheck` (`tsc -p .`), `lint` (`npm run typecheck && node scripts/check-syntax.js`), `build:ui` (Crew UI build to `ui/dist/index.mjs`, external `@kirocrew/app-sdk`, `react`, `react-dom`, `react/jsx-runtime`, `lucide-react`), `test` (`node --test test/e2e`).
  - `types/kirocrew-app-sdk.d.ts` loosely declares `verifyProxyRequest`, `sendNotification`, `dispatchAgent`, `getAppDataDir`, `getAppConfig`. `tsconfig.json`: `allowJs`, `checkJs`, `strict`, `noEmit`, includes the types file. `check-syntax.js` runs `node --check` on every `.js` file in `backend`, `scripts`, `test`, exiting non-zero on failure.
  - `app.json`, no `engines`: `setup.configSchema` with `repos` (list of `owner/name`), `chatTarget` (string), `lichCli` (string, default `npx -y lich-cli@0.1.1`). Agents from `agents/coroner.json`, `medium.json`, `inspector.json`, `surgeon.json`; skill `skills/night-shift`. Crons: `every` 600 with a message to Inspector; `cron_expr` `0 3 * * *` with a message to Coroner. Permissions: storage, cron, network, and `permissions.api` listing `/api/apps/lich-night-shift` plus the notification and dispatch prefixes `sdk.js` calls (decision 24). `dependencies.commands` `["node","npm","tar"]`.
  - _Requirements: 7.1, 7.3, 7.4, 7.5, 7.6, 11.10_

- [ ] 2. Core modules (parallel)
  - [ ] 2.1 Child process runner
    - Owns: `backend/runner.js`.
    - Exports `StepError` (with `step`), `safeEnv()`, `run(step, cmd, args, { cwd, timeoutMs })`, `lich(step, args, cwd)`, `log()`, `redact()`. `safeEnv()` builds a new object holding only `PATH`, `HOME`, `TMPDIR`, `LANG`, `NODE_*` and `npm_config_*`. `run` uses `shell: false` and `safeEnv()`, rejects with `StepError` on non-zero exit, timeout or spawn failure, and logs the last 2 KB of stderr. `lich` prepends the split `lichCli`. `log` applies `redact` (replaces the token value).
    - _Requirements: 2.6, 5.3, 7.2_
  - [ ] 2.2 GitHub client
    - Owns: `backend/github.js`.
    - `gh(method, path, body)` is the only reader of `process.env.GITHUB_TOKEN` and the only setter of `Authorization`. Exports the design's eight functions, from `listPulls` to `openPull`; `getFile` gives `null` on 404. In Fixture_Mode each export delegates to `fixtures.js`. No `git clone`; never log the redirect URL or put the token in URLs, arguments, logs or files.
    - _Requirements: 1.2, 1.4, 2.1, 4.5, 5.1, 5.2, 5.3, 5.4_
  - [ ] 2.3 Chat client
    - Owns: `backend/chat.js`.
    - `post(text)` calls `sdk.notify(text)`, or `fixtures.post(text)` in Fixture_Mode.
    - _Requirements: 3.4, 11.2_
  - [ ] 2.4 Fixture stand-ins and Outbox
    - Owns: `backend/fixtures.js`.
    - Same exports as `github.js`, plus `post(text)` and `getCatalogue()`. Pulls from `prs.json`. Default branch `main` and `baseSha` map to `base/`, each `headSha` to its `headDir`; copy with `fs.cp`, skipping `node_modules`. Catalogue from `catalogue.json`. Append the design's Outbox lines to `outbox.jsonl`; `push` is for `commitFiles` on an existing branch. No network requests.
    - _Requirements: 11.1, 11.2_
  - [ ] 2.5 Lockfile diff
    - Owns: `backend/lockfile.js`.
    - `diffOne(baseText, headText)` compares versions of every `packages` key `node_modules/<name>` or `.../node_modules/<name>`, grouped by name. Returns `{ pkg, old, new }` from the top-level entries when exactly one name differs, else `null`.
    - _Requirements: 1.5_
  - [ ] 2.6 Report to Result
    - Owns: `backend/report.js`.
    - `toRecord(report, meta)` returns the design's Result record from `totals.recordedMatched` and `totals.recordedReplayed`. Result `same` (replayed > 0, matched = replayed), `differs` (matched < replayed) or `not checked` (replayed = 0). `firstDiff = { input, oldAnswer, newAnswer }` rendered from the first `failures[]` entry whose `from` has `soulChecksum`, or `null`. `failedChecks`: `{ name, detail }` per `safety[]` entry not `pass`, and `{ name: advisoryId, detail: "attack inputs slow" }` per `advisories[]` entry with status `fail`. `errorRecord(meta, step)` gives `error: <step>`, counts 0, `firstDiff` `null`.
    - Rendering (Req 3.9). Object values are `{t:"object", v:[{key, value}]}`; read entries by key, never position. Input entries: `call`, `kind`, `exportPath` (optional string array), `member` (optional), `args` (array value), `failedThrough` (optional). Input: `member`, else `exportPath` joined `.`, then `(`, rendered `args` items joined `, `, `)`, e.g. `test("http://a.b")`. Answer from the outcome's `outcome` entry: `returned` renders `value`; `threw` gives `throws ` plus rendered `value`; `timeout`, `crashed`, `blocked`, `not-run` print the word.
    - `render(tagged)` handles each `t` as listed in the design's report.js section (`number` `v` printed as is, `error` and `regexp` from top-level fields, a `{hole: true}` array item an empty slot, any other tag `<t>`). Cut each rendered input and answer to 200 characters plus `...`.
    - `resultLines(record)`: prefix `<repo>#<n> <pkg> <old> -> <new>: ` then `N of N calls give the same answer`, `M of N calls differ, first: <input>, <old answer>, <new answer>` (M = replayed - matched; without `firstDiff` the line ends at `calls differ`), `not checked: no test calls <pkg>` or `error: <step>`; then `note: <name>: <detail>` per Failed_Check.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.9, 3.10, 3.11_
  - [ ] 2.7 Store
    - Owns: `backend/store.js`.
    - `readResults()`, `putResult(record)` keyed `<owner/name>#<n>@<sha>`, `hasResult(key)`, `latestFor(repo, n)`, `readScan()` (`null` when missing), `writeScan(state)`. Files `results.json` and `scan-last.json` with `"version": 1` under `sdk.dataDir()` (config `dataDir` in Fixture_Mode). Write to `<file>.tmp-<pid>`, rename; one promise chain serialises writes.
    - _Requirements: 1.6, 1.7, 3.7, 3.8_
  - [ ] 2.8 SDK wrapper and config
    - Owns: `backend/sdk.js`, `backend/config.js`.
    - `sdk.js`, the only `@kirocrew/app-sdk` import, runs `await import("@kirocrew/app-sdk")` once in try/catch. Exports `verifyProxy`, `notify`, `dispatchSurgeon`, `dataDir`, `readSettings`, each using the SDK call when present, else the fallback: gateway `http://localhost:<KIROCREW_PORT or 5476>`; `.app_secret` under `KIROCREW_APPS_HOME` or the default Crew apps home, exchanged at `POST /api/apps/lich-night-shift/token`; config `GET /api/apps/lich-night-shift/config`; `verifyProxy` checks `X-Crew-Proxy` `<timestamp>:<hex hmac>`, HMAC-SHA256 over `timestamp:method:/api/path[?query]:sha256(body)`, ±60 s, `crypto.timingSafeEqual`.
    - `config.js`: `loadConfig()` returns the design's shape from `readSettings()` and `dataDir()`. `lichCli` and `NIGHT_SHIFT_SURGEON_CMD` split on spaces. With `NIGHT_SHIFT_FIXTURES=<dir>`, settings come from `<dir>/settings.json` and `dataDir` is `<dir>/data`.
    - _Requirements: 4.2, 7.1, 7.2, 11.3_
  - [ ] 2.9 Fixture projects
    - Owns: `test/fixtures/night-shift/` except `surgeon.js`.
    - `settings.json`: `repos` `["acme/demo"]`, `chatTarget` `#deps`, `lichCli` (overwritten by the test). `base/` depends on `url-regex@5.0.0` from npm with a lockfile and `test/url.test.js` calling `urlRegex` several ways, once with `{ strict: false }`. `src/url-regex-5.0.1/` is 5.0.0 with a new version; `src/url-regex-5.0.2/` changes only the `strict: false` path, default regex source unchanged. Calls on the RegExp that `urlRegex({ strict: false })` returns are recorded too, so M may exceed 1. Pack them to `head-same/vendor/url-regex-5.0.1.tgz` and `head-bad/vendor/url-regex-5.0.2.tgz`; `head-same/` and `head-bad/` copy `base/` with `file:` dependencies and real lockfiles.
    - `prs.json`: `acme/demo#1` (head `same0001`, `head-same/`), `acme/demo#2` (head `bad00002`, `head-bad/`, branch `dependabot/npm_and_yarn/url-regex-5.0.2`), both by `dependabot[bot]`, one human pull request, a shared `baseSha`. `catalogue.json`: `{ "formatVersion": 1, "items": [] }`.
    - _Requirements: 11.1, 11.4_
  - [ ] 2.10 Skill and agents
    - Owns: `skills/night-shift/SKILL.md`, `agents/coroner.json`, `agents/medium.json`, `agents/inspector.json`, `agents/surgeon.json`.
    - `SKILL.md` frontmatter: name, description, triggers, always. Body: send messages starting `status`, `why`, `merge`, `revive all` or `shim` unchanged as `{"text": ...}` to `POST /api/apps/lich-night-shift/command`; show `reply` as is. Agent files have name, model, description, prompt, tools; Medium carries the Skill. Inspector calls `POST /tick`, Coroner `POST /scan`, each reporting the JSON reply. Surgeon reads the spec file, writes only `.lich/shims/<pkg>/package.json` and `index.js`, and stops.
    - _Requirements: 1.1, 4.1, 7.3, 8.1_
  - [ ] 2.11 Results page
    - Owns: `ui/src/index.jsx`, `ui/dist/index.mjs`.
    - Fetch `/apps/lich-night-shift/api/results` and render the design's UI page: `PageHeader`, `Card` with the table, `Badge`, and the `EmptyState` text.
    - _Requirements: 6.1, 6.2, 6.3_

- [ ] 3. Phase 1 flow
  - [ ] 3.1 Upgrade check
    - Owns: `backend/check.js`.
    - `checkUpgrade({ repo, n, baseSha, headSha, pkg })`: two temp folders, steps `download`, `npm ci base`, `npm ci head`, `record` (`lich record <pkg>` in Base_Copy), `check` (`lich check <pkg> --new <Head_Copy>/node_modules/<pkg> --json` in Base_Copy, output and exit code ignored; fails only if it cannot start or times out), `report` (read `<Base_Copy>/.lich/reports/<pkg>.json`). Delete both folders in `finally`. `prepareCopies` keeps the folders for the shim loop.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_
  - [ ] 3.2 Status, why and merge
    - Owns: `backend/commands.js`.
    - `handle(text)` returns the reply.
    - Replies use the design's Messages table word for word. status: one status line per latest Result, or the empty reply. why: the differs line (or no differing call) then note lines; no Result gives the no result reply.
    - merge reads the current head with `getPull`. `same` with no Failed_Check: merge with the stored sha. `same` with Failed_Checks: store a pending question in memory and ask it. Otherwise refuse: no result for the head, another result, confirm after 30 minutes, head changed, or no pending question. A GitHub error gives the merge failed reply.
    - _Requirements: 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10_
  - [ ] 3.3 Tick loop
    - Owns: `backend/tick.js`.
    - `tick()`: per repo, list pulls, keep `dependabot[bot]` and `renovate[bot]`, fetch both lockfiles, `diffOne`, skip on `null` or a stored Result. Else check, store, post `resultLines` joined by newlines. A `StepError` stores and posts `errorRecord`; lockfile fetch errors are logged and retried next tick. Returns `{ checked, skipped }`.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.7, 3.4_
  - [ ] 3.4 HTTP server
    - Owns: `backend/server.js`.
    - Read the body, then `verifyProxy(req)`; on failure return 401 `{"error":"unsigned"}` and run nothing. `POST /tick` returns `{"checked":n,"skipped":n}` or `{"busy":true}` (busy flag); `POST /command` returns `{"reply":...}`; `GET /results` returns `{"results":[...]}` newest first.
    - _Requirements: 1.1, 4.1, 4.2, 6.1_

- [ ] 4. Checkpoint: `npm run typecheck`, `npm run lint` and `npm run build:ui` pass; ask the user if questions arise.

- [ ] 5. Phase 1 end-to-end test
  - Owns: `test/e2e/helpers.js`, `test/e2e/phase1.test.js`.
  - Helpers fail at once with `NIGHT_SHIFT_LICH_CLI is not set` when it is missing, else copy the fixture to a temp folder, write the variable into `settings.json` `lichCli`, set `KIROCREW_APPS_HOME` to a temp folder holding `lich-night-shift/.app_secret` with the test secret (decision 27), start `backend/server.js` with it and `NIGHT_SHIFT_FIXTURES`, and read Outbox `text` values. `sign(method, path, body, secret)` builds `X-Crew-Proxy` by the 2.8 formula.
  - Call `/tick` twice, then `status`. Assert: exactly 2 result lines; `acme/demo#1 url-regex 5.0.0 -> 5.0.1: N of N calls give the same answer`; `acme/demo#2 url-regex 5.0.0 -> 5.0.2: M of N calls differ, first: <input>, <old answer>, <new answer>`; a line starting `note: redos: ` after each result line; unsigned `/tick` gets 401. No merge verdict. Take N, M, the input and both answers from the first real fixture run, accepting any M with 0 < M < N, then fix them as test literals.
  - _Requirements: 4.2, 11.5, 11.6, 11.9, 11.11, 11.12, 11.13_

- [ ] 6. Phase 1 milestone: `npm test` and `npm run lint` pass on Node 22 and 24; ask the user if questions arise.

- [ ] 7. Phase 2: death notices and revivals
  - [ ] 7.1 Catalogue parser
    - Owns: `backend/catalogue.js`.
    - `parseCatalogue(json)` rejects any `formatVersion` other than 1 and returns `Map<original, { revival, latestVersion }>` for items with `alive` true. `fetchCatalogue()` gets `https://lich-teal.vercel.app/api/catalogue`, or `fixtures.getCatalogue()`.
    - _Requirements: 9.1, 9.2_
  - [ ] 7.2 Nightly scan
    - Owns: `backend/scan.js`.
    - `scan()`: per repo, write default branch `package.json` and `package-lock.json` to a temp folder and run `lich scan --json` there, no install. Read `dead[]` as in the glossary. Compare each (repo, package) with `readScan()`: notice when newly `dead` or `fix-now`, or an advisory id is new; a package absent from an existing state had no tier. If `readScan()` is `null`, store a baseline and post nothing. Each notice is one post in the design's death notice form, `repos:` listing every Watched_Repo containing the package. Store the design's Scan state with `writeScan`. Returns `{ notices: n }`.
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8_
  - [ ] 7.3 README
    - Owns: `README.md`.
    - About 2 minute setup: install, set `repos`, `chatTarget`, optional `lichCli`, and set `GITHUB_TOKEN` for the Backend. Warn that Watched_Repo tests run as the gateway user with its file access, so watch only trusted repositories. List the chat commands. Leave a placeholder for a screenshot of a real chat result, captured by hand.
    - _Requirements: 7.7, 7.8_
  - [ ] 7.4 Revival pull requests
    - Owns: `backend/revive.js`.
    - `revive(pkg, confirmed)`, replies from the design's Messages table: no notice, or no Checked_Revival for `<pkg>`, gives that reply. Targets are the repos from the last notice. More than one, unconfirmed: the revive question. Per repo: download the default branch, set `overrides.<pkg>` to `npm:<revival>@<latestVersion>`, run `npm install --package-lock-only --ignore-scripts`, commit both files to `lich/revive-<pkg>`, open a pull request, one revived line per pull request.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_
  - [ ] 7.5 Wire phase 2
    - Owns: `backend/server.js`, `backend/commands.js`.
    - Add `POST /scan` (`{"notices":n}` or `{"busy":true}`, own busy flag), and `revive all <pkg>` plus `revive all <pkg> confirm`.
    - _Requirements: 8.1, 9.3_

- [ ] 8. Phase 2 end-to-end test
  - Owns: `test/e2e/phase2.test.js`.
  - A comment says the test needs network (registry and advisory sources). Seed `data/scan-last.json` as `{"version":1,"repos":{},"notices":{}}`, call `/scan` twice. Assert exactly one post, first line `Death notice: url-regex`, with the line `repos: acme/demo`.
  - _Requirements: 11.7, 11.9_

- [ ] 9. Phase 2 milestone: `npm test` and `npm run lint` pass on Node 22 and 24; ask the user if questions arise.

- [ ] 10. Phase 3 shims (stretch, only after tasks 6 and 9 pass)
  - [ ] 10.1 Shim loop
    - Owns: `backend/shim.js`.
    - `shim(repo, n)`: latest Result must be `differs`, else the shim refused reply (messages as in the design). `prepareCopies`. Up to 3 tries: write `<Head_Copy>/.lich/shim-spec.md` listing each differing call's input and answers; run `surgeonCmd` with the Safe_Env, spec path last and Head_Copy as cwd, or call `sdk.dispatchSurgeon`; add dependency `<pkg>-lich-real` with the head's spec, set `overrides.<pkg>` to `file:./.lich/shims/<pkg>`, run `npm install`, re-check with `--new <Head_Copy>/.lich/shims/<pkg>`; the next try gets only calls still differing. All same: push the Shim files, `package.json` and `package-lock.json` to the pull request branch and post shim pushed. After 3 tries: post shim gave up for the shortest `JSON.stringify(input)` (lowest position on a tie), push nothing.
    - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 11.3_
  - [ ] 10.2 Stand-in Surgeon
    - Owns: `test/fixtures/night-shift/surgeon.js`.
    - Writes `.lich/shims/url-regex/package.json` and `index.js`, which requires `url-regex-lich-real` and restores the 5.0.0 answer for the `strict: false` path.
    - _Requirements: 11.3_
  - [ ] 10.3 Wire shim command
    - Owns: `backend/commands.js`.
    - Add `shim <repo>#<n>`.
    - _Requirements: 4.1, 10.2_
  - [ ] 10.4 Phase 3 end-to-end test
    - Owns: `test/e2e/phase3.test.js`.
    - After phase 1 state, send `shim acme/demo#2` with `NIGHT_SHIFT_SURGEON_CMD="node <fixture>/surgeon.js"`. Assert `acme/demo#2 url-regex: shim gives the same answer on N of N calls, pushed to dependabot/npm_and_yarn/url-regex-5.0.2` with N the phase 1 literal, and exactly one `push` line whose `files` include `package-lock.json`.
    - _Requirements: 10.1, 11.8, 11.9_

- [ ] 11. Phase 3 milestone: `npm test` and `npm run lint` pass on Node 22 and 24; ask the user if questions arise.

## Notes

- Revivals are checked by hand against a sandbox repository.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "2.7", "2.8", "2.9", "2.10", "2.11"] },
    { "id": 2, "tasks": ["3.1", "3.2"] },
    { "id": 3, "tasks": ["3.3", "3.4"] },
    { "id": 4, "tasks": ["4"] },
    { "id": 5, "tasks": ["5"] },
    { "id": 6, "tasks": ["6"] },
    { "id": 7, "tasks": ["7.1", "7.2", "7.3"] },
    { "id": 8, "tasks": ["7.4"] },
    { "id": 9, "tasks": ["7.5"] },
    { "id": 10, "tasks": ["8"] },
    { "id": 11, "tasks": ["9"] },
    { "id": 12, "tasks": ["10.1", "10.2", "10.3"] },
    { "id": 13, "tasks": ["10.4"] },
    { "id": 14, "tasks": ["11"] }
  ]
}
```
