# Requirements Document

## Introduction

Lich Night Shift is a Kiro Crew App. Phase 1 replays recorded test calls on the version a bot pull request bumps to. Phase 2 posts death notices and revivals; phase 3 (stretch) writes shims.

## Glossary

- **Night_Shift**: the Crew App.
- **SDK**: `@kirocrew/app-sdk`, provided by the Crew host at runtime (not on npm); the Backend falls back to the documented gateway API when it cannot import it.
- **Backend**: its Node process, using only `node:` modules, global `fetch` and the SDK.
- **Skill**: the `night-shift` chat skill folder, forwarding commands to Backend routes via the gateway proxy.
- **Inspector**, **Coroner**, **Medium**, **Surgeon**: agents for the 10 minute cron, nightly cron, chat and shims.
- **Proxy_Check**: the SDK's `verifyProxyRequest(req, "lich-night-shift")`; `X-Crew-Proxy` is `<timestamp>:<hmac-sha256>` over `timestamp:method:/api/path[?query]:sha256(body)` with the app secret, within 60 seconds.
- **Post**: a chat message sent with the SDK's `sendNotification` to `chatTarget`.
- **Lich_CLI**: the `lichCli` setting split on spaces.
- **Watched_Repo**: an `owner/name` in the `repos` setting.
- **Bot_PR**: an open Watched_Repo pull request by `dependabot[bot]` or `renovate[bot]`.
- **Qualifying_PR**: a Bot_PR where exactly one package name changes version between base and head `package-lock.json`, over every `packages` entry keyed `node_modules/<name>` (nested included).
- **<pkg>**: that package, versioned by its top-level `node_modules/<name>` entry.
- **Head_SHA**: the head commit SHA.
- **Base_Copy**, **Head_Copy**: temporary folders with base and head code.
- **Report**: `.lich/reports/<pkg>.json` in the Base_Copy.
- **Recorded_Failure**: a Report `failures[]` entry (`from`, `input`, `oldOutcome`, `newOutcome`) whose `from` has `soulChecksum`, not `variant`.
- **Tagged_Value**: a Report value such as `{"t":"boolean","v":true}`.
- **Failed_Check**: a Report `safety[]` entry whose status is not `pass`, or a Report `advisories[]` entry with status `fail`.
- **Result**: `same`, `differs`, `not checked` or `error: <step>`.
- **Data_Folder**: the folder from the SDK's `getAppDataDir`, holding `results.json` and `scan-last.json`.
- **Result_Key**: `<owner/name>#<n>@<sha>`.
- **Safe_Env**: an environment holding only `PATH`, `HOME`, `TMPDIR`, `LANG`, `NODE_*` and `npm_config_*` from the Backend environment.
- **Scan**: `Lich_CLI scan --json` on a Watched_Repo's default branch lockfile, giving `dead[]` of `{ name, versions, tier, reasons[{kind}], recommended{fix, reason, command?} }`, tier `dead`, `fix-now`, `plan` or `fine`; an advisory reason has `advisories[{id, severity, fixed}]`.
- **Catalogue**: `https://lich-teal.vercel.app/api/catalogue`, giving `{ formatVersion: 1, items[{original, revival, latestVersion, alive, entry}] }`.
- **Checked_Revival**: a Catalogue item with `alive` true whose `original` is <pkg>.
- **Shim**: `.lich/shims/<pkg>/` with `package.json` and an `index.js` wrapping the new version for the recorded calls.
- **Fixture_Mode**, **Outbox**: on when `NIGHT_SHIFT_FIXTURES=<dir>` is set; `<dir>/outbox.jsonl`.

## Requirements

### Requirement 1: Watch pull requests

**User Story:** As a maintainer, I want upgrades found unaided.

#### Acceptance Criteria

1. THE Night_Shift SHALL declare a cron with `every` 600, a message and agent Inspector, which SHALL call `POST /tick`.
2. WHEN `POST /tick` is called, THE Backend SHALL list each Watched_Repo's open pull requests.
3. WHEN listing pull requests, THE Backend SHALL keep only Bot_PRs.
4. WHEN a Bot_PR is found, THE Backend SHALL fetch its base and head `package-lock.json` via the GitHub contents API.
5. IF a Bot_PR changes zero or several package names, THEN THE Backend SHALL skip it.
6. WHEN a Qualifying_PR's Head_SHA has no Result under its Result_Key, THE Backend SHALL check it.
7. WHILE a Result exists under a Result_Key, THE Backend SHALL skip that Head_SHA.

