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

- [x] 12. Crew 0.14 gateway alignment
  - The sub-tasks own separate files. Typecheck passes only once 12.1 to 12.6 are done; run it at the end of 12.7.
  - [x] 12.1 Gateway module
    - Owns: `backend/gateway.js` (new), `backend/config.js`, `backend/runner.js`, `tsconfig.json`. Delete `backend/sdk.js` and `types/kirocrew-app-sdk.d.ts`; remove `"types"` from `include`.
    - `gateway.js` uses `fetch` only and exports `verifyProxy(req, body)` (synchronous; `<ts>:<hex hmac>` over `<ts>:<method>:<req.url>:<sha256 hex of body>`, `<ts>` within 60 s, `timingSafeEqual`, false on any bad input), `getToken()`, `readSettings()`, `notify(title, body)` and `dataDir()`, with the routes in the Glossary.
    - `config.js`: `loadConfig()` returns `{ repos, lichCli, tokenFile, surgeonCmd, dataDir, fixtures }`. `lichCli` and `surgeonCmd` are arrays; `NIGHT_SHIFT_SURGEON_CMD` overrides the setting. `tokenFile` defaults to `~/.config/lich-night-shift/github-token`. Fixture_Mode reads `<dir>/settings.json`.
    - `runner.js`: `setSecret(value)`; `redact()` replaces it, and `process.env.GITHUB_TOKEN` if present, with `***`.
    - _Requirements: 4.2, 5.3, 7.1, 11.3, 11.10_
  - [x] 12.2 Server, commands and tick
    - Owns: `backend/server.js`, `backend/commands.js`, `backend/tick.js`.
    - `server.js`: listen on `process.env.PORT` (8787 when unset) at `127.0.0.1`. `GET /health` is unsigned. Every other route calls `verifyProxy` and replies 401 `{"error":"unsigned"}` on failure. Routes are `/api/tick`, `/api/scan`, `/api/command`, `/api/results`; sign over `req.url` as received.
    - `tick.js`: the busy guard sits in `tick()`, which returns `{ busy: true }` while running, and catches `TokenFileError` (from `github.js`) into `{ checked, skipped, error }`.
    - `commands.js`: `check now` runs `tick()` and replies `checked <n>, skipped <n>`, `a check is already running`, or the error message. `handle()` replies a `TokenFileError` message.
    - _Requirements: 1.1, 4.1, 4.2, 4.9, 4.10, 5.5_
  - [x] 12.3 GitHub, chat, fixtures and store
    - Owns: `backend/github.js`, `backend/chat.js`, `backend/fixtures.js`, `backend/store.js`, `test/fixtures/night-shift/settings.json`.
    - `github.js`: export `class TokenFileError`. Each call reads the token file after `fs.stat`. A mode with `0o077` bits throws `TokenFileError(\`GitHub token file ${path} must be mode 600 (it is ${octal})\`)`; a missing file throws `... not found`. No message holds the contents. Call `runner.setSecret(token)`. The token goes only in `Authorization`. Fixture_Mode never reads the file. Remove `GITHUB_TOKEN` use.
    - `chat.js`: `post(text)` writes the whole text to the Outbox in Fixture_Mode, else calls `gateway.notify(firstLine, otherLines)`. A failure logs `[chat] post failed: <message>`.
    - `fixtures.js`: post line `{ "type": "post", "text": <whole text> }`. `store.js` imports `dataDir` from `./gateway.js`. `settings.json` drops `chatTarget`.
    - _Requirements: 3.4, 5.1, 5.2, 5.3, 5.5, 11.2_
  - [x] 12.4 Shim without dispatch
    - Owns: `backend/shim.js`, `agents/surgeon.json`.
    - Remove `dispatchSurgeon`. When `config.surgeonCmd` is empty, `shim()` replies `shim needs the surgeonCmd setting: Crew 0.14 has no app route to start an agent` before any download. The Surgeon prompt notes the agent is unused.
    - _Requirements: 10.1, 10.7_
  - [x] 12.5 Manifest, skill, agent prompts and README
    - Owns: `app.json`, `skills/night-shift/SKILL.md`, `agents/inspector.json`, `agents/coroner.json`, `agents/medium.json`, `README.md`, `package.json` (only if needed).
    - `app.json`: drop `chatTarget`; `required: ["repos"]`; add `tokenFile` and `surgeonCmd`; Inspector cron `every` 3600; the `results` notification channel; `permissions.api` is `["/api/apps/lich-night-shift", "/api/notifications/push"]`.
    - Prompts and skill use the `/apps/lich-night-shift/api/` routes (replaced by task 14). README: token file setup with `chmod 600`, notifications, hourly Inspector, `check now`, `surgeonCmd`; run the plain-writing checker.
    - _Requirements: 1.1, 7.1, 7.3, 7.5, 7.6, 8.1_
  - [x] 12.6 UI
    - Owns: `ui/src/index.jsx`, `ui/dist/index.mjs`.
    - The empty state says "every hour". Rebuild with `npm run build:ui`.
    - _Requirements: 6.1, 6.2_
  - [x] 12.7 E2E helpers and tests
    - Owns: `test/e2e/helpers.js`, `test/e2e/phase1.test.js`, `test/e2e/phase2.test.js`, `test/e2e/phase3.test.js`.
    - Helper `sign` builds the proxy header as in 12.1 and starts the backend with `KIROCREW_PROXY_SECRET`, `PORT`, a temporary `KIROCREW_HOME` and `NIGHT_SHIFT_FIXTURES`. Phase 1 adds `check now` expecting `checked 0, skipped 2`. Phase 3 starts a second backend without a surgeon command and expects the `shim needs the surgeonCmd setting` reply and no `push` line.
    - _Requirements: 4.2, 4.9, 4.10, 10.7, 11.8, 11.10_

