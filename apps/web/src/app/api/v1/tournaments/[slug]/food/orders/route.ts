import { apiHandler, json, readJson, requireApiActor } from '@/server/lib/api';
import { requestMetaFromHeaders } from '@/server/lib/request-meta';
import { placeFoodOrder } from '@/server/services/food-service';

type Context = { params: Promise<{ slug: string }> };

/**
 * POST /api/v1/tournaments/{slug}/food/orders — { lines: [{ itemId, quantity }] } → the order,
 * and the Stripe client secret for the app's payment sheet (kind 'pay'), or kind 'placed' when
 * it is paid at pickup.
 */
export const POST = apiHandler(async (request, { params }: Context) => {
  const result = await placeFoodOrder(
    await requireApiActor(request),
    (await params).slug,
    await readJson(request),
    requestMetaFromHeaders(request.headers),
  );
  return json(result, { status: 201 });
});