### Requirement 2: Check one upgrade

**User Story:** As a maintainer, I want calls replayed.

#### Acceptance Criteria

1. WHEN checking a Head_SHA, THE Backend SHALL unpack the GitHub tarball API's base and head with `tar -xz --strip-components=1` into the Base_Copy and Head_Copy.
2. WHEN the Base_Copy is unpacked, THE Backend SHALL run `npm ci` then `Lich_CLI record <pkg>` there.
3. WHEN the Head_Copy is unpacked, THE Backend SHALL run `npm ci` there.
4. WHEN installs and record finish, THE Backend SHALL run `Lich_CLI check <pkg> --new <Head_Copy>/node_modules/<pkg> --json` in the Base_Copy.
5. WHEN check finishes, THE Backend SHALL read the Report, ignoring check's output and exit code.
6. THE Backend SHALL run every `npm ci`, `npm install`, Lich_CLI and stand-in Surgeon child with the Safe_Env.
7. IF `npm ci`, record, check or the Report read fails, THEN THE Backend SHALL store `error: <step>` and Post it once.
8. WHEN a check ends, THE Backend SHALL delete both copies.

### Requirement 3: Post the result

**User Story:** As a maintainer, I want one line per upgrade.

#### Acceptance Criteria

1. WHEN `totals.recordedReplayed` > 0 equals `totals.recordedMatched`, THE Backend SHALL store `same`.
2. WHEN `totals.recordedReplayed` > 0 exceeds `totals.recordedMatched`, THE Backend SHALL store `differs` with the first Recorded_Failure's input, old answer and new answer.
3. WHEN `totals.recordedReplayed` is 0, THE Backend SHALL store `not checked` and Post `<repo>#<n> <pkg> <old> -> <new>: not checked: no test calls <pkg>`.
4. WHEN the Result is `same`, THE Backend SHALL Post `<repo>#<n> <pkg> <old> -> <new>: N of N calls give the same answer`, N being `totals.recordedReplayed`.
5. WHEN the Result is `differs`, THE Backend SHALL Post `<repo>#<n> <pkg> <old> -> <new>: M of N calls differ, first: <input>, <old answer>, <new answer>`, M being `totals.recordedReplayed - totals.recordedMatched`.
6. WHEN a `safety[]` entry's status is not `pass`, THE Backend SHALL add `note: <name>: <detail>` after the result line.
7. THE Backend SHALL store each Result in `results.json` under its Result_Key with repo, PR number, package, both versions, both counts, Result, first differing call, Failed_Checks and time.
8. WHEN writing `results.json` or `scan-last.json`, THE Backend SHALL write a temporary file and rename it over the old one.
9. WHEN rendering a Tagged_Value, THE Backend SHALL write boolean, number, null and undefined as literals, strings as JSON strings, argument arrays as rendered items joined by `, `, errors as `throws <name>: <message>` and other values as JSON, cut to 200 characters.
10. WHEN an `advisories[]` entry has status `fail`, THE Backend SHALL add `note: <advisoryId>: attack inputs slow` after the result line.
11. IF a `differs` Result has no Recorded_Failure, THEN THE Backend SHALL Post `<repo>#<n> <pkg> <old> -> <new>: M of N calls differ`.

### Requirement 4: Chat commands

**User Story:** As a maintainer, I want chat control.

#### Acceptance Criteria

1. THE Medium SHALL carry the Skill, which SHALL forward `status`, `why <repo>#<n>`, `merge <repo>#<n>`, `revive all <pkg>` and `shim <repo>#<n>`.
2. IF a request is unsigned or fails the Proxy_Check, THEN THE Backend SHALL reply 401.
3. WHEN receiving `status`, THE Backend SHALL reply one line per latest Result.
4. WHEN receiving `why <repo>#<n>`, THE Backend SHALL reply the latest Result's first differing call and Failed_Checks.
5. WHEN receiving `merge <repo>#<n>` and the current Head_SHA's Result is `same` with no Failed_Check, THE Backend SHALL merge via `PUT /pulls/{n}/merge` with `sha` set to the stored Head_SHA.
6. IF that Result is `same` with Failed_Checks, THEN THE Backend SHALL name them and ask for `merge <repo>#<n> confirm`.
7. WHEN `merge <repo>#<n> confirm` arrives within 30 minutes of the question with the Head_SHA unchanged, THE Backend SHALL merge as in 4.5.
8. IF the confirm arrives after 30 minutes or a Head_SHA change, THEN THE Backend SHALL refuse and say why.
9. IF the current Head_SHA has no Result or it is not `same`, THEN THE Backend SHALL refuse and say why.
10. THE Backend SHALL merge only on a person's merge command.

