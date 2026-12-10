import { apiGet } from '@/lib/api';
import { showPaymentSheet } from '@/lib/entries';
import { currentAccessToken, signedIn } from '@/lib/session';

/** A tournament the player entered where food can be ordered now. */
export type FoodTournament = {
  slug: string;
  name: string;
  startsOn: string;
  /** The order deadline. */
  orderBy: string;
  pickupInfo: string | null;
};

/** One of the player's own food orders (paid, or to pay at pickup). */
export type FoodOrder = {
  id: string;
  orderNumber: string;
  status: 'PAID' | 'PENDING';
  payAtPickup: boolean;
  collectedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  totalCents: number;
  tournament: { slug: string; name: string; pickupInfo: string | null; orderingOpen: boolean };
  lines: { name: string; quantity: number; unitPriceCents: number }[];
  /** The pickup QR as a PNG data URL; null once collected. */
  qrPng: string | null;
};

export type MyFood = { tournaments: FoodTournament[]; orders: FoodOrder[] };

/** GET /me/food — what the Profile Food tab shows. */
export async function fetchMyFood(): Promise<MyFood> {
  const body = await signedIn<MyFood>('GET', '/me/food');
  return body ?? { tournaments: [], orders: [] };
}

/** The Food tab shows only when there is somewhere to order or an order to see. */
export function hasFood(food: MyFood | null): boolean {
  return !!food && (food.tournaments.length > 0 || food.orders.length > 0);
}

export type FoodItem = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  allergens: string[];
  noAllergens: boolean;
  /** Portions left; null when there is no limit. */
  left: number | null;
};

export type FoodMenu =
  | { offered: false }
  | {
      offered: true;
      open: boolean;
      canOrder: boolean;
      tournament: { slug: string; name: string };
      orderBy: string | null;
      pickupInfo: string | null;
      items: FoodItem[];
    };

/** GET /tournaments/{slug}/food — the menu; signed in so the website knows whether I may order. */
export function fetchFoodMenu(slug: string): Promise<FoodMenu> {
  return apiGet<FoodMenu>(
    `/tournaments/${encodeURIComponent(slug)}/food`,
    undefined,
    currentAccessToken() ?? undefined,
  );
}

type FoodCheckout =
  | { kind: 'placed'; orderId: string }
  | {
      kind: 'pay';
      orderId: string;
      clientSecret: string;
      publishableKey: string;
      totalCents: number;
    };

export type FoodOutcome = 'paid' | 'placed' | 'canceled' | 'processing';

/**
 * Places a food order and pays it with Stripe's payment sheet. 'placed' means it is paid at
 * pickup (no online payment set up). A closed sheet leaves an unpaid order the website drops.
 */
export async function orderFood(
  slug: string,
  lines: { itemId: string; quantity: number }[],
): Promise<FoodOutcome> {
  const checkout = await signedIn<FoodCheckout>(
    'POST',
    `/tournaments/${encodeURIComponent(slug)}/food/orders`,
    { lines },
  );
  if (!checkout) throw new Error('The order could not be placed.');
  if (checkout.kind === 'placed') return 'placed';
  if ((await showPaymentSheet(checkout.clientSecret, checkout.publishableKey)) === 'canceled') {
    return 'canceled';
  }
  // Ask the website, which checks with Stripe, rather than trusting the phone.
  const order = await signedIn<{ status: string }>('GET', `/me/food/orders/${checkout.orderId}`);
  return order?.status === 'PAID' ? 'paid' : 'processing';
}

/** The allergen codes the website stores, as words to show. */
export const ALLERGEN_LABELS: Record<string, string> = {
  gluten: 'Gluten',
  crustaceans: 'Crustaceans',
  eggs: 'Eggs',
  fish: 'Fish',
  peanuts: 'Peanuts',
  soybeans: 'Soy',
  milk: 'Milk',
  nuts: 'Tree nuts',
  celery: 'Celery',
  mustard: 'Mustard',
  sesame: 'Sesame',
  sulphites: 'Sulphites',
  lupin: 'Lupin',
  molluscs: 'Molluscs',
};
