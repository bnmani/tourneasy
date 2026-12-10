import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { FoodTab } from '@/components/FoodTab';
import type { FoodOrder, MyFood } from '@/lib/food';
import { LocaleProvider } from '@/lib/i18n';
import { ThemeProvider } from '@/theme';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/lib/entries', () => ({
  formatCents: (cents: number) => `€${(cents / 100).toFixed(2)}`,
}));

const tournament = { slug: 'app-tournament', name: 'App Tournament', pickupInfo: 'Canteen' };

function order(id: string, overrides: Partial<FoodOrder> = {}): FoodOrder {
  return {
    id,
    orderNumber: `F-${id.toUpperCase()}`,
    status: 'PAID',
    payAtPickup: false,
    collectedAt: null,
    paidAt: '2026-12-05T10:12:00Z',
    createdAt: '2026-12-05T10:10:00Z',
    totalCents: 1250,
    tournament: { ...tournament, orderingOpen: true },
    lines: [
      { name: 'Club sandwich', quantity: 1, unitPriceCents: 650 },
      { name: 'Fresh juice', quantity: 2, unitPriceCents: 300 },
    ],
    qrPng: 'data:image/png;base64,AAAA',
    ...overrides,
  };
}

function show(food: MyFood) {
  return render(
    <ThemeProvider>
      <LocaleProvider>
        <FoodTab food={food} failed={false} onRefresh={async () => {}} />
      </LocaleProvider>
    </ThemeProvider>,
  );
}

describe('Profile › Food', () => {
  it('lets a player order before the deadline, with the first order to collect open', () => {
    show({
      tournaments: [
        {
          slug: 'app-tournament',
          name: 'App Tournament',
          startsOn: '2026-12-05',
          orderBy: '2026-12-05T17:00:00Z',
          pickupInfo: 'Canteen',
        },
      ],
      orders: [order('a1'), order('a2', { totalCents: 400, lines: [] })],
    });
    expect(screen.getByText('App Tournament')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Order more food'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/food/[slug]',
      params: { slug: 'app-tournament' },
    });
    // The first order is open: its summary and QR show; the second is closed.
    expect(screen.getByText('Club sandwich × 1')).toBeTruthy();
    expect(screen.getByLabelText('Pickup QR code for order F-A1')).toBeTruthy();
    expect(screen.queryByLabelText('Pickup QR code for order F-A2')).toBeNull();
    // Tapping the second card opens it.
    fireEvent.press(screen.getByText('F-A2'));
    expect(screen.getByLabelText('Pickup QR code for order F-A2')).toBeTruthy();
  });

  it('after the deadline shows only the order cards; a collected order has no QR', () => {
    show({
      tournaments: [],
      orders: [
        order('b1', {
          collectedAt: '2026-12-05T17:40:00Z',
          qrPng: null,
          tournament: { ...tournament, orderingOpen: false },
        }),
        order('b2', { tournament: { ...tournament, orderingOpen: false } }),
      ],
    });
    expect(screen.queryByLabelText('Order food')).toBeNull();
    expect(screen.queryByLabelText('Order more food')).toBeNull();
    expect(
      screen.getByText(
        'Ordering is closed. Show the QR code at the food desk to collect your order.',
      ),
    ).toBeTruthy();
    // b2 is the first still to collect, so it is the open one.
    expect(screen.getByLabelText('Pickup QR code for order F-B2')).toBeTruthy();
    fireEvent.press(screen.getByText('F-B1'));
    expect(screen.queryByLabelText('Pickup QR code for order F-B1')).toBeNull();
    expect(screen.getByText(/^Collected /)).toBeTruthy();
  });
});
