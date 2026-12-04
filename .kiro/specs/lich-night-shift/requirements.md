# Requirements Document

## Introduction

Lich Night Shift is a Kiro Crew App: phase 1 replays test calls on bot upgrades, phase 2 posts death notices and revivals, phase 3 (stretch) writes shims.

## Glossary

- **Night_Shift**: the Crew App.
- **Gateway**: the Kiro Crew 0.14.0 gateway, forwarding `/apps/lich-night-shift/api/<path>` as `/api/<path>`.
- **Backend**: its Node process on `process.env.PORT`, using only `node:` modules and global `fetch`.
- **Skill**: the `night-shift` chat skill folder, telling Medium to call the `night_shift_command` tool.
- **Inspector**, **Coroner**, **Medium**, **Surgeon**: the hourly, nightly, chat and shim agents.
- **Proxy_Check**: verification of header `X-KiroCrew-Proxy`, `<ts>:<hex hmac>`, the HMAC being SHA-256 over `<ts>:<method>:<target>:<sha256 hex of body>` with `process.env.KIROCREW_PROXY_SECRET`. `<ts>` is in seconds, within 60 seconds of now; `<target>` is the path and query received.
- **App_Token**: the `token` from `POST <KIROCREW_GATEWAY_ORIGIN>/api/apps/lich-night-shift/token` with header `X-App-Secret: <KIROCREW_PROXY_SECRET>` and no body (reply `{ token, expires_in }`), sent as `?token=<token>` and renewed before it expires.
- **Post**: `POST <KIROCREW_GATEWAY_ORIGIN>/api/notifications/push?token=<token>` with JSON `{ "channel": "results", "title": <first line>, "body": <other lines> }`.
- **Lich_CLI**: the `lichCli` setting split on spaces.
- **Watched_Repo**: an `owner/name` in the `repos` setting.
- **Bot_PR**: an open Watched_Repo pull request by `dependabot[bot]` or `renovate[bot]`.
- **Qualifying_PR**: a Bot_PR where exactly one package name changes version between base and head `package-lock.json` `packages` entries keyed `node_modules/<name>`.
- **<pkg>**: that package, versioned by its top-level `node_modules/<name>` entry.
- **Base_Copy**, **Head_Copy**: temporary folders of base and head code.
- **Report**: `.lich/reports/<pkg>.json` in the Base_Copy.
- **Recorded_Failure**: a Report `failures[]` entry (`from`, `input`, `oldOutcome`, `newOutcome`) whose `from` has `soulChecksum`, not `variant`.
- **Tagged_Value**: a Report value like `{"t":"boolean","v":true}`.
- **Failed_Check**: a Report `safety[]` entry whose status is not `pass`, or `advisories[]` entry with status `fail`.
- **Result**: `same`, `differs`, `not checked` or `error: <step>`.
- **Data_Folder**: `$KIROCREW_HOME/apps/lich-night-shift/data`.
- **Head_Line**: `<repo>#<n> <pkg> <old> -> <new>`.
- **Result_Key**: `<owner/name>#<n>@<sha>`.
- **Safe_Env**: only `PATH`, `HOME`, `TMPDIR`, `LANG`, `NODE_*` and `npm_config_*` from the Backend environment.
- **Token_File**: the `tokenFile` setting, default `~/.config/lich-night-shift/github-token`, holding the GitHub token.
- **Scan**: `Lich_CLI scan --json` on a Watched_Repo's default branch lockfile. The Backend reads `data.dead[]` entries `{ name, tier, reasons[{kind, advisories[{id}]}], recommended{fix, command?} }`, tier `dead`, `fix-now`, `plan` or `fine`.
- **Catalogue**: `https://lich-teal.vercel.app/api/catalogue`, giving `items[{original, revival, latestVersion, alive}]`.
- **Checked_Revival**: a Catalogue item whose `original` is <pkg> and `alive` is true.
- **Shim**: `.lich/shims/<pkg>/` wrapping the new version for recorded calls.
- **Surgeon_Cmd**: `process.env.NIGHT_SHIFT_SURGEON_CMD`, else the `surgeonCmd` setting.
- **MCP_Server**: `mcp/server.js`, a stdio MCP server in plain Node (`node:` modules only): JSON-RPC 2.0, one message per line, methods initialize, notifications/initialized, tools/list, tools/call and ping; logs to stderr only.
- **Fixture_Mode**, **Outbox**: on when `NIGHT_SHIFT_FIXTURES=<dir>` is set; `<dir>/outbox.jsonl`.

