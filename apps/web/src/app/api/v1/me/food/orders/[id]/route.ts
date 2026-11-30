import { apiHandler, json, requireApiActor } from '@/server/lib/api';
import { reconcileFoodOrder } from '@/server/services/food-service';

type Context = { params: Promise<{ id: string }> };

/** GET /api/v1/me/food/orders/{id} — a food order's status, checked with Stripe (after the payment sheet). */
export const GET = apiHandler(async (request, { params }: Context) => {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'not found' }, { status: 404 });
  const { status } = await reconcileFoodOrder(await requireApiActor(request), id);
  return json({ status });
});
