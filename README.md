# Night Shift

Night Shift is a Kiro Crew app that checks dependency update pull requests overnight and posts the result in Crew chat: did the update change what your code gets back, or not?

Video: https://youtu.be/ (link added after upload)

![Night Shift in Kiro Crew: the status command waiting for tool approval](docs/images/night-shift-chat.png)

## The problem

Dependabot and Renovate open update pull requests all week. Green tests do not mean an update is safe, because tests cover little of how your code really uses a package. Many teams merge these pull requests unread, or leave them open for months.

## What it does

- Watches the update pull requests in the repositories you list.
- Replays the calls your code makes to the package (its soul, recorded by [Lich](https://github.com/Pratham2994/lich)) against the old and the new version. The result is `same` or `differs`, with the first differing call.
- Posts the result to the Crew notification bell and your connected channels.
- Merges a `same` pull request when you send one chat command.
- For a `differs` pull request, asks a Surgeon agent for a small shim that restores the old answers. It pushes only when every call matches again.
- Scans overnight for dying packages and posts a death notice for each.
- Opens revival pull requests across repositories for a package that has a checked revival in [lich-afterlife](https://github.com/VarnikaBajpai4/lich-afterlife).

The Inspector agent runs every hour and the Coroner agent runs the nightly scan, so nothing needs to be started by hand. Merging stays your decision.

## How it was built with Kiro

Night Shift is a Kiro Crew app: a backend, a UI, a skill (`skills/night-shift`) and four Crew agents in `agents/`. Its spec is in `.kiro/specs/lich-night-shift`, with a testing steering file in `.kiro/steering`.

| Agent | Job |
|---|---|
| `inspector` | Every hour, checks new dependency update pull requests |
| `coroner` | Nightly, scans for dying packages and reports death notices |
| `medium` | Answers the chat commands below |
| `surgeon` | Writes a compatibility shim for a `differs` pull request (until Crew gives apps an agent route, the backend runs the `surgeonCmd` setting instead) |

The agents reach the backend through a small MCP server, `night-shift`, with one tool, `night_shift_command`. It takes the same text as a chat command. The replay engine is `lich-cli`, the same one behind the Lich Kiro Power.

![Three Kiro windows open at once, one per repo](docs/images/three-kiro-windows.png)

## Setup (about 2 minutes)

1. Install the app from a local path, as described in [Build your first app](https://kiro.dev/docs/crew/apps/build-first-app/). Run `npm install` and `npm run build:ui` in this folder first.
2. Save your GitHub token in a file only you can read:

   ```
   mkdir -p ~/.config/lich-night-shift
   echo "<your token>" > ~/.config/lich-night-shift/github-token
   chmod 600 ~/.config/lich-night-shift/github-token
   ```

   Use a fine-grained token limited to the watched repositories, with contents and pull requests read and write. Night Shift refuses a token file that other users can read.
3. In the app settings, set:
   - `repos`: the repositories to watch, as `owner/name`.
   - `tokenFile` (optional): the token file path. The default is `~/.config/lich-night-shift/github-token`.
   - `lichCli` (optional): the command that runs lich-cli. The default is `npx -y lich-cli@0.1.3`.
   - `surgeonCmd` (optional): the command that writes a shim. The `shim` command needs it, because Crew 0.14 has no app route to start an agent.

Results arrive in the Crew notification bell and in the channels you connect to it. The Inspector runs every hour. Send `check now` to run it at once.

If a download or install fails during a check, Night Shift keeps the error in status and retries the same revision on the next check at least one hour later. It sends a new notification when the result changes.

Read access to pull requests and contents is enough for checks and scans. Write access is needed only for `merge`, `revive` and `shim`.

## Chat commands

- `check now`: runs the check at once and replies with how many pull requests were checked and skipped.
- `status`: the latest result for each pull request.
- `why <repo>#<n>`: the first differing call and any failed checks.
- `merge <repo>#<n> [confirm]`: merges a pull request whose latest result is `same`. If checks failed, it asks first; reply with `confirm` within 30 minutes.
- `revive all <pkg> [confirm]`: opens revival pull requests for a package with a checked revival in the catalogue. It asks for `confirm` when more than one repository is affected.
- `shim <repo>#<n>`: for a pull request whose check found differing calls, asks the Surgeon agent for a shim that restores the old answers. It tries up to 3 times and pushes to the pull request branch only when every call gives the same answer. Once someone other than Dependabot pushes to its branch, Dependabot stops rebasing that pull request, so the reply says so.

## How agents reach Night Shift

Agents cannot call the backend over HTTP, so the app ships a small MCP server called `night-shift`. It has one tool, `night_shift_command`, which takes the same text as a chat command (`status`, `tick`, `scan` and so on). The Medium, Inspector and Coroner agents use it.

The MCP server reads its settings from `config.json` in the app's data folder, and shares `results.json` with the backend. It has no app token, so when it runs a tick or a scan it skips the notification-bell post and logs that to stderr. The backend's own `/api/tick` and `/api/scan` routes still post to the bell. A lock file in the data folder stops a tick or a scan from running twice at the same time. The Inspector runs every hour.

## Tests

```
NIGHT_SHIFT_LICH_CLI="npx -y lich-cli@0.1.3" npm test
```

The tests need network access and Node 22.12 or later. They run the backend on fixtures, with no GitHub access.

## Security

Installs in the proposed revision, including shim installs, skip npm lifecycle scripts. The base install and repository tests run as the gateway user with that user's file access. Watch only repositories you trust.

The token is read from the token file on each call. It is never put in the child process environment (only an allowlist of variables is passed), in logs or in notifications.

## Related repos

- [lich](https://github.com/Pratham2994/lich): the product, the CLI and the Kiro Power.
- [lich-afterlife](https://github.com/VarnikaBajpai/lich-afterlife): revived packages that Night Shift can roll out.

## Licence

MIT. See `LICENSE`.
