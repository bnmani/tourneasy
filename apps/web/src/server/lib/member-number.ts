import type { Prisma } from '@tourneasy/db';

/**
 * The lowest member number no player profile holds, so numbers released by a clean up are
 * given out again (D144). The lock lasts until the transaction ends: two sign-ups at once
 * can't get the same number.
 */
export async function nextMemberNumber(tx: Prisma.TransactionClient): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('member_number'))`;
  // With N profiles, at least one of the first N + 1 numbers is free.
  const [row] = await tx.$queryRaw<{ value: number }[]>`
    SELECT min(n)::int AS value
    FROM generate_series(100001, 100001 + (SELECT count(*)::int FROM "PlayerProfile")) AS n
    WHERE NOT EXISTS (SELECT 1 FROM "PlayerProfile" WHERE "memberNumber" = 'TE' || n)`;
  return `TE${row!.value}`;
}
