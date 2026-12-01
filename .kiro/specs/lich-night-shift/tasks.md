# Implementation Plan: Lich Night Shift

## Overview

Plain ESM JavaScript with JSDoc, only `node:` modules and global `fetch`. Each task lists the files it owns; tasks in one wave own different files and code against the interfaces given here. Between milestones a task ends with `npm run lint` and `npm run build:ui`. Each phase gets one end-to-end test (`node --test`, `strictEqual` on fixed strings, never `deepStrictEqual` or `util.isDeepStrictEqual`, passing on Node 22 and 24). Phase 3 is stretch and starts only after the phase 1 and phase 2 tests pass.

## Tasks

- [ ] 1. Scaffold the app and config
  - Owns: `package.json`, `tsconfig.json`, `app.json`, `scripts/check-syntax.js`, `backend/config.js`.
  - `package.json`: `"type": "module"`, `engines.node` `>=22.12`, devDependencies `typescript` and `@types/node` only. Scripts: `typecheck` (`tsc -p .`), `lint` (`npm run typecheck && node scripts/check-syntax.js`), `build:ui` (Crew UI build, `ui/src/index.jsx` to `ui/dist/index.mjs`), `test` (`node --test test/e2e`).
  - `tsconfig.json`: `allowJs`, `checkJs`, `strict`, `noEmit`. `check-syntax.js` runs `node --check` on every `.js` file in `backend`, `scripts`, `test` and exits non-zero on failure.
  - `app.json`: `setup.configSchema` with `repos` (list of `owner/name`), `chatTarget` (string), `lichCli` (string, default `npx lich-cli@0.1.0`). Agents Coroner, Medium, Inspector, Surgeon. Crons: every 600 seconds to Inspector, `0 3 * * *` to Coroner. Permissions: storage, cron, network, API access to the notification route and `/api/apps/lich-night-shift` only. Required commands `node`, `npm`, `tar`.
  - `config.js`: `loadConfig()` returns `{ repos, chatTarget, lichCli: string[], dataDir, fixtures, surgeonCmd, proxySecret }`. `lichCli` and `NIGHT_SHIFT_SURGEON_CMD` split on spaces. With `NIGHT_SHIFT_FIXTURES=<dir>`, settings come from `<dir>/settings.json` and data goes to `<dir>/data` unless Crew sets a folder.
  - Ends with `npm run lint`.
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 11.10_