### Requirement 5: Token

**User Story:** As a maintainer, I want the token hidden.

#### Acceptance Criteria

1. THE Backend SHALL read the token only from `process.env.GITHUB_TOKEN`.
2. THE Backend SHALL send the token only in the `Authorization` header of GitHub API requests.
3. THE Backend SHALL keep the token out of logs, chat, the Data_Folder, arguments, URLs, child environments and repository files.
4. THE Backend SHALL fetch code via the tarball API, never `git clone`.

### Requirement 6: Results page

**User Story:** As a maintainer, I want a results page.

#### Acceptance Criteria

1. THE Night_Shift SHALL provide a UI page tabulating Results by repo, PR, package, old -> new, calls same, result and time.
2. WHILE no Result is stored, THE UI page SHALL show an empty state.
3. THE UI page SHALL use the SDK's PageHeader, Card, EmptyState and Badge, with a plain HTML table inside a Card.

### Requirement 7: Packaging

**User Story:** As a Crew user, I want a 2 minute install.

#### Acceptance Criteria

1. THE Night_Shift SHALL declare in `setup.configSchema` `repos` (`owner/name` list), `chatTarget` (string) and `lichCli` (string, default `npx -y lich-cli@0.1.1`), read by the Backend through the SDK config route.
2. WHERE `lichCli` points at a local build, THE Backend SHALL run that command.
3. THE Night_Shift SHALL declare the agents Coroner, Medium, Inspector and Surgeon as `agents/<name>.json` files with name, model, description, prompt and tools, and the Skill as a folder whose `SKILL.md` frontmatter has name, description, triggers and always.
4. THE Night_Shift SHALL request storage, cron and network, and `permissions.api` listing exactly the route prefixes the SDK calls use.
5. THE Night_Shift SHALL declare `dependencies.commands` `["node","npm","tar"]` in `app.json` and `engines.node` `>=22.12` in `package.json` only.
6. THE Night_Shift SHALL have no runtime npm dependencies, with only `typescript` and `@types/node` as devDependencies.
7. THE Night_Shift SHALL include a README with about 2 minute setup, setting `GITHUB_TOKEN` for the Backend, and a real chat screenshot.
8. THE README SHALL state that Watched_Repo tests run as the gateway user with its file access, so watch only trusted repositories.

### Requirement 8: Death notices (phase 2)

**User Story:** As a maintainer, I want death notices.

#### Acceptance Criteria

1. THE Night_Shift SHALL declare a cron with `cron_expr` `0 3 * * *`, a message and agent Coroner, which SHALL call `POST /scan`.
2. WHEN `POST /scan` is called, THE Backend SHALL Scan each Watched_Repo without `npm ci`.
3. WHEN all Scans finish, THE Backend SHALL compare each package with `scan-last.json`, then store the new output there.
4. WHEN a package has tier `dead` or `fix-now` now and had neither tier last run, THE Backend SHALL treat the package as newly dead.
5. WHEN a package has an advisory id absent last run, THE Backend SHALL treat the package as having a new advisory.
6. WHEN a package is newly dead or has a new advisory, THE Backend SHALL Post one standalone message: first line `Death notice: <pkg>`, a line of reason kinds and advisory ids, the containing Watched_Repos, `recommended.fix`, and `recommended.command` when present.
7. IF `scan-last.json` is missing, THEN THE Backend SHALL store the Scan output and Post nothing.
8. WHEN a package is absent from an existing `scan-last.json`, THE Backend SHALL treat the package's last tier and advisory ids as empty.

### Requirement 9: Revivals (phase 2)

**User Story:** As a maintainer, I want revival pull requests.

#### Acceptance Criteria

