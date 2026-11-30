import { actorFromRequest } from '@/server/auth/web';
import { apiHandler, json } from '@/server/lib/api';
import { foodMenu } from '@/server/services/food-service';

type Context = { params: Promise<{ slug: string }> };

/**
 * GET /api/v1/tournaments/{slug}/food — the food menu for the app. `offered` is false when the
 * tournament has no food ordering. `canOrder` needs a signed-in player with an entry.
 */
export const GET = apiHandler(async (request, { params }: Context) => {
  const viewer = await actorFromRequest(request);
  const menu = await foodMenu(viewer, (await params).slug);
  if (!menu) return json({ offered: false });
  return json({
    offered: true,
    open: menu.open,
    canOrder: menu.canOrder,
    tournament: { slug: menu.tournament.slug, name: menu.tournament.name },
    orderBy: menu.tournament.foodCutoffAt,
    pickupInfo: menu.tournament.foodPickupInfo,
    items: menu.items.map((i) => ({
      id: i.id,
      name: i.name,
      description: i.description,
      priceCents: i.priceCents,
      allergens: i.allergens,
      noAllergens: i.noAllergens,
      left: i.left,
    })),
  });
});
