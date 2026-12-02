import { notify } from "./sdk.js";
import * as fixtures from "./fixtures.js";

/**
 * Posts one chat message. In Fixture_Mode (NIGHT_SHIFT_FIXTURES set) it goes
 * to the Outbox instead of the real notification route.
 * @param {string} text
 * @returns {Promise<void>}
 */
export async function post(text) {
  if (process.env.NIGHT_SHIFT_FIXTURES) {
    await fixtures.post(text);
    return;
  }
  await notify(text);
}