- [ ] 2. Core modules (parallel)
  - [ ] 2.1 Child process runner
    - Owns: `backend/runner.js`.
    - Exports `StepError` (with `step`), `safeEnv()`, `run(step, cmd, args, { cwd, timeoutMs })`, `lich(step, args, cwd)`, `log()`, `redact()`. `safeEnv()` copies `process.env` without `GITHUB_TOKEN`, `GH_TOKEN` or any key ending `_TOKEN`. `run` uses `shell: false`, `env: safeEnv()`, rejects with `StepError` on non-zero exit, timeout or spawn failure, logs the last 2 KB of stderr. `lich` prepends `lichCli`. `log` passes text through `redact`, which replaces the token value.
    - _Requirements: 2.6, 5.3, 7.2_
  - [ ] 2.2 GitHub client
    - Owns: `backend/github.js`.
    - `gh(method, path, body)` is the only reader of `GITHUB_TOKEN` and the only setter of `Authorization`. Exports `listPulls`, `getPull(repo, n)`, `getDefaultBranch`, `getFile(repo, path, ref)` (`null` on 404), `downloadTo(repo, sha, dir)` (`/tarball/<sha>` piped to `tar -xz --strip-components=1 -C <dir>`), `merge(repo, n, sha)` (`PUT /pulls/{n}/merge` with `{ sha }`), `commitFiles(repo, branch, baseSha, files, message)` (blobs, tree with `base_tree`, commit, create or update ref), `openPull(repo, head, base, title, body)`. In fixture mode each export delegates to the same name in `fixtures.js`. No `git clone`; never log the redirect URL; the token stays out of URLs, arguments, logs and files.
    - _Requirements: 1.2, 1.4, 2.1, 4.5, 5.1, 5.2, 5.3, 5.4_
  - [ ] 2.3 Chat client
    - Owns: `backend/chat.js`.
    - `post(text)` sends to `chatTarget` through the gateway notification route, or calls `fixtures.post(text)` in fixture mode.
    - _Requirements: 3.4, 11.2_
  - [ ] 2.4 Fixture stand-ins and Outbox
    - Owns: `backend/fixtures.js`.
    - Same exports as `github.js`, plus `post(text)` and `getCatalogue()`. Pulls come from `prs.json`. Default branch is `main`, mapped to `base/`. `baseSha` maps to `base/`, each `headSha` to its `headDir`; copy with `fs.cp`, skipping `node_modules`. Catalogue from `catalogue.json`. Append to `outbox.jsonl`: `{"type":"post","target","text"}`, `{"type":"pull","repo","branch","title","files"}` from `openPull`, `{"type":"merge","repo","number","sha"}`, and `{"type":"push","repo","branch","files"}` when `commitFiles` updates an existing branch. No network requests.
    - _Requirements: 11.1, 11.2_
  - [ ] 2.5 Lockfile diff
    - Owns: `backend/lockfile.js`.
    - `diffOne(baseText, headText)` compares versions of every `packages` key `node_modules/<name>` or `.../node_modules/<name>`, grouped by name. Returns `{ pkg, old, new }` from the top-level entries when exactly one name differs, else `null`.
    - _Requirements: 1.5_
  - [ ] 2.6 Report to Result
    - Owns: `backend/report.js`.
    - `toRecord(report, meta)` returns `{ repo, number, sha, pkg, old, new, matched, replayed, result, firstDiff, failedSafety, time }`, from `totals.recordedMatched` and `totals.recordedReplayed`. Result `same` (replayed > 0, matched = replayed), `differs` (matched < replayed) or `not checked` (replayed = 0). `firstDiff = { k, input, oldAnswer, newAnswer }` from `failures[0]`; `k` is its 1-based index or `matched + 1`. `failedSafety` holds `{ name, detail }` for each safety entry not `pass`. `errorRecord(meta, step)` gives `error: <step>`, counts 0, `firstDiff` `null`.
    - `resultLines(record)`: prefix `<repo>#<n> <pkg> <old> -> <new>: ` then `N of N calls give the same answer`, `call K of N differs: <input>, <old answer>, <new answer>`, `not checked: no test calls <pkg>` or `error: <step>`; then one `note: <name>: <detail>` per failed check. Values via `JSON.stringify`, cut to 200 characters plus `...`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_
  - [ ] 2.7 Store
    - Owns: `backend/store.js`.
    - `readResults()`, `putResult(record)` keyed `<owner/name>#<n>@<sha>`, `hasResult(key)`, `latestFor(repo, n)`, `readScan()`, `writeScan(state)`. Files `results.json` and `scan-last.json` with `"version": 1`. Write to `<file>.tmp-<pid>`, then rename; one promise chain serialises writes.
    - _Requirements: 1.6, 1.7, 3.7, 3.8_
  - [ ] 2.8 Proxy signature
    - Owns: `backend/proxy-auth.js`.
    - `sign(secret, method, path, body)`: HMAC-SHA256 hex over `<method>\n<path>\n<body>`. `verify(req, body)` checks the `X-Crew-Proxy` header with `crypto.timingSafeEqual`.
    - _Requirements: 4.2_
  - [ ] 2.9 Fixture projects
    - Owns: `test/fixtures/night-shift/` except `surgeon.js`.
    - `settings.json`: `repos` `["acme/demo"]`, `chatTarget` `#deps`. `base/` depends on `url-regex@5.0.0` with a lockfile and `test/url.test.js` making 4 fixed calls `urlRegex({ exact: true }).test(s)`. `src/url-regex-5.0.1/` is 5.0.0 with the version changed; `src/url-regex-5.0.2/` changes one line so call 2 answers `false`. Pack them to `head-same/vendor/url-regex-5.0.1.tgz` and `head-bad/vendor/url-regex-5.0.2.tgz`; `head-same/` and `head-bad/` copy `base/` with `file:` dependencies and real lockfiles.
    - `prs.json`: `acme/demo#1` (head `same0001`, `head-same/`), `acme/demo#2` (head `bad00002`, `head-bad/`, branch `dependabot/npm_and_yarn/url-regex-5.0.2`), both by `dependabot[bot]`, one human pull request, a shared `baseSha`. `catalogue.json`: `{"revivals":[{"package":"url-regex","checked":true,"from":["5.0.0"],"override":"npm:url-regex-safe@4.0.0"}]}`.
    - _Requirements: 11.1, 11.4_
  - [ ] 2.10 Skill and agent prompts
    - Owns: `skills/night-shift/SKILL.md`, `agents/coroner.md`, `agents/medium.md`, `agents/inspector.md`, `agents/surgeon.md`.
    - Skill (on Medium): send messages starting `status`, `why`, `merge`, `revive all` or `shim` unchanged as `{"text": ...}` to `POST /api/apps/lich-night-shift/command`, show `reply` as is. Inspector calls `POST /tick`, Coroner `POST /scan`, each reporting the JSON reply. Surgeon reads the spec file, writes only `.lich/shims/<pkg>/package.json` and `index.js`, and stops.
    - _Requirements: 1.1, 4.1, 8.1_
  - [ ] 2.11 Results page
    - Owns: `ui/src/index.jsx`, `ui/dist/index.mjs`.
    - Fetch `GET /results`. `PageHeader` "Night Shift"; `Card` with a table of repo, PR, package, `old -> new`, calls same (`matched of replayed`), result as `Badge`, time. Empty: `EmptyState` "No checks yet. Night Shift looks for bot pull requests every 10 minutes." Commit the build. Ends with `npm run build:ui`.
    - _Requirements: 6.1, 6.2, 6.3_

