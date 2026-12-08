import { prisma } from '@tourneasy/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createPlayer, resetDatabase } from '@/test/db';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

const numberOf = async (email: string) =>
  (await prisma.playerProfile.findFirstOrThrow({ where: { user: { email } } })).memberNumber;

describe('member numbers', () => {
  it('gives a released number to the next player, then carries on at the top', async () => {
    const [a, b, c] = [await createPlayer(), await createPlayer(), await createPlayer()];
    expect(await numberOf(c.email)).toBe('TE100003');
    await prisma.playerProfile.delete({ where: { memberNumber: await numberOf(b.email) } });

    expect(await numberOf((await createPlayer()).email)).toBe('TE100002');
    expect(await numberOf((await createPlayer()).email)).toBe('TE100004');
    expect(await numberOf(a.email)).toBe('TE100001');
  });

  it('gives different numbers to sign-ups at the same moment', async () => {
    const players = await Promise.all([createPlayer(), createPlayer(), createPlayer()]);
    const numbers = await Promise.all(players.map((p) => numberOf(p.email)));
    expect(numbers.sort()).toEqual(['TE100001', 'TE100002', 'TE100003']);
  });
});
