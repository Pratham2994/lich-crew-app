// Phase 1 end-to-end: real backend, real lich-cli, fixture repo acme/demo.
import assert from "node:assert";
import { test } from "node:test";
import { startBackend } from "./helpers.js";

// Both answers are cut at 200 characters by backend/report.js, so each ends with "...".
const OLD_ANSWER =
  "/(?:(?:(?:[a-z]+:)?\\/\\/)?|www\\.)(?:\\S+(?::\\S*)?@)?(?:localhost|(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)){3}|(?:(?:[a-z\\u00a1-\\uffff0-9][-_]*)*[a-z\\u00a1-\\uffff0-...";
const NEW_ANSWER =
  "/(?:(?:(?:[a-z]+:)?\\/\\/)?|www\\.)(?:\\S+(?::\\S*)?@)?(?:localhost|(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]\\d|\\d)){3}|(?:(?:[a-z\\u00a1-\\uffff0-9][-_]*)*[a-z\\u00a1-\\uffff0-...";

test("two ticks post one line per pull request, status repeats them, unsigned calls are refused", async () => {
  const backend = await startBackend();
  try {
    const first = await backend.request("POST", "/tick", "{}");
    assert.strictEqual(first.status, 200);
    assert.strictEqual(JSON.stringify(first.json), '{"checked":2,"skipped":0}');

    const second = await backend.request("POST", "/tick", "{}");
    assert.strictEqual(JSON.stringify(second.json), '{"checked":0,"skipped":2}');

    const posts = await backend.posts();
    assert.strictEqual(posts.length, 2);
    assert.strictEqual(posts[0], "acme/demo#1 url-regex 5.0.0 -> 5.0.1: 10 of 10 calls give the same answer");

    const [line, note, ...rest] = posts[1].split("\n");
    assert.strictEqual(
      line,
      `acme/demo#2 url-regex 5.0.0 -> 5.0.2: 2 of 10 calls differ, first: ({ strict: false }), ${OLD_ANSWER}, ${NEW_ANSWER}`,
    );
    // Only the prefix is fixed: the Node version and the soul checksum differ from machine to machine.
    assert.strictEqual(note.startsWith("note: node-versions: 8 of 10 calls match on Node "), true);
    assert.strictEqual(rest.length, 0);

    const unsigned = await backend.request("POST", "/tick", "{}", false);
    assert.strictEqual(unsigned.status, 401);

    const status = await backend.request("POST", "/command", JSON.stringify({ text: "status" }));
    assert.strictEqual(
      status.json.reply,
      "acme/demo#1 url-regex 5.0.0 -> 5.0.1: same (10 of 10)\nacme/demo#2 url-regex 5.0.0 -> 5.0.2: differs (8 of 10)",
    );

    const all = (await backend.outbox()).map((l) => String(l.text)).join("\n");
    assert.strictEqual(/merge/i.test(all), false);
  } finally {
    await backend.stop();
  }
});
