import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const roots = ["backend", "mcp", "scripts", "test"];
let failed = false;

/** @param {string} dir */
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walk(path);
    } else if (entry.name.endsWith(".js")) {
      try {
        execFileSync(process.execPath, ["--check", path], { stdio: "pipe" });
      } catch (err) {
        failed = true;
        console.error(`syntax error in ${path}`);
        console.error(String(/** @type {any} */ (err).stderr ?? err));
      }
    }
  }
}

for (const root of roots) {
  if (existsSync(root)) walk(root);
}
process.exit(failed ? 1 : 0);
