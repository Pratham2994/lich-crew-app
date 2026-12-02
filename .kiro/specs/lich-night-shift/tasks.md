# Implementation Plan: Lich Night Shift

## Overview

Plain ESM JavaScript with JSDoc. Tasks 1 to 11 are built. Task 12 aligns the app with Crew 0.14.0 (no SDK, proxy-signed requests, notifications, token file). The three existing end-to-end tests (`node --test`, `strictEqual` on fixed values, Node 22 and 24) stay the only tests.

## Tasks

- [x] 1. Scaffold the app
  - Owns: `package.json`, `tsconfig.json`, `types/kirocrew-app-sdk.d.ts`, `app.json`, `scripts/check-syntax.js`.
  - Scripts `typecheck`, `lint`, `build:ui`, `test`; no runtime dependencies.
  - _Requirements: 7.1, 7.3, 7.4, 7.5, 7.6, 11.9_

- [x] 2. Core modules (parallel)
  - [x] 2.1 Child process runner
    - Owns: `backend/runner.js`. Safe_Env child runner, `StepError`, `redact`.
    - _Requirements: 2.5, 5.3_
  - [x] 2.2 GitHub client
    - Owns: `backend/github.js`. Contents, tarball, merge, Git Data API calls; fixture delegation.
    - _Requirements: 1.2, 1.3, 2.1, 4.5, 5.1, 5.2, 5.3, 5.4_
  - [x] 2.3 Chat client
    - Owns: `backend/chat.js`. `post(text)`.
    - _Requirements: 3.4_
  - [x] 2.4 Fixture stand-ins and Outbox
    - Owns: `backend/fixtures.js`. Offline GitHub, catalogue and Outbox.
    - _Requirements: 11.1, 11.2_
  - [x] 2.5 Lockfile diff
    - Owns: `backend/lockfile.js`. `diffOne`.
    - _Requirements: 1.4, 1.5_
  - [x] 2.6 Report to Result
    - Owns: `backend/report.js`. `toRecord`, `render`, `resultLines`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.8, 3.9, 3.10_
  - [x] 2.7 Store
    - Owns: `backend/store.js`. `results.json` and `scan-last.json`.
    - _Requirements: 1.5, 3.7_
  - [x] 2.8 SDK wrapper and config
    - Owns: `backend/sdk.js`, `backend/config.js`. Replaced in task 12.1.
    - _Requirements: 7.1, 11.3_
  - [x] 2.9 Fixture projects
    - Owns: `test/fixtures/night-shift/` except `surgeon.js`.
    - _Requirements: 11.1, 11.4_
  - [x] 2.10 Skill and agents
    - Owns: `skills/night-shift/SKILL.md`, `agents/*.json`.
    - _Requirements: 4.1, 7.2_
  - [x] 2.11 Results page
    - Owns: `ui/src/index.jsx`, `ui/dist/index.mjs`.
    - _Requirements: 6.1, 6.2_

- [x] 3. Phase 1 flow
  - [x] 3.1 Upgrade check
    - Owns: `backend/check.js`. `checkUpgrade`.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.6, 2.7_
  - [x] 3.2 Status, why and merge
    - Owns: `backend/commands.js`. `handle(text)`.
    - _Requirements: 4.3, 4.4, 4.5, 4.6, 4.7, 4.8_
  - [x] 3.3 Tick loop
    - Owns: `backend/tick.js`. `tick()`.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 3.4_
  - [x] 3.4 HTTP server
    - Owns: `backend/server.js`. Routes and signature check.
    - _Requirements: 1.1, 4.2, 6.1_

- [x] 4. Checkpoint: `npm run typecheck`, `npm run lint` and `npm run build:ui` pass.

- [x] 5. Phase 1 end-to-end test
  - Owns: `test/e2e/helpers.js`, `test/e2e/phase1.test.js`.
  - _Requirements: 4.2, 11.5, 11.8, 11.10, 11.11_

- [x] 6. Phase 1 milestone: `npm test` and `npm run lint` pass on Node 22 and 24.

- [x] 7. Phase 2: death notices and revivals
  - [x] 7.1 Catalogue parser
    - Owns: `backend/catalogue.js`.
    - _Requirements: 9.1, 9.2_
  - [x] 7.2 Nightly scan
    - Owns: `backend/scan.js`.
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.6, 8.7_
  - [x] 7.3 README
    - Owns: `README.md`. Setup, chat commands.
    - _Requirements: 7.5_
  - [x] 7.4 Revival pull requests
    - Owns: `backend/revive.js`.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_
  - [x] 7.5 Wire phase 2
    - Owns: `backend/server.js`, `backend/commands.js`. `/scan`, `revive all`.
    - _Requirements: 8.1, 9.3_

- [x] 8. Phase 2 end-to-end test
  - Owns: `test/e2e/phase2.test.js`.
  - _Requirements: 11.6, 11.8_

- [x] 9. Phase 2 milestone: `npm test` and `npm run lint` pass on Node 22 and 24.