## Requirements

### Requirement 1: Watch pull requests

**User Story:** As a maintainer, I want upgrades found unaided.

#### Acceptance Criteria

1. THE Night_Shift SHALL declare a cron with `every` 3600, a message and agent Inspector, which SHALL call the `night_shift_command` tool with `tick`.
2. WHEN `POST /api/tick` is called, THE Backend SHALL list each Watched_Repo's open Bot_PRs.
3. WHEN a Bot_PR is found, THE Backend SHALL fetch its base and head `package-lock.json` via the GitHub contents API.
4. IF a Bot_PR changes zero or several package names, THEN THE Backend SHALL skip it.
5. WHEN a Qualifying_PR's Head_SHA has no Result under its Result_Key, THE Backend SHALL check it.
6. IF listing a Watched_Repo's pull requests fails, THEN THE Backend SHALL reply `could not list <repo>: <message>` instead of `checked 0, skipped 0`, one line per failing repo, after the counts line when some pull requests were checked.

### Requirement 2: Check one upgrade

**User Story:** As a maintainer, I want calls replayed.

#### Acceptance Criteria

1. WHEN checking a Head_SHA, THE Backend SHALL unpack the GitHub tarball API's base and head with `tar -xz --strip-components=1` into the Base_Copy and Head_Copy.
2. WHEN the copies are unpacked, THE Backend SHALL run `npm ci` in each, then `Lich_CLI record <pkg>` in the Base_Copy.
3. WHEN installs and record finish, THE Backend SHALL run `Lich_CLI check <pkg> --new <Head_Copy>/node_modules/<pkg> --json` in the Base_Copy.
4. WHEN check finishes, THE Backend SHALL read the Report, ignoring check's output and exit code.
5. THE Backend SHALL run every npm, Lich_CLI and Surgeon_Cmd child with the Safe_Env.
6. IF `npm ci`, record, check or the Report read fails, THEN THE Backend SHALL store `error: <step>` and Post it once.
7. WHEN a check ends, THE Backend SHALL delete both copies.

### Requirement 3: Post the result

**User Story:** As a maintainer, I want one line per upgrade.

#### Acceptance Criteria

1. WHEN `totals.recordedReplayed` > 0 equals `totals.recordedMatched`, THE Backend SHALL store `same`.
2. WHEN `totals.recordedReplayed` > 0 exceeds `totals.recordedMatched`, THE Backend SHALL store `differs` with the first Recorded_Failure.
3. WHEN `totals.recordedReplayed` is 0, THE Backend SHALL store `not checked` and Post `<Head_Line>: not checked: no test calls <pkg>`.
4. WHEN the Result is `same`, THE Backend SHALL Post `<Head_Line>: N of N calls give the same answer`, N being `totals.recordedReplayed`.
5. WHEN the Result is `differs`, THE Backend SHALL Post `<Head_Line>: M of N calls differ, first: <input>, <old answer>, <new answer>`, M being `totals.recordedReplayed - totals.recordedMatched`.
6. WHEN a `safety[]` entry's status is not `pass`, THE Backend SHALL add `note: <name>: <detail>` after the result line.
7. THE Backend SHALL store each Result in `results.json` under its Result_Key with repo, PR, package, versions, counts, Result, first differing call, Failed_Checks and time.
8. WHEN rendering a Tagged_Value, THE Backend SHALL write boolean, number, null and undefined as literals, strings as JSON strings, argument arrays as items joined by `, `, errors as `throws <name>: <message>`, other values as JSON, cut to 200 characters.
9. WHEN an `advisories[]` entry has status `fail`, THE Backend SHALL add `note: <advisoryId>: attack inputs slow` after the result line.
10. IF a `differs` Result has no Recorded_Failure, THEN THE Backend SHALL Post `<Head_Line>: M of N calls differ`.

