// Phase 3 end-to-end: needs network (npm ci and npx lich-cli), because the check and the re-check install packages.
import assert from "node:assert";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startBackend } from "./helpers.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SURGEON = path.join(ROOT, "test", "fixtures", "night-shift", "surgeon.js");

test("shim pushes a passing Shim for the differing pull request and refuses the one that is the same", async () => {
  const backend = await startBackend({ NIGHT_SHIFT_SURGEON_CMD: `node ${SURGEON}` });
  try {
    const tick = await backend.request("POST", "/tick", "{}");
    assert.strictEqual(JSON.stringify(tick.json), '{"checked":2,"skipped":0}');

    const shim = await backend.request("POST", "/command", JSON.stringify({ text: "shim acme/demo#2" }));
    assert.strictEqual(
      shim.json.reply,
      "acme/demo#2 url-regex: shim gives the same answer on 10 of 10 calls, pushed to dependabot/npm_and_yarn/url-regex-5.0.2. Dependabot will no longer rebase this pull request.",
    );

    const pushes = (await backend.outbox()).filter((l) => l.type === "push");
    assert.strictEqual(pushes.length, 1);
    assert.strictEqual(pushes[0].repo, "acme/demo");
    assert.strictEqual(pushes[0].branch, "dependabot/npm_and_yarn/url-regex-5.0.2");
    const files = pushes[0].files;
    assert.strictEqual(files.includes("package-lock.json"), true);
    assert.strictEqual(files.includes("package.json"), true);
    assert.strictEqual(files.includes(".lich/shims/url-regex/index.js"), true);
    assert.strictEqual(files.includes(".lich/shims/url-regex/package.json"), true);

    const refused = await backend.request("POST", "/command", JSON.stringify({ text: "shim acme/demo#1" }));
    assert.strictEqual(refused.json.reply, "not shimming acme/demo#1: result is same");
    const after = (await backend.outbox()).filter((l) => l.type === "push");
    assert.strictEqual(after.length, 1);
  } finally {
    await backend.stop();
  }
});
