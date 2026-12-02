import { notify } from "./sdk.js";
import * as fixtures from "./fixtures.js";
import { log } from "./runner.js";
/**
 * Posts one chat message. In Fixture_Mode (NIGHT_SHIFT_FIXTURES set) it goes
 * to the Outbox instead of the real notification route. A failed post is logged
 * and swallowed, so one lost message never stops a tick or a command.
 * @param {string} text
 * @returns {Promise<void>}
 */
export async function post(text) {
  try {
    if (process.env.NIGHT_SHIFT_FIXTURES) await fixtures.post(text);
    else await notify(text);
  } catch (err) {
    log("[chat] post failed:", err instanceof Error ? err.message : String(err));
  }
}
