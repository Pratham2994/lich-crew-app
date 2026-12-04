import { notify } from "./gateway.js";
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
    else if (!process.env.KIROCREW_PROXY_SECRET) log("[chat] no app token, notification skipped");
    else {
      const cut = text.indexOf("\n");
      if (cut === -1) await notify(text, "");
      else await notify(text.slice(0, cut), text.slice(cut + 1));
    }
  } catch (err) {
    log("[chat] post failed:", err instanceof Error ? err.message : String(err));
  }
}
