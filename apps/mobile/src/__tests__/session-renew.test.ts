import { signedIn } from '@/lib/session';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const answer = (status: number, body: unknown) =>
  ({
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }) as Response;

describe('renewing the sign-in', () => {
  it('renews once when several requests need it at the same time', async () => {
    mockStore.set('tourneasy.refreshToken', 'first');
    let valid = 'first';
    let revoked = false;
    let renewals = 0;
    // Like the website: a refresh token works once, and using it again ends the whole login.
    globalThis.fetch = jest.fn(async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith('/auth/refresh')) {
        renewals += 1;
        const { refreshToken } = JSON.parse(String(init?.body));
        if (revoked || refreshToken !== valid) {
          revoked = true;
          return answer(401, { error: { code: 'TOKEN_INVALID' } });
        }
        valid = 'second';
        return answer(200, { accessToken: 'access', refreshToken: valid });
      }
      return revoked ? answer(401, {}) : answer(200, { data: 'ok' });
    }) as typeof fetch;

    const results = await Promise.all([
      signedIn('GET', '/me/entries'),
      signedIn('GET', '/me/matches'),
      signedIn('GET', '/me/notifications'),
    ]);

    expect(results).toEqual([{ data: 'ok' }, { data: 'ok' }, { data: 'ok' }]);
    expect(renewals).toBe(1);
    expect(mockStore.get('tourneasy.refreshToken')).toBe('second');
  });
});
