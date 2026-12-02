---
name: night-shift
description: Answers Night Shift chat commands (status, why, merge, revive all, shim) by sending the message unchanged to the Night Shift backend and showing its reply.
triggers: [status, why, merge, revive all, shim, check now]
always: false
---

# Night Shift commands

Night Shift checks dependency upgrade pull requests with lich. It does all the work in its backend. You only pass the message on.

## When to use this

Use it when the user's message starts with one of these words:

- `status`
- `why`
- `merge`
- `revive all`
- `shim`
- `check now`

Examples: `status`, `check now`, `why acme/demo#2`, `merge acme/demo#1`, `merge acme/demo#2 confirm`, `revive all url-regex`, `shim acme/demo#2`.

## What to do

1. Send the user's message, with no changes, as `{"text": "<the message>"}` in a `POST` request to `/apps/lich-night-shift/api/command`.
2. Show the `reply` field of the JSON answer to the user, exactly as it is.

## Rules

- Do not rewrite, shorten or translate the message or the reply.
- Do not work out the answer yourself. The backend holds the results and the pending questions.
- Do not reply `confirm` for the user. Only the user can confirm a merge or a revival.
- If the request fails, tell the user the status code and the error text, and stop.
