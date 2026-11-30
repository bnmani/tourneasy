jest.mock('@stripe/stripe-react-native', () => ({}));

import { billingDetails } from '@/lib/entries';
import type { Profile } from '@/lib/session';

describe('billingDetails', () => {
  it('fills name, email and the Netherlands from the profile', () => {
    const profile = {
      firstName: 'Sam',
      prefix: 'van',
      lastName: 'Dijk',
      email: 'sam@example.com',
    } as Profile;
    expect(billingDetails(profile)).toEqual({
      name: 'Sam van Dijk',
      email: 'sam@example.com',
      address: { country: 'NL' },
    });
  });

  it('only sets the country when nobody is signed in', () => {
    expect(billingDetails(null)).toEqual({ address: { country: 'NL' } });
  });
});