- [ ] 3. Phase 1 flow
  - [ ] 3.1 Upgrade check
    - Owns: `backend/check.js`.
    - `checkUpgrade({ repo, n, baseSha, headSha, pkg })`: two temp folders, steps `download`, `npm ci base`, `npm ci head`, `record` (`lich record <pkg>` in Base_Copy), `check` (`lich check <pkg> --new <Head_Copy>/node_modules/<pkg> --json` in Base_Copy, output and exit code ignored), `report` (read `<Base_Copy>/.lich/reports/<pkg>.json`). Delete both folders in `finally`. Also export `prepareCopies` that keeps the folders, for the shim loop.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_
  - [ ] 3.2 Status, why and merge
    - Owns: `backend/commands.js`.
    - `handle(text)` returns the reply.
    - status: `<repo>#<n> <pkg> <old> -> <new>: <result> (<matched> of <replayed>)` per latest Result, or `no checks yet`. why: the differs line (or `<repo>#<n>: no differing call`) then note lines; no Result: `no result for <repo>#<n>`.
    - merge reads the current head with `getPull`. `same`, no failed safety: merge with the stored sha, reply `merged <repo>#<n> at <sha7>`. `same` with failed safety: store a pending question, reply `<repo>#<n> has failed safety checks: <names>. Reply "merge <repo>#<n> confirm" within 30 minutes to merge.` Refusals start `not merging <repo>#<n>: ` and end `no result for head <sha7>`, `result is <result>`, `confirm came after 30 minutes`, `head changed from <sha7> to <sha7>` or `no pending question`. GitHub error: `merge failed for <repo>#<n>: <status> <message>`. Pending confirms are an in-memory map.
    - _Requirements: 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10_
  - [ ] 3.3 Tick loop
    - Owns: `backend/tick.js`.
    - `tick()`: per repo, list pulls, keep `dependabot[bot]` and `renovate[bot]`, fetch both lockfiles, `diffOne`, skip on `null` or a stored Result. Else check, store, post `resultLines` joined by newlines. A `StepError` stores and posts `errorRecord`. Lockfile fetch errors are logged and retried next tick. Returns `{ checked, skipped }`.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 2.7, 3.4_
  - [ ] 3.4 HTTP server
    - Owns: `backend/server.js`.
    - Read body, `verify`; unsigned gets 401 `{"error":"unsigned"}`. `POST /tick` returns `{"checked":n,"skipped":n}` or `{"busy":true}` (busy flag); `POST /command` returns `{"reply":...}`; `GET /results` returns `{"results":[...]}` newest first.
    - _Requirements: 1.1, 4.1, 4.2, 6.1_

- [ ] 4. Checkpoint: `npm run lint` and `npm run build:ui` pass; ask the user if questions arise.

- [ ] 5. Phase 1 end-to-end test
  - Owns: `test/e2e/helpers.js`, `test/e2e/phase1.test.js`.
  - Helpers copy the fixture to a temp folder, start `backend/server.js` with `NIGHT_SHIFT_FIXTURES` and a test secret, sign requests with `sign`, and read Outbox `text` values.
  - Call `/tick` twice, then `status`. Assert: exactly 2 result lines; `acme/demo#1 url-regex 5.0.0 -> 5.0.1: 4 of 4 calls give the same answer`; `acme/demo#2 url-regex 5.0.0 -> 5.0.2: call 2 of 4 differs: <input>, true, false` with `<input>` the literal the fixture produces; a line starting `note: redos: ` after each result line; unsigned `/tick` gets 401. No merge verdict.
  - _Requirements: 4.2, 11.5, 11.6, 11.9_

- [ ] 6. Phase 1 milestone: `npm test` and `npm run lint` pass on Node 22 and 24; ask the user if questions arise.