- [x] 10. Phase 3 shims (stretch, only after tasks 6 and 9 pass)
  - [x] 10.1 Shim loop
    - Owns: `backend/shim.js`.
    - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6_
  - [x] 10.2 Stand-in Surgeon
    - Owns: `test/fixtures/night-shift/surgeon.js`.
    - _Requirements: 11.3_
  - [x] 10.3 Wire shim command
    - Owns: `backend/commands.js`.
    - _Requirements: 4.1, 10.1_
  - [x] 10.4 Phase 3 end-to-end test
    - Owns: `test/e2e/phase3.test.js`.
    - _Requirements: 11.7, 11.8_

- [x] 11. Phase 3 milestone: `npm test` and `npm run lint` pass on Node 22 and 24.

- [ ] 12. Crew 0.14 gateway alignment
  - The sub-tasks own separate files. Wave 0 sub-tasks import across each other (`gateway.js` replaces `sdk.js`), so typecheck passes only once 12.1 to 12.6 are all done; run it at the end of 12.7.
  - [ ] 12.1 Gateway module
    - Owns: `backend/gateway.js` (new), `backend/config.js`, `backend/runner.js`, `tsconfig.json`. Delete `backend/sdk.js` and `types/kirocrew-app-sdk.d.ts`; remove `"types"` from `include` in `tsconfig.json`, which then lists only existing folders.
    - `gateway.js` uses `fetch` only and exports:
      - `verifyProxy(req, body)`, synchronous. Header `x-kirocrew-proxy` is `<ts>:<hex hmac>`. HMAC-SHA256 with `process.env.KIROCREW_PROXY_SECRET` over `<ts>:<method>:<req.url>:<sha256 hex of body>`. `<ts>` is in seconds, within 60 s of now. Compare with `crypto.timingSafeEqual`. Returns false for a missing header, bad shape, wrong length or unset secret.
      - `getToken()`: `POST <KIROCREW_GATEWAY_ORIGIN>/api/apps/lich-night-shift/token` with header `X-App-Secret: <secret>`, no body, reply `{ token, expires_in }`. Cached and renewed 60 s before expiry.
      - `readSettings()`: `GET <origin>/api/apps/lich-night-shift/config?token=<token>`.
      - `notify(title, body)`: `POST <origin>/api/notifications/push?token=<token>` with JSON `{ "channel": "results", "title", "body" }`.
      - `dataDir()`: `process.env.KIROCREW_HOME + "/apps/lich-night-shift/data"`.
    - `config.js`: `loadConfig()` returns `{ repos, lichCli, tokenFile, surgeonCmd, dataDir, fixtures }`. `lichCli` is an array split on spaces. `tokenFile` defaults to `~/.config/lich-night-shift/github-token` with `~` expanded. `surgeonCmd` is an array: `NIGHT_SHIFT_SURGEON_CMD` overrides the setting, and it is an empty array when neither is set. No `chatTarget`. Fixture_Mode reads `<dir>/settings.json` and uses `<dir>/data`, as now.
    - `runner.js`: export `setSecret(value)`; `redact()` replaces that value, and `process.env.GITHUB_TOKEN` if present, with `***`.
    - _Requirements: 4.2, 5.3, 7.1, 11.3, 11.10_
  - [ ] 12.2 Server, commands and tick
    - Owns: `backend/server.js`, `backend/commands.js`, `backend/tick.js`.
    - `server.js`: listen on `process.env.PORT` (8787 only when unset) at `127.0.0.1`. `GET /health` is unsigned and replies `{"ok":true}`. Every other route reads the body, calls `verifyProxy(req, body)` from `./gateway.js` and replies 401 `{"error":"unsigned"}` on failure, running nothing. Routes are exactly `/api/tick`, `/api/scan`, `/api/command`, `/api/results`. Strip the query before routing, but sign over `req.url` as received. Remove the old `/api/apps` prefix handling.
    - `tick.js`: the busy guard sits inside `tick()`, which returns `{ busy: true }` while a tick runs. It catches `TokenFileError` (exported by `github.js`), logs it and returns `{ checked, skipped, error: <message> }`.
    - `commands.js`: `check now` (case-insensitive, two words) runs `tick()` and replies `checked <n>, skipped <n>`, `a check is already running`, or the error message. `handle()` catches `TokenFileError` from any command and replies with its message. The shim surgeon message lives in `shim.js`.
    - _Requirements: 1.1, 4.1, 4.2, 4.9, 4.10, 5.5_
  - [ ] 12.3 GitHub, chat, fixtures and store
    - Owns: `backend/github.js`, `backend/chat.js`, `backend/fixtures.js`, `backend/store.js`, `test/fixtures/night-shift/settings.json`.
    - `github.js`: export `class TokenFileError`. `gh()` and the `downloadTo` request read the token from `config.tokenFile` with `fs.stat` and `fs.readFile` on each call (caching by mtime is fine). If `stat.mode & 0o077` is set, throw `TokenFileError(\`GitHub token file ${path} must be mode 600 (it is ${(stat.mode & 0o777).toString(8)})\`)`. A missing file throws `TokenFileError(\`GitHub token file ${path} not found\`)`. No message holds the contents. Call `runner.setSecret(token)` after reading. The token goes only in the `Authorization` header. Fixture_Mode never reads the file. Remove all `GITHUB_TOKEN` env use.
    - `chat.js`: `post(text)`. In Fixture_Mode write the whole text to the Outbox. Otherwise split at the first newline into `title` and `body` and call `gateway.notify(title, body)`. A failure is logged as `[chat] post failed: <message>` and swallowed.
    - `fixtures.js`: the post line is `{ "type": "post", "text": <whole text> }`, with no target.
    - `store.js`: import `dataDir` from `./gateway.js`.
    - `settings.json`: remove `chatTarget`; keep `repos` and `lichCli`.
    - _Requirements: 3.4, 5.1, 5.2, 5.3, 5.5, 11.2_
  - [ ] 12.4 Shim without dispatch
    - Owns: `backend/shim.js`, `agents/surgeon.json`.
    - Remove the `dispatchSurgeon` import and fallback. First, before any download, when `config.surgeonCmd` is empty, `shim()` replies exactly `shim needs the surgeonCmd setting: Crew 0.14 has no app route to start an agent` and changes nothing.
    - `agents/surgeon.json`: the prompt notes the agent is unused until Crew gives apps an agent route. Keep the file valid.
    - _Requirements: 10.1, 10.7_
  - [ ] 12.5 Manifest, skill, agent prompts and README
    - Owns: `app.json`, `skills/night-shift/SKILL.md`, `agents/inspector.json`, `agents/coroner.json`, `agents/medium.json`, `README.md`, `package.json` (only if needed).
    - `app.json`: remove `chatTarget` from `configSchema` and `required` (`required: ["repos"]`). Add `tokenFile` (string, default `~/.config/lich-night-shift/github-token`) and `surgeonCmd` (string). Inspector cron `every` 3600; keep the Coroner cron. Add `"notifications": { "channels": [ { "id": "results", "name": "Night Shift results", "defaultPriority": "default" } ] }`. `permissions.api` is `["/api/apps/lich-night-shift", "/api/notifications/push"]`. Keep `backend.routes` as the manifest's route base and `healthCheck` `/health`.
    - Skill and agent prompts call `POST /apps/lich-night-shift/api/command`, `/tick` and `/scan` under that same base, never the `/api/apps/` form. Skill triggers add `check now`.
    - `README.md`: token file setup (`mkdir -p ~/.config/lich-night-shift`, write the token, `chmod 600`; a fine-grained token limited to the watched repositories, contents and pull requests read and write). Remove `GITHUB_TOKEN` and `chatTarget` wording. Say results arrive in the Crew notification bell and the channels the owner connects, the Inspector runs hourly, `check now` runs it at once, and `shim` needs the `surgeonCmd` setting. Run `node ~/.kiro/skills/plain-writing/scripts/slop.js README.md` and fix what it flags.
    - _Requirements: 1.1, 7.1, 7.3, 7.5, 7.6, 8.1_
  - [ ] 12.6 UI
    - Owns: `ui/src/index.jsx`, `ui/dist/index.mjs`.
    - The empty state says "every hour" instead of "every 10 minutes". Keep the fetch of `/apps/lich-night-shift/api/results`. Rebuild with `npm run build:ui`.
    - _Requirements: 6.1, 6.2_
  - [ ] 12.7 E2E helpers and tests
    - Owns: `test/e2e/helpers.js`, `test/e2e/phase1.test.js`, `test/e2e/phase2.test.js`, `test/e2e/phase3.test.js`. No new test files.
    - Helper: `sign` builds `X-KiroCrew-Proxy` as `<ts>:<hex hmac>` over `<ts>:<method>:<path+query>:<sha256 hex of body>`. Start the backend with `KIROCREW_PROXY_SECRET` (a test secret), `PORT` (a free port), a temporary `KIROCREW_HOME` and `NIGHT_SHIFT_FIXTURES`. No `.app_secret` file and no `KIROCREW_APPS_HOME`. Call `/api/<path>`. Keep the `NODE_TEST_CONTEXT` removal.
    - Phase 1: after the two ticks send `check now` and expect the reply `checked 0, skipped 2`. An unsigned `/api/tick` still gets 401.
    - Phase 3: inside the one test, also start a second backend without `NIGHT_SHIFT_SURGEON_CMD`, send `shim acme/demo#2`, expect the reply `shim needs the surgeonCmd setting: Crew 0.14 has no app route to start an agent`, and check the Outbox gains no `push` line.
    - Literals stay plain; `strictEqual` only.
    - _Requirements: 4.2, 4.9, 4.10, 10.7, 11.8, 11.10_

- [ ] 13. Gateway alignment milestone: lint, build:ui and all three E2E tests pass on Node 22 and 24 with NIGHT_SHIFT_LICH_CLI="npx -y lich-cli@0.1.1"

## Notes

- Check revivals by hand on a sandbox repository.
- Check the `results` channel and the `?token=` form on a first real install.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["12.1", "12.2", "12.3", "12.4", "12.5", "12.6"] },
    { "id": 1, "tasks": ["12.7"] },
    { "id": 2, "tasks": ["13"] }
  ]
}
```
