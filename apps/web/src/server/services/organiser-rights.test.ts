import { prisma, Role } from '@tourneasy/db';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPlayer, meta, resetDatabase } from '@/test/db';
import { deleteDraft } from './draw-service';
import { assertCan, can } from './permissions';
import { actorFromWebToken, createWebSession } from './session-service';
import { setOrganiserRights } from './tournament-service';

beforeEach(resetDatabase);

async function actorWith(role: Role) {
  const p = await createPlayer();
  await prisma.userRole.create({ data: { userId: p.userId, role } });
  return (await actorFromWebToken((await createWebSession(p.userId, meta, true)).token))!;
}

async function tournament(organiserId?: string) {
  const venue = await prisma.venue.create({
    data: {
      name: 'Hal',
      slug: `hal-${Math.random().toString(36).slice(2, 8)}`,
      street: 'Sportlaan',
      houseNumber: '1',
      postcode: '3511 AB',
      city: 'Utrecht',
      province: 'UTRECHT',
      numberOfCourts: 4,
    },
  });
  return prisma.tournament.create({
    data: {
      name: 'Rechten',
      slug: `rechten-${Math.random().toString(36).slice(2, 8)}`,
      venueId: venue.id,
      startsOn: new Date('2027-03-13'),
      endsOn: new Date('2027-03-13'),
      registrationOpensAt: new Date('2026-01-01'),
      registrationClosesAt: new Date('2027-02-01'),
      entryDeadline: new Date('2027-02-01'),
      withdrawalDeadline: new Date('2027-02-01'),
      ...(organiserId ? { organisers: { create: { userId: organiserId } } } : {}),
    },
  });
}

describe('organiser rights', () => {
  it('a new organiser may change entries, draws and results, but not decide refunds', async () => {
    const org = await actorWith(Role.ORGANISER);
    const t = await tournament(org.userId);
    expect(await can(org, t.id, 'entries')).toBe(true);
    expect(await can(org, t.id, 'draws')).toBe(true);
    expect(await can(org, t.id, 'results')).toBe(true);
    expect(await can(org, t.id, 'refund')).toBe(false);
  });

  it('a right that is off is refused as forbidden; other tournaments stay not found', async () => {
    const org = await actorWith(Role.ORGANISER);
    const mine = await tournament(org.userId);
    const other = await tournament();
    await prisma.tournamentOrganiser.updateMany({
      where: { tournamentId: mine.id },
      data: { canManageDraws: false },
    });
    await expect(assertCan(org, mine.id, 'draws')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(assertCan(org, mine.id, 'entries')).resolves.toBe(org);
    await expect(assertCan(org, other.id, 'entries')).rejects.toMatchObject({ code: 'notFound' });
    await expect(assertCan(null, mine.id, 'entries')).rejects.toMatchObject({
      code: 'unauthorized',
    });
  });

  it('admins can do everything, whatever the switches say', async () => {
    const admin = await actorWith(Role.ADMIN);
    const t = await tournament();
    for (const right of ['entries', 'draws', 'results', 'refund'] as const)
      expect(await can(admin, t.id, right)).toBe(true);
  });

  it('turning draws off stops a real draw change', async () => {
    const org = await actorWith(Role.ORGANISER);
    const t = await tournament(org.userId);
    await prisma.tournamentOrganiser.updateMany({
      where: { tournamentId: t.id },
      data: { canManageDraws: false },
    });
    // The right is checked before anything about the event is looked at.
    const event = await prisma.tournamentEvent.create({
      data: { tournamentId: t.id, discipline: 'HE', name: 'HE open', feeCents: 0 },
    });
    await expect(deleteDraft(org, event.id, meta)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('only an admin sets the rights, and it is audited', async () => {
    const admin = await actorWith(Role.ADMIN);
    const org = await actorWith(Role.ORGANISER);
    const t = await tournament(org.userId);
    const rights = {
      canManageEntries: false,
      canManageDraws: true,
      canEnterResults: true,
      canRefund: true,
    };
    await expect(setOrganiserRights(org, t.id, org.userId, rights, meta)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await setOrganiserRights(admin, t.id, org.userId, rights, meta);
    expect(await can(org, t.id, 'entries')).toBe(false);
    expect(await can(org, t.id, 'refund')).toBe(true);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'tournament.organiser.rights', entityId: t.id },
    });
    expect(audit).not.toBeNull();
    await expect(setOrganiserRights(admin, t.id, admin.userId, rights, meta)).rejects.toMatchObject(
      { code: 'notFound' },
    );
  });
});
