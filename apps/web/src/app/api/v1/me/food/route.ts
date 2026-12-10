import { apiHandler, json, requireApiActor } from '@/server/lib/api';
import { myFood } from '@/server/services/food-service';

/**
 * GET /api/v1/me/food — the app's Food tab: tournaments the player entered where food can be
 * ordered now, and the player's own orders (pickup QR as a PNG data URL while still to collect).
 */
export const GET = apiHandler(async (request) => {
  return json(await myFood(await requireApiActor(request)));
});
