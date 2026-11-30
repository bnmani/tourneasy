import { showPaymentSheet } from '@/lib/entries';
import { hasFood, orderFood } from '@/lib/food';
import { signedIn } from '@/lib/session';

jest.mock('@/lib/session', () => ({ signedIn: jest.fn(), currentAccessToken: () => 'token' }));
jest.mock('@/lib/entries', () => ({ showPaymentSheet: jest.fn() }));

const lines = [{ itemId: 'i1', quantity: 2 }];

describe('food', () => {
  beforeEach(() => jest.mocked(signedIn).mockReset());

  it('shows the Food tab only when there is somewhere to order or an order', () => {
    expect(hasFood(null)).toBe(false);
    expect(hasFood({ tournaments: [], orders: [] })).toBe(false);
    expect(hasFood({ tournaments: [{} as never], orders: [] })).toBe(true);
    expect(hasFood({ tournaments: [], orders: [{} as never] })).toBe(true);
  });

  it('places an order to pay at pickup without the payment sheet', async () => {
    jest.mocked(signedIn).mockResolvedValueOnce({ kind: 'placed', orderId: 'o1' });
    expect(await orderFood('app-tournament', lines)).toBe('placed');
    expect(signedIn).toHaveBeenCalledWith('POST', '/tournaments/app-tournament/food/orders', {
      lines,
    });
    expect(showPaymentSheet).not.toHaveBeenCalled();
  });

  it('pays with the sheet, then asks the website whether it is paid', async () => {
    jest
      .mocked(signedIn)
      .mockResolvedValueOnce({
        kind: 'pay',
        orderId: 'o2',
        clientSecret: 'cs',
        publishableKey: 'pk',
        totalCents: 700,
      })
      .mockResolvedValueOnce({ status: 'PAID' });
    jest.mocked(showPaymentSheet).mockResolvedValueOnce('done');
    expect(await orderFood('app-tournament', lines)).toBe('paid');
    expect(showPaymentSheet).toHaveBeenCalledWith('cs', 'pk');
    expect(signedIn).toHaveBeenLastCalledWith('GET', '/me/food/orders/o2');
  });

  it('stops when the player closes the payment sheet', async () => {
    jest.mocked(signedIn).mockResolvedValueOnce({
      kind: 'pay',
      orderId: 'o3',
      clientSecret: 'cs',
      publishableKey: 'pk',
      totalCents: 700,
    });
    jest.mocked(showPaymentSheet).mockResolvedValueOnce('canceled');
    expect(await orderFood('app-tournament', lines)).toBe('canceled');
    expect(signedIn).toHaveBeenCalledTimes(1);
  });
});