- [x] 13. Gateway alignment milestone: lint, build:ui and all three E2E tests pass on Node 22 and 24 with NIGHT_SHIFT_LICH_CLI="npx -y lich-cli@0.1.1"

- [ ] 14. MCP server for agents
  - Agent HTTP calls get 403, so agents use a stdio MCP server. Sub-tasks own separate files; typecheck passes once 14.1 to 14.5 are done.
  - [ ] 14.1 Lock and config
    - Owns: `backend/lock.js` (new), `backend/config.js`, `backend/gateway.js`.
    - `withLock(name, fn)` creates `<dataDir>/<name>.lock` with flag `wx`, holding pid and time. It replaces a lock when `process.kill(pid, 0)` throws or the lock is over 30 minutes old. Otherwise it returns `{ busy: true }` without running `fn`. It removes the lock in `finally`.
    - `config.js`: when `KIROCREW_PROXY_SECRET` is unset and Fixture_Mode is off, read settings from `$KIROCREW_HOME/apps/lich-night-shift/data/config.json`, with the same defaults.
    - `gateway.js`: `dataDir()` defaults `KIROCREW_HOME` to `~/.kiro/crew`. `notify()` returns at once when `KIROCREW_PROXY_SECRET` is unset.
    - _Requirements: 12.4, 12.6, 12.7, 12.8_
  - [ ] 14.2 Tick, scan and chat
    - Owns: `backend/tick.js`, `backend/scan.js`, `backend/chat.js`.
    - `tick()` runs under `withLock("tick")` and returns `{ busy: true }` when locked. For each repo whose listing fails it collects `could not list <repo>: <message>`, the message being `<status> <apiMessage>` from the GitHubError. It returns `{ checked, skipped, error }` with the lines joined by newlines. A TokenFileError message wins over them.
    - `scan()` runs under `withLock("scan")` and returns `{ notices }` or `{ busy: true }`.
    - `chat.post` with `KIROCREW_PROXY_SECRET` unset and Fixture_Mode off logs `[chat] no app token, notification skipped` to stderr once per post and skips. Otherwise it is unchanged.
    - _Requirements: 1.6, 12.6, 12.7, 12.8_
  - [ ] 14.3 Commands and server
    - Owns: `backend/commands.js`, `backend/server.js`.
    - New commands `tick` and `scan`. `check now` and `tick` share one function: the line `checked <n>, skipped <n>`, then the error lines, and no counts line when checked + skipped is 0 and there are errors. A busy tick replies `a check is already running`.
    - `scan` replies `scan done: <n> death notices`, `a scan is already running`, or the TokenFileError message.
    - Remove the scan busy flag from `server.js`. `/api/tick` and `/api/scan` map `{ busy: true }` as before.
    - _Requirements: 1.6, 4.9, 4.10, 12.3, 12.8_
  - [ ] 14.4 MCP server
    - Owns: `mcp/server.js` (new).
    - Plain Node, `node:` modules only. It imports `../backend/commands.js` through `import.meta.url`. It reads stdin, one JSON message per line, and writes one JSON line per reply. Logs go to stderr only; run `grep -rn "console.log\|process.stdout" backend mcp` and fix any hit that the server can reach.
    - `initialize` echoes the client's `protocolVersion`, with `capabilities { tools: {} }` and `serverInfo { name: "night-shift", version }`. `tools/list` returns one tool `night_shift_command` with `inputSchema { type: "object", properties: { text: { type: "string", maxLength: 200 } }, required: ["text"] }`.
    - `tools/call` needs that name and a string `text` of at most 200 characters, else it replies `isError: true` with the reason. Otherwise it replies `{ content: [{ type: "text", text: <handle(text)> }], isError: false }`.
    - A message without `id` gets no reply, including `notifications/initialized`. `ping` gets an empty result, an unknown method error -32601, a non-JSON line error -32700.
    - _Requirements: 12.1, 12.2, 12.4, 12.5, 12.6_
  - [ ] 14.5 Manifest, agents, skill and README
    - Owns: `app.json`, `agents/medium.json`, `agents/inspector.json`, `agents/coroner.json`, `skills/night-shift/SKILL.md`, `README.md`.
    - `app.json` adds `"mcpServers": {"night-shift": {"command": "node", "args": ["mcp/server.js"], "autoApprove": ["night_shift_command"]}}`.
    - The three agents set `tools` to `["@kirocrew-core", "@night-shift"]`. Medium calls `night_shift_command` with the user's text, Inspector with `tick`, Coroner with `scan`, and each shows the reply as is. No prompt or skill text gives HTTP routes, tokens or secrets.
    - The skill keeps its `check now` trigger and adds `tick` and `scan` wording.
    - README: a short section on the MCP server and the data-folder `config.json`, and that the Inspector runs hourly. Run `node ~/.kiro/skills/plain-writing/scripts/slop.js README.md` and fix what it flags.
    - _Requirements: 7.5, 12.4, 12.9, 12.10, 12.11_
  - [ ] 14.6 MCP end-to-end test and run
    - Owns: `test/e2e/mcp.test.js` (new). Additive changes to `helpers.js` are allowed; the phase tests must keep passing.
    - Spawn `node mcp/server.js` with `NIGHT_SHIFT_FIXTURES` (a temporary fixture copy), a temporary `KIROCREW_HOME`, `NIGHT_SHIFT_LICH_CLI` and no `KIROCREW_PROXY_SECRET`. Send `initialize`, `notifications/initialized` and `tools/list`, then `tools/call` with `tick` (expect `checked 2, skipped 0`) and `status` (expect the two exact status lines). A text over 200 characters must return `isError: true`. Use `strictEqual` on fixed literals.
    - Then run typecheck, lint, `build:ui` and all four E2E tests on Node 22 and 24 with `NIGHT_SHIFT_LICH_CLI="npx -y lich-cli@0.1.2"`. If 0.1.2 changes a pinned literal in a phase test, report it and do not edit outside `test/e2e`.
    - _Requirements: 11.8, 11.10, 11.11, 11.12, 12.1, 12.2, 12.6_

- [ ] 15. MCP milestone: lint, build:ui and all four E2E tests pass on Node 22 and 24 with NIGHT_SHIFT_LICH_CLI="npx -y lich-cli@0.1.2"

## Notes

- Check revivals by hand on a sandbox repository.
- Check the `results` channel and the `?token=` form on a first real install.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["14.1", "14.2", "14.3", "14.4", "14.5"] },
    { "id": 1, "tasks": ["14.6"] },
    { "id": 2, "tasks": ["15"] }
  ]
}
```
