# Night Shift

Night Shift is a Kiro Crew app that checks dependency upgrade pull requests from Dependabot and Renovate with lich. It replays recorded calls against the old and new package versions and posts the result in chat. Overnight it scans your repositories for dying packages and posts a death notice for each.

![Screenshot of a real Night Shift chat result](TODO: add a screenshot of a real chat result, captured by hand)

## Setup (about 2 minutes)

1. Install the app from a local path, as described in [Build your first app](https://kiro.dev/docs/crew/apps/build-first-app/). Run `npm install` and `npm run build:ui` in this folder first.
2. In the app settings, set:
   - `repos`: the repositories to watch, as `owner/name`.
   - `chatTarget`: where results are posted, for example `#deps`.
   - `lichCli` (optional): the command that runs lich-cli. The default is `npx -y lich-cli@0.1.1`.
3. Set `GITHUB_TOKEN` for the backend. The backend reads it from its own environment. How the Crew `.env` reaches the backend is checked at first install.

Token scope: read access to pull requests and contents is enough for checks and scans. Write access to contents and pull requests is needed only for `merge`, `revive` and `shim`.

## Chat commands

- `status`: the latest result for each pull request.
- `why <repo>#<n>`: the first differing call and any failed checks.
- `merge <repo>#<n> [confirm]`: merges a pull request whose latest result is `same`. If checks failed, it asks first; reply with `confirm` within 30 minutes.
- `revive all <pkg> [confirm]`: opens revival pull requests for a package with a checked revival in the catalogue. It asks for `confirm` when more than one repository is affected.
- `shim <repo>#<n>`: for a pull request whose check found differing calls, asks the Surgeon agent for a shim that restores the old answers. It tries up to 3 times and pushes to the pull request branch only when every call gives the same answer. Once someone other than Dependabot pushes to its branch, Dependabot stops rebasing that pull request, so the reply says so.

## Tests

```
NIGHT_SHIFT_LICH_CLI="npx -y lich-cli@0.1.1" npm test
```

The tests need network access and Node 22.12 or later. They run the backend on fixtures, with no GitHub access.

## Security

Tests in the watched repositories run as the gateway user, with that user's file access. Watch only repositories you trust.

The token is never put in the child process environment (only an allowlist of variables is passed), in logs or in chat.