1. WHEN receiving `revive all <pkg>`, THE Backend SHALL fetch the Catalogue and select the Watched_Repos from that package's last death notice, given a Checked_Revival.
2. IF the Catalogue has no Checked_Revival, THEN THE Backend SHALL reply `no checked revival in the catalogue for <pkg>` and open nothing.
3. IF more than one pull request would open, THEN THE Backend SHALL list the repositories and ask for `revive all <pkg> confirm` first.
4. WHEN opening a revival, THE Backend SHALL, in a temporary copy, set `overrides.<pkg>` in `package.json` to `npm:<revival>@<latestVersion>` and run `npm install --package-lock-only --ignore-scripts`.
5. WHEN the lockfile is updated, THE Backend SHALL commit `package.json` and `package-lock.json` via the GitHub Git Data API to branch `lich/revive-<pkg>` and open a pull request.

### Requirement 10: Shims (phase 3, stretch)

**User Story:** As a maintainer, I want shims.

#### Acceptance Criteria

1. THE Night_Shift SHALL start phase 3 only after the phase 1 and 2 end-to-end tests pass.
2. WHEN receiving `shim <repo>#<n>` with latest Result `differs`, THE Backend SHALL dispatch the Surgeon with the SDK's `dispatchAgent` and a bugfix spec listing each Recorded_Failure's input and old and new answers.
3. IF the latest Result is not `differs`, THEN THE Backend SHALL refuse and say why.
4. WHEN the Surgeon writes the Shim in the Head_Copy, THE Backend SHALL set its `package.json` `overrides.<pkg>` to `file:./.lich/shims/<pkg>`, run `npm install`, and re-run check with `--new <Head_Copy>/.lich/shims/<pkg>`.
5. WHILE calls still differ and under 3 tries have run, THE Backend SHALL redispatch the Surgeon with those calls.
6. WHEN a re-check matches every call, THE Backend SHALL push the Shim, `package.json` and `package-lock.json` to the PR branch via the GitHub Git Data API.
7. IF 3 tries end with calls differing, THEN THE Backend SHALL Post the differing call with the shortest JSON input and push nothing.

### Requirement 11: Fixtures and tests

**User Story:** As a developer, I want offline end-to-end tests.

#### Acceptance Criteria

1. WHERE Fixture_Mode is on, THE Backend SHALL read `<dir>/prs.json`, code from `base/`, `head-same/` and `head-bad/`, and the Catalogue from `catalogue.json`.
2. WHERE Fixture_Mode is on, THE Backend SHALL append every Post, pull request, merge and push to the Outbox, with no GitHub request or `sendNotification` call.
3. WHERE `NIGHT_SHIFT_SURGEON_CMD` is set, THE Backend SHALL run that command instead of calling `dispatchAgent`, keeping retries, overrides, re-check and push rule.
4. THE fixture SHALL hold a base project on `url-regex@5.0.0` whose test calls it, a same-answer copy at 5.0.1 and a copy at 5.0.2 changing a code path that exactly one recorded call reaches, both via `file:`.
5. WHEN the phase 1 test runs, THE test SHALL assert the Outbox holds `N of N calls give the same answer` for 5.0.1 and `M of N calls differ, first: <input>, <old answer>, <new answer>` for 5.0.2, with N, M and input fixed from the first real fixture run.
6. WHEN the phase 1 test runs, THE test SHALL assert a line starting `note: redos: ` on both copies, with counts and message, not the merge verdict.
7. WHEN the phase 2 test runs, THE test SHALL seed an empty `scan-last.json` and assert exactly one death notice in the Outbox (needs network).
8. WHEN the phase 3 test runs, THE test SHALL assert every call matches through the Shim and one push in the Outbox.
9. THE tests SHALL use `node --test` and `strictEqual` on fixed values, passing on Node 22 and 24.
10. THE Backend SHALL pass `tsc --noEmit --checkJs --strict` and `node --check` on every source file.
11. THE tests SHALL sign each Backend request with a test secret in the Proxy_Check format.
12. WHEN a test starts, THE test SHALL write `NIGHT_SHIFT_LICH_CLI` into the fixture `lichCli` setting.
13. IF `NIGHT_SHIFT_LICH_CLI` is unset, THEN THE test SHALL fail at once naming the variable.