### Requirement 4: Chat commands

**User Story:** As a maintainer, I want chat control.

#### Acceptance Criteria

1. THE Medium SHALL carry the Skill, which SHALL tell Medium to call the `night_shift_command` tool with the user's text for `status`, `why <repo>#<n>`, `merge <repo>#<n>`, `revive all <pkg>`, `shim <repo>#<n>` and `check now`.
2. IF a request other than the unsigned `GET /health` fails the Proxy_Check, THEN THE Backend SHALL reply 401.
3. WHEN receiving `status`, THE Backend SHALL reply one line per latest Result.
4. WHEN receiving `why <repo>#<n>`, THE Backend SHALL reply the first differing call and Failed_Checks.
5. WHEN receiving `merge <repo>#<n>` and the current Head_SHA's Result is `same` with no Failed_Checks, THE Backend SHALL merge via `PUT /pulls/{n}/merge` with `sha` the stored Head_SHA.
6. IF that Result has Failed_Checks, THEN THE Backend SHALL name them and ask for `merge <repo>#<n> confirm`.
7. WHEN the confirm arrives within 30 minutes and the Head_SHA is unchanged, THE Backend SHALL merge as in 4.5.
8. IF the confirm arrives after 30 minutes, the Head_SHA changed, or the current Result is missing or not `same`, THEN THE Backend SHALL refuse and say why.
9. WHEN receiving `check now` and no tick is running, THE Backend SHALL run the tick and reply `checked <n>, skipped <n>`.
10. IF a tick is running when `check now` arrives, THEN THE Backend SHALL reply `a check is already running`.

### Requirement 5: GitHub token

**User Story:** As a maintainer, I want the token hidden.

#### Acceptance Criteria

1. THE Backend SHALL read the GitHub token only from the Token_File.
2. THE Backend SHALL send the GitHub token only in GitHub API `Authorization` headers.
3. THE Backend SHALL keep the GitHub token out of logs, chat, the Data_Folder, arguments, URLs, child environments and repository files.
4. THE Backend SHALL fetch code without `git clone`.
5. IF the Token_File mode is not 600, THEN THE Backend SHALL refuse GitHub calls and report the path and mode, never the contents, in the chat reply or the tick's return.

### Requirement 6: Results page

**User Story:** As a maintainer, I want a results page.

#### Acceptance Criteria

1. THE Night_Shift SHALL provide a UI page tabulating `/apps/lich-night-shift/api/results`: repo, PR, package, old -> new, calls same, result and time.
2. THE UI page SHALL use PageHeader, Card, EmptyState (while no Result is stored) and Badge, with a plain HTML table in a Card.

### Requirement 7: Packaging

**User Story:** As a Crew user, I want a 2 minute install.

#### Acceptance Criteria

1. THE Night_Shift SHALL declare in `setup.configSchema` `repos` (`owner/name` list), `tokenFile` (string), `lichCli` (string, default `npx -y lich-cli@0.1.1`) and `surgeonCmd` (string), read with `GET <KIROCREW_GATEWAY_ORIGIN>/api/apps/lich-night-shift/config?token=<token>`.
2. THE Night_Shift SHALL declare the four agents as `agents/<name>.json` with name, model, description, prompt and tools, and the Skill as a folder whose `SKILL.md` frontmatter has name, description, triggers and always.
3. THE Night_Shift SHALL request storage, cron, network and notifications, and `permissions.api` listing the Gateway routes the Backend calls, including `/api/notifications/push`.
4. THE Night_Shift SHALL declare `dependencies.commands` `["node","npm","tar"]` in `app.json` and `engines.node` `>=22.12` in `package.json` only, with no runtime npm dependencies and only `typescript` and `@types/node` as devDependencies.
5. THE Night_Shift SHALL include a README with 2 minute setup, how to create the Token_File with mode 600, a note that a fine-grained token (contents and pull requests, read and write) is enough, a real chat screenshot, and a warning to watch only trusted repositories, since their tests run with the gateway user's file access.
6. THE Night_Shift SHALL declare in `app.json` `"notifications": { "channels": [ { "id": "results", "name": "Night Shift results", "defaultPriority": "default" } ] }`.