- [ ] 7. Phase 2: death notices and revivals
  - [ ] 7.1 Catalogue parser
    - Owns: `backend/catalogue.js`.
    - `parseCatalogue(json)` returns `Map<pkg, { from, override }>` for `checked: true` entries; missing `from` means every version. `fetchCatalogue()` gets `https://lich-teal.vercel.app/api/catalogue`, or `fixtures.getCatalogue()`.
    - _Requirements: 9.1, 9.2_
  - [ ] 7.2 Nightly scan
    - Owns: `backend/scan.js`.
    - `scan()`: per repo, put default branch `package-lock.json` and `package.json` in a temp folder and run `lich scan --json` there, no install. Per package: `dead` if any repo says so, reasons unioned, repo to version map, `fix`, `command`. Newly `dead` or a new reason string: post `Death notice: <pkg>`, `reason: <reasons joined by "; ">`, `repos: <a, b>`, `fix: <fix>`, `run: <command>` and record `notices.<pkg> = { repos, time }`. Then `writeScan`. Returns `{ notices: n }`.
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.6_
  - [ ] 7.3 README
    - Owns: `README.md`.
    - Setup in about 2 minutes: install, set `repos`, `chatTarget`, optional `lichCli`, add `GITHUB_TOKEN` to the Crew `.env`. List the chat commands. Leave a placeholder for a screenshot of a real chat result, captured by hand.
    - _Requirements: 7.7_
  - [ ] 7.4 Revival pull requests
    - Owns: `backend/revive.js`.
    - `revive(pkg, confirmed)`: no notice: `no death notice for <pkg> yet`. Repos from the last notice whose version is in `from`; none: `no checked revival in the catalogue for <pkg>`. More than one, unconfirmed: `revive all <pkg> would open <n> pull requests: <repos>. Reply "revive all <pkg> confirm" to open them.` Per repo: download the default branch, set `overrides.<pkg>`, run `npm install --package-lock-only --ignore-scripts`, commit both files to `lich/revive-<pkg>`, open a pull request, reply `opened <repo>#<n>: revive <pkg>`.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_
  - [ ] 7.5 Wire phase 2
    - Owns: `backend/server.js`, `backend/commands.js`.
    - Add `POST /scan` with its own busy flag, and `revive all <pkg>` plus `revive all <pkg> confirm`. Ends with `npm run lint`.
    - _Requirements: 8.1, 9.3_

- [ ] 8. Phase 2 end-to-end test
  - Owns: `test/e2e/phase2.test.js`.
  - Call `/scan` twice. Assert exactly one post with first line `Death notice: url-regex` and the line `repos: acme/demo`.
  - _Requirements: 11.7, 11.9_

- [ ] 9. Phase 2 milestone: `npm test` and `npm run lint` pass on Node 22 and 24; ask the user if questions arise.

- [ ] 10. Phase 3 shims (stretch, only after tasks 6 and 9 pass)
  - [ ] 10.1 Shim loop
    - Owns: `backend/shim.js`.
    - `shim(repo, n)`: latest Result must be `differs`, else `not shimming <repo>#<n>: result is <result>`. Build copies with `prepareCopies`. Up to 3 tries: write `<Head_Copy>/.lich/shim-spec.md` listing each differing call; run `surgeonCmd` (spec path last, Head_Copy as cwd) or dispatch the Surgeon; add dependency `<pkg>-lich-real` with the head's spec, set `overrides.<pkg>` to `file:./.lich/shims/<pkg>`, run `npm install --ignore-scripts`, re-check with `--new <Head_Copy>/.lich/shims/<pkg>`. All same: push the shim files, `package.json` and `package-lock.json` to the pull request branch and post `<repo>#<n> <pkg>: shim gives the same answer on N of N calls, pushed to <branch>`. After 3 tries: post `<repo>#<n> <pkg>: shim still differs after 3 tries: <input>, <old answer>, <new answer>` for the shortest `JSON.stringify(input)` (lowest index on a tie), push nothing.
    - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 11.3_
  - [ ] 10.2 Stand-in Surgeon
    - Owns: `test/fixtures/night-shift/surgeon.js`.
    - Writes `.lich/shims/url-regex/package.json` and `index.js`, which requires `url-regex-lich-real` and returns `true` for the call 2 input.
    - _Requirements: 11.3_
  - [ ] 10.3 Wire shim command
    - Owns: `backend/commands.js`.
    - Add `shim <repo>#<n>`. Ends with `npm run lint`.
    - _Requirements: 4.1, 10.2_
  - [ ] 10.4 Phase 3 end-to-end test
    - Owns: `test/e2e/phase3.test.js`.
    - After phase 1 state, send `shim acme/demo#2` with `NIGHT_SHIFT_SURGEON_CMD="node <fixture>/surgeon.js"`. Assert `acme/demo#2 url-regex: shim gives the same answer on 4 of 4 calls, pushed to dependabot/npm_and_yarn/url-regex-5.0.2` and exactly one `push` line.
    - _Requirements: 10.1, 11.8, 11.9_

- [ ] 11. Phase 3 milestone: `npm test` and `npm run lint` pass on Node 22 and 24; ask the user if questions arise.

## Notes

- No unit or property tests; the three end-to-end tests are the only tests.
- The proxy secret, port and data folder variables follow the Crew docs and are read only in `config.js`.
- Revival pull requests are checked by hand against a sandbox repository.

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
