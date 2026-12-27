import { prisma, Role, type DrawType } from '@tourneasy/db';
import { EMPTY_COURT_PLAN, firstCourts, seededRng, type CourtPlan } from '@tourneasy/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPlayer, meta, resetDatabase } from '@/test/db';
import { getCourtPlan, saveCourtPlan } from './court-plan-service';
import { generateDraw, publishDraws } from './draw-service';
import { expectedKnockout } from './expected-knockout-service';
import { getSchedule, proposeTournamentSchedule, tournamentCourts } from './schedule-service';
import { actorFromWebToken, createWebSession } from './session-service';

beforeEach(resetDatabase);

const D1 = '2027-03-13';
const D2 = '2027-03-14';

async function person(role?: Role) {
  const p = await createPlayer();
  if (role) await prisma.userRole.create({ data: { userId: p.userId, role } });
  return (await actorFromWebToken((await createWebSession(p.userId, meta, true)).token))!;
}

/** A two-day tournament in a hall with 9 courts, with one or more categories of singles. */
async function setup(events: { drawType: DrawType; entries: number; extra?: object }[]) {
  const venue = await prisma.venue.create({
    data: {
      name: 'Sporthal',
      slug: 'sporthal',
      street: 'Weg',
      houseNumber: '1',
      postcode: '3511 AB',
      city: 'Utrecht',
      province: 'UTRECHT',
      numberOfCourts: 9,
    },
  });
  const t = await prisma.tournament.create({
    data: {
      name: 'Utrecht Open',
      slug: 'utrecht-open',
      startsOn: new Date(D1),
      endsOn: new Date(D2),
      registrationOpensAt: new Date('2026-01-01'),
      registrationClosesAt: new Date('2026-02-01'),
      entryDeadline: new Date('2026-02-01'),
      withdrawalDeadline: new Date('2026-02-01'),
      isPublished: true,
      status: 'CLOSED',
      venueId: venue.id,
      courtsAvailable: 2,
      dayStartTime: '09:00',
      dayEndTime: '18:00',
    },
  });
  const most = Math.max(...events.map((e) => e.entries));
  const players: string[] = [];
  for (let i = 0; i < most; i++) {
    const { userId } = await createPlayer();
    players.push((await prisma.playerProfile.findUniqueOrThrow({ where: { userId } })).id);
  }
  const ids: string[] = [];
  for (const [index, e] of events.entries()) {
    const event = await prisma.tournamentEvent.create({
      data: {
        tournamentId: t.id,
        discipline: index ? 'DE' : 'HE',
        feeCents: 0,
        drawType: e.drawType,
        sortOrder: index,
        ...e.extra,
      },
    });
    ids.push(event.id);
    // The same players in every category.
    for (const [i, playerId] of players.slice(0, e.entries).entries())
      await prisma.registration.create({
        data: {
          eventId: event.id,
          status: 'CONFIRMED',
          participants: {
            create: {
              eventId: event.id,
              playerId,
              role: 'PRIMARY',
              checkInToken: `t${index}-${i}`,
            },
          },
        },
      });
  }
  return { t, events: ids };
}

async function draw(actor: Awaited<ReturnType<typeof person>>, events: string[]) {
  for (const id of events) {
    await generateDraw(actor, id, meta, seededRng(1));
    await publishDraws(actor, id, true, meta);
  }
}

const plan = (o: Partial<CourtPlan>): CourtPlan => ({ ...EMPTY_COURT_PLAN, ...o });
/** 9 courts for one hour, then 1 court for the rest of the first day. */
const bookings = plan({
  blocks: [
    { date: D1, from: '09:00', to: '10:00', courts: firstCourts(9) },
    { date: D1, from: '10:00', to: '18:00', courts: [3] },
  ],
});
const save = (actor: Awaited<ReturnType<typeof person>>, id: string, p: unknown, confirm = true) =>
  saveCourtPlan(actor, id, { plan: p, confirm }, meta);