### Requirement 8: Death notices (phase 2)

**User Story:** As a maintainer, I want death notices.

#### Acceptance Criteria

1. THE Night_Shift SHALL declare a cron with `cron_expr` `0 3 * * *`, a message and agent Coroner, which SHALL call the `night_shift_command` tool with `scan`.
2. WHEN `POST /api/scan` is called, THE Backend SHALL Scan each Watched_Repo without `npm ci`.
3. WHEN all Scans finish, THE Backend SHALL compare each package with `scan-last.json`, then store the new output there.
4. WHEN a package has tier `dead` or `fix-now` and had neither last run (or is absent from `scan-last.json`), THE Backend SHALL treat it as newly dead.
5. WHEN a package has an advisory id absent last run, THE Backend SHALL treat it as having a new advisory.
6. WHEN a package is newly dead or has a new advisory, THE Backend SHALL Post one message: first line `Death notice: <pkg>`, then reason kinds and advisory ids, the Watched_Repos, `recommended.fix` and any `recommended.command`.
7. IF `scan-last.json` is missing, THEN THE Backend SHALL store the Scan output and Post nothing.

### Requirement 9: Revivals (phase 2)

**User Story:** As a maintainer, I want revival pull requests.

#### Acceptance Criteria

1. WHEN receiving `revive all <pkg>` and the Catalogue has a Checked_Revival, THE Backend SHALL select the Watched_Repos from that package's last death notice.
2. IF the Catalogue has no Checked_Revival, THEN THE Backend SHALL reply `no checked revival in the catalogue for <pkg>`.
3. IF more than one pull request would open, THEN THE Backend SHALL list the repositories and ask for `revive all <pkg> confirm` first.
4. WHEN opening a revival, THE Backend SHALL in a temporary copy set `overrides.<pkg>` in `package.json` to `npm:<revival>@<latestVersion>` and run `npm install --package-lock-only --ignore-scripts`.
5. WHEN the lockfile is updated, THE Backend SHALL commit `package.json` and `package-lock.json` to branch `lich/revive-<pkg>` via the GitHub Git Data API and open a pull request.

### Requirement 10: Shims (phase 3, stretch)

**User Story:** As a maintainer, I want shims.

#### Acceptance Criteria

1. WHEN receiving `shim <repo>#<n>` with latest Result `differs` and a Surgeon_Cmd, THE Backend SHALL run the Surgeon_Cmd with a bugfix spec of each Recorded_Failure.
2. IF the latest Result is not `differs`, THEN THE Backend SHALL refuse and say why.
3. WHEN the Surgeon_Cmd writes the Shim in the Head_Copy, THE Backend SHALL set `overrides.<pkg>` in `package.json` to `file:./.lich/shims/<pkg>`, run `npm install` and re-run check with `--new <Head_Copy>/.lich/shims/<pkg>`.
4. WHILE calls still differ and under 3 tries have run, THE Backend SHALL rerun the Surgeon_Cmd with those calls.
5. WHEN a re-check matches every call, THE Backend SHALL push the Shim, `package.json` and `package-lock.json` to the PR branch via the GitHub Git Data API.
6. IF 3 tries end with calls differing, THEN THE Backend SHALL Post the differing call with the shortest JSON input and push nothing.
7. IF no Surgeon_Cmd exists, THEN THE Backend SHALL reply `shim needs the surgeonCmd setting: Crew 0.14 has no app route to start an agent` and change nothing.

