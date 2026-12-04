---
name: night-shift
description: Answers Night Shift chat commands (status, why, merge, revive all, shim, check now, tick, scan) by passing the message unchanged to the night_shift_command tool and showing its reply.
triggers: [status, why, merge, revive all, shim, check now, tick, scan]
always: false
---

# Night Shift commands

Night Shift checks dependency upgrade pull requests with lich. It does all the work in its backend. You only pass the message on.

## When to use this

Use it when the user's message starts with one of these words:

- `status`
- `why <repo>#<n>`
- `merge <repo>#<n> [confirm]`
- `revive all <pkg> [confirm]`
- `shim <repo>#<n>`
- `check now`

The schedule also sends `tick` (check the pull requests) and `scan` (look for dying packages).

Examples: `status`, `check now`, `why acme/demo#2`, `merge acme/demo#1`, `merge acme/demo#2 confirm`, `revive all url-regex`, `shim acme/demo#2`, `tick`, `scan`.

## What to do

1. Call the `night_shift_command` tool with the user's message as the `text` argument, with no changes. The text can be at most 200 characters.
2. Show the tool's reply to the user, exactly as it is.

## Rules

- Do not rewrite, shorten or translate the message or the reply.
- Do not work out the answer yourself. The backend holds the results and the pending questions.
- Do not reply `confirm` for the user. Only the user can confirm a merge or a revival.
- If the tool fails, show the error text and stop.
