// Phase 2 end-to-end: needs network (npm registry and advisory sources), because lich scan looks them up.
import assert from "node:assert";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { startBackend } from "./helpers.js";

test("the first scan after a seeded empty state posts one death notice, the second posts none, revive finds no revival", async () => {
  const backend = await startBackend();
  try {
    await fs.mkdir(path.join(backend.dir, "data"), { recursive: true });
    await fs.writeFile(path.join(backend.dir, "data", "scan-last.json"), '{"version":1,"repos":{},"notices":{}}');

    const first = await backend.request("POST", "/api/scan", "{}");
    assert.strictEqual(first.status, 200);
    assert.strictEqual(JSON.stringify(first.json), '{"notices":1}');
    const second = await backend.request("POST", "/api/scan", "{}");
    assert.strictEqual(JSON.stringify(second.json), '{"notices":0}');

    const posts = await backend.posts();
    assert.strictEqual(posts.length, 1);
    const lines = posts[0].split("\n");
    assert.strictEqual(lines.length, 4);
    assert.strictEqual(lines[0], "Death notice: url-regex");
    // Prefix only: the advisory sources may list further advisory ids for url-regex 5.0.0 over time.
    assert.strictEqual(lines[1].startsWith("reason: advisory, stale, GHSA-v4rh-8p82-6h5w"), true);
    assert.strictEqual(lines[2], "repos: acme/demo");
    assert.strictEqual(lines[3], "fix: revive");

    const before = (await backend.outbox()).length;
    const revive = await backend.request("POST", "/api/command", JSON.stringify({ text: "revive all url-regex" }));
    assert.strictEqual(revive.json.reply, "no checked revival in the catalogue for url-regex");
    const after = await backend.outbox();
    assert.strictEqual(after.length, before);
    assert.strictEqual(after.filter((l) => l.type === "pull" || l.type === "push").length, 0);
  } finally {
    await backend.stop();
  }
});
