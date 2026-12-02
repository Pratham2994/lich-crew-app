// Phase 1 end-to-end: real backend, real lich-cli, fixture repo acme/demo.
import assert from "node:assert";
import { test } from "node:test";
import { startBackend } from "./helpers.js";

// The answers are two long regexps. report.js starts both 40 characters before the first
// difference (the list of top-level domains) and cuts them at 200 characters, so each begins and ends with "...".
const OLD_ANSWER =
  "...0-9]-*)*[a-z\\u00a1-\\uffff0-9]+)*(?:\\.(?:travelersinsurance|vermögensberatung|vermögensberater|americanexpress|kerryproperties|sandvikcoromant|americanfamily|weatherchannel|international|lifeinsuran...";
const NEW_ANSWER =
  "...0-9]-*)*[a-z\\u00a1-\\uffff0-9]+)*(?:\\.(?:aaa|aarp|abb|abbott|abbvie|abc|able|abogado|abudhabi|ac|academy|accenture|accountant|accountants|aco|actor|ad|ads|adult|ae|aeg|aero|aetna|af|afl|africa|ag|ag...";

test("two ticks post one line per pull request, status repeats them, unsigned calls are refused", async () => {
  const backend = await startBackend();
  try {
    const first = await backend.request("POST", "/api/tick", "{}");
    assert.strictEqual(first.status, 200);
    assert.strictEqual(JSON.stringify(first.json), '{"checked":2,"skipped":0}');

    const second = await backend.request("POST", "/api/tick", "{}");
    assert.strictEqual(JSON.stringify(second.json), '{"checked":0,"skipped":2}');

    const posts = await backend.posts();
    assert.strictEqual(posts.length, 2);
    assert.strictEqual(posts[0], "acme/demo#1 url-regex 5.0.0 -> 5.0.1: 10 of 10 calls give the same answer");

    const [line, note, ...rest] = posts[1].split("\n");
    assert.strictEqual(
      line,
      `acme/demo#2 url-regex 5.0.0 -> 5.0.2: 2 of 10 calls differ, first: url-regex({ strict: false }), ${OLD_ANSWER}, ${NEW_ANSWER}`,
    );
    // Only the prefix is fixed: the Node version and the soul checksum differ from machine to machine.
    assert.strictEqual(note.startsWith("note: node-versions: 8 of 10 calls match on Node "), true);
    assert.strictEqual(rest.length, 0);

    const checkNow = await backend.request("POST", "/api/command", JSON.stringify({ text: "check now" }));
    assert.strictEqual(checkNow.json.reply, "checked 0, skipped 2");

    const unsigned = await backend.request("POST", "/api/tick", "{}", false);
    assert.strictEqual(unsigned.status, 401);

    const wrongSecret = await backend.request("POST", "/api/tick", "{}", true, "not-the-test-secret");
    assert.strictEqual(wrongSecret.status, 401);

    const status = await backend.request("POST", "/api/command", JSON.stringify({ text: "status" }));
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
