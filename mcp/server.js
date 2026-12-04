// Stdio MCP server: one tool, `night_shift_command`, that runs a Night Shift chat command.
// Only protocol lines go to stdout; every log goes to stderr through runner.log.
import { createInterface } from "node:readline";
import { handle } from "../backend/commands.js";
import { log } from "../backend/runner.js";

const TOOL = "night_shift_command";
const MAX_TEXT = 200;

/** @param {unknown} message */
function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

/**
 * @param {unknown} id
 * @param {number} code
 * @param {string} message
 */
function fail(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

/**
 * @param {unknown} id
 * @param {string} text
 * @param {boolean} isError
 */
function toolResult(id, text, isError) {
  send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError } });
}

/** @param {any} msg */
async function dispatch(msg) {
  const id = msg.id;
  switch (msg.method) {
    case "initialize":
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "night-shift", version: "0.1.0" },
        },
      });
      return;
    case "ping":
      send({ jsonrpc: "2.0", id, result: {} });
      return;
    case "tools/list":
      send({
        jsonrpc: "2.0",
        id,
        result: {
          tools: [
            {
              name: TOOL,
              description:
                "Run a Night Shift command: status, why <repo>#<n>, merge <repo>#<n>, revive all <pkg>, shim <repo>#<n>, check now, tick or scan. Returns the reply text.",
              inputSchema: {
                type: "object",
                properties: { text: { type: "string", maxLength: MAX_TEXT } },
                required: ["text"],
              },
            },
          ],
        },
      });
      return;
    case "tools/call": {
      const params = msg.params;
      if (params?.name !== TOOL) return fail(id, -32602, `unknown tool: ${String(params?.name)}`);
      const text = params.arguments?.text;
      if (typeof text !== "string") return toolResult(id, "text must be a string", true);
      if (text.length > MAX_TEXT) return toolResult(id, `text must be at most ${MAX_TEXT} characters`, true);
      try {
        return toolResult(id, await handle(text), false);
      } catch (err) {
        log(`[mcp] command failed: ${err instanceof Error ? err.message : String(err)}`);
        return toolResult(id, err instanceof Error ? err.message : String(err), true);
      }
    }
    default:
      return fail(id, -32601, `method not found: ${String(msg.method)}`);
  }
}

/** @param {string} line */
async function onLine(line) {
  if (!line.trim()) return;
  /** @type {any} */
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return fail(null, -32700, "parse error");
  }
  if (msg === null || typeof msg !== "object" || Array.isArray(msg)) return fail(null, -32600, "invalid request");
  // A message without an id is a notification and gets no reply.
  if (msg.id === undefined || msg.id === null) return;
  try {
    await dispatch(msg);
  } catch (err) {
    log(`[mcp] internal error: ${err instanceof Error ? err.message : String(err)}`);
    fail(msg.id, -32603, "internal error");
  }
}

// Requests run one after another so a slow tick cannot interleave replies.
let queue = Promise.resolve();
const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  queue = queue.then(() => onLine(line));
});
rl.on("close", () => {
  queue.then(() => process.exit(0));
});