describe('court bookings of a tournament', () => {
  it('only lets its own organisers read and save them', async () => {
    const { t } = await setup([{ drawType: 'ROUND_ROBIN', entries: 4 }]);
    const mine = await person(Role.ORGANISER);
    const other = await person(Role.ORGANISER);
    await prisma.tournamentOrganiser.create({ data: { tournamentId: t.id, userId: mine.userId } });
    for (const actor of [other, await person()]) {
      await expect(getCourtPlan(actor, t.id, 'en')).rejects.toMatchObject({ code: 'notFound' });
      await expect(save(actor, t.id, bookings)).rejects.toMatchObject({ code: 'notFound' });
    }
    expect(await save(mine, t.id, bookings)).toEqual({ saved: true, outside: [], outOfOrder: [] });
    const loaded = await getCourtPlan(mine, t.id, 'en');
    expect(loaded.plan).toEqual(bookings);
    expect(loaded).toMatchObject({ dates: [D1, D2], maxCourts: 9 });
    expect(loaded.categories[0]!.teams).toEqual([['p0'], ['p1'], ['p2'], ['p3']]);
    expect(await prisma.auditLog.count({ where: { action: 'tournament.courtPlan' } })).toBe(1);
  });

  it('refuses a court booked twice or a court the hall does not have', async () => {
    const { t } = await setup([{ drawType: 'ROUND_ROBIN', entries: 4 }]);
    const actor = await person(Role.ADMIN);
    const [first] = bookings.blocks;
    for (const [blocks, error] of [
      [[first, { ...first, from: '09:30', to: '11:00' }], 'courtTwice'],
      [[{ ...first, courts: [10] }], 'courtsTooMany'],
    ] as const)
      await expect(save(actor, t.id, plan({ blocks: blocks as never }))).rejects.toMatchObject({
        code: 'validation',
        details: { fields: { plan: error } },
      });
    expect((await prisma.tournament.findUniqueOrThrow({ where: { id: t.id } })).courtPlan).toBe(
      null,
    );
  });

  it('plans on the booked courts, and warns without moving matches when a booking changes', async () => {
    const { t, events } = await setup([{ drawType: 'ROUND_ROBIN', entries: 6 }]);
    const actor = await person(Role.ADMIN);
    await draw(actor, events);
    await save(actor, t.id, bookings);
    expect((await tournamentCourts(t.id)).map((c) => c.number)).toEqual(firstCourts(9));
    // 15 matches: 3 at 09:00, none next because of the rest, then court 3 alone.
    expect((await proposeTournamentSchedule(actor, t.id, {}, meta)).unscheduled).toBe(0);
    const before = await prisma.courtSlot.findMany({ orderBy: { id: 'asc' } });
    const view = await getSchedule(actor, t.id);
    expect(view.outsideIds.size).toBe(0);
    for (const m of view.scheduled) {
      const time = m.startsAt!.toISOString().slice(11, 16);
      if (time >= '09:00') expect(m.court!.number).toBe(3);
    }

    const morning = plan({ blocks: [bookings.blocks[0]!] });
    const checked = await save(actor, t.id, morning, false);
    expect(checked.saved).toBe(false);
    expect(checked.outside).toHaveLength(12);
    // The numbers the schedule shows, in order of time.
    const shown = new Map(view.scheduled.map((m) => [m.number, m.startsAt!.toISOString()]));
    for (const m of checked.outside) expect(shown.get(m.number)).toBe(m.startsAt);
    const times = checked.outside.map((m) => m.startsAt);
    expect(times).toEqual([...times].sort());
    expect((await getCourtPlan(actor, t.id, 'en')).plan).toEqual(bookings);

    expect((await save(actor, t.id, morning)).saved).toBe(true);
    expect(await prisma.courtSlot.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
    expect((await getSchedule(actor, t.id)).outsideIds.size).toBe(12);
    expect((await proposeTournamentSchedule(actor, t.id, {}, meta)).unscheduled).toBe(12);
  });

  it('keeps knockouts, real and expected, behind every league', async () => {
    const { t, events } = await setup([
      { drawType: 'GROUPS_KNOCKOUT', entries: 8, extra: { groupSize: 4, advancePerGroup: 1 } },
      { drawType: 'KNOCKOUT', entries: 4 },
      { drawType: 'ROUND_ROBIN', entries: 6 },
    ]);
    const actor = await person(Role.ADMIN);
    await draw(actor, events);
    await save(
      actor,
      t.id,
      plan({
        leaguesFirst: 'TOURNAMENT',
        breaks: [D1, D2].map((date) => ({
          date,
          mode: 'BEFORE_KNOCKOUT',
          minutes: 45,
          from: '12:00',
          until: '14:00',
        })),
      }),
    );
    expect((await proposeTournamentSchedule(actor, t.id, {}, meta)).unscheduled).toBe(0);
    const slots = await prisma.courtSlot.findMany({
      include: { match: { include: { draw: true } } },
    });
    const knockout = slots.filter((s) => s.match!.draw.eventId === events[1]);
    const leagues = slots.filter((s) => s.match!.draw.eventId !== events[1]);
    const done = Math.max(...leagues.map((s) => s.endsAt.getTime()));
    const wait = (d: Date) => (d.getTime() - done) / 60_000;
    expect(Math.min(...knockout.map((s) => wait(s.startsAt)))).toBeGreaterThanOrEqual(45);
    const [expected] = await expectedKnockout(t.id, 'en');
    expect(wait(expected!.rounds[0]!.from)).toBeGreaterThanOrEqual(45);
  });

  it('says which planned matches break a new order of play, and moves none of them', async () => {
    const { t, events } = await setup([
      { drawType: 'KNOCKOUT', entries: 4 },
      { drawType: 'ROUND_ROBIN', entries: 6 },
    ]);
    const actor = await person(Role.ADMIN);
    await draw(actor, events);
    await proposeTournamentSchedule(actor, t.id, {}, meta);
    const before = await prisma.courtSlot.findMany({ orderBy: { id: 'asc' } });
    const order = plan({ leaguesFirst: 'TOURNAMENT' });
    const checked = await save(actor, t.id, order, false);
    expect(checked.saved).toBe(false);
    expect(checked.outOfOrder.length).toBeGreaterThan(0);
    expect(new Set(checked.outOfOrder.map((m) => m.problem))).toEqual(new Set(['knockoutEarly']));
    const saved = await save(actor, t.id, order);
    expect(saved).toEqual({ ...checked, saved: true });
    expect(await prisma.courtSlot.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
    expect((await getSchedule(actor, t.id)).orderProblems.size).toBe(checked.outOfOrder.length);
    // Proposing again puts it right.
    await proposeTournamentSchedule(actor, t.id, {}, meta);
    expect((await getSchedule(actor, t.id)).orderProblems.size).toBe(0);
  });

  it('forgets bookings of days the tournament no longer has', async () => {
    const { t } = await setup([{ drawType: 'ROUND_ROBIN', entries: 4 }]);
    const actor = await person(Role.ADMIN);
    await save(actor, t.id, bookings);
    await prisma.tournament.update({ where: { id: t.id }, data: { startsOn: new Date(D2) } });
    expect((await getCourtPlan(actor, t.id, 'en')).plan).toEqual(EMPTY_COURT_PLAN);
    expect(await tournamentCourts(t.id)).toHaveLength(2);
  });
});