### Requirement 11: Fixtures and tests

**User Story:** As a developer, I want offline end-to-end tests.

#### Acceptance Criteria

1. WHERE Fixture_Mode is on, THE Backend SHALL read `prs.json`, `settings.json`, `catalogue.json` and code from `base/`, `head-same/` and `head-bad/` in `<dir>`, and keep the Data_Folder at `<dir>/data`.
2. WHERE Fixture_Mode is on, THE Backend SHALL append every Post (whole text), pull request, merge and push to the Outbox, with no GitHub or Gateway request.
3. WHERE `NIGHT_SHIFT_SURGEON_CMD` is set, THE Backend SHALL use it as the Surgeon_Cmd.
4. THE fixture SHALL hold a base project on `url-regex@5.0.0` whose test calls it, a same-answer copy at 5.0.1 and a copy at 5.0.2 changing a code path one recorded call reaches, both via `file:`.
5. WHEN the phase 1 test runs, THE test SHALL assert the first real fixture run's exact Outbox lines, note lines included, as fixed literals: the 3.4 line for 5.0.1 and the 3.5 line for 5.0.2.
6. WHEN the phase 2 test runs, THE test SHALL seed an empty `scan-last.json` and assert one death notice in the Outbox (needs network).
7. WHEN the phase 3 test runs, THE test SHALL assert every call matches through the Shim and one push in the Outbox.
8. THE tests SHALL use `node --test` and `strictEqual` on fixed values, passing on Node 22 and 24.
9. THE Backend SHALL pass `tsc --noEmit --checkJs --strict` and `node --check` on every source file.
10. THE tests SHALL start the Backend with `KIROCREW_PROXY_SECRET`, `PORT` and a temporary `KIROCREW_HOME`, and sign each request to `/api/<path>` with `X-KiroCrew-Proxy`.
11. WHEN a test starts, THE test SHALL write `NIGHT_SHIFT_LICH_CLI` into the fixture `lichCli` setting, or fail naming the variable if unset (the tests run it as `npx -y lich-cli@0.1.2`).
12. WHEN the MCP test runs, THE test SHALL start `mcp/server.js` as a child, send initialize, tools/list and tools/call on the fixture data, and assert the reply text.


### Requirement 12: Agent access

**User Story:** As a maintainer, I want agents to use an MCP server, since their HTTP calls get 403.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose one tool `night_shift_command` with one required string argument `text` (maxLength 200).
2. WHEN `night_shift_command` is called, THE MCP_Server SHALL run the Backend's command handler in process and return the reply as text.
3. THE command handler SHALL take `tick`, replying `checked <n>, skipped <n>`, and `scan`, replying `scan done: <n> death notices`.
4. THE MCP_Server SHALL read settings from `$KIROCREW_HOME/apps/lich-night-shift/data/config.json` (`KIROCREW_HOME` defaults to `~/.kiro/crew`) and share the Data_Folder with the Backend.
5. THE MCP_Server SHALL resolve imports from its location.
6. WHILE the MCP_Server has no App_Token, THE MCP_Server SHALL skip each Post, log one stderr line and keep the reply.
7. WHEN a tick or scan starts, THE Night_Shift SHALL take a Data_Folder lock file, ignoring one whose process is gone or which is over 30 minutes old.
8. IF a live process holds the lock, THEN THE Night_Shift SHALL reply `a check is already running` or `a scan is already running`.
9. THE Night_Shift SHALL declare in `app.json` `"mcpServers": {"night-shift": {"command": "node", "args": ["mcp/server.js"], "autoApprove": ["night_shift_command"]}}`.
10. THE Medium, Inspector and Coroner SHALL list `@night-shift` in `tools`.
11. THE Skill and the prompts of Medium, Inspector and Coroner SHALL call `night_shift_command` with the user's text, `tick` and `scan`, show the reply as is, and never tell an agent to send HTTP requests or ask for a token.
