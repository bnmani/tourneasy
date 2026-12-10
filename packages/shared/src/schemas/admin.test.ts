import { describe, expect, it } from 'vitest';
import { tournamentSchema } from './admin';

describe('tournamentSchema', () => {
  it('reports the missing fields of an empty form instead of crashing', () => {
    const result = tournamentSchema.safeParse({
      name: '',
      startsOn: '',
      endsOn: '',
      registrationOpensAt: '',
      registrationClosesAt: '',
      withdrawalDeadline: '',
    });
    expect(result.success).toBe(false);
    const paths = result.error!.issues.map((i) => i.path[0]);
    expect(paths).toContain('startsOn');
    expect(paths).toContain('registrationClosesAt');
  });
});
