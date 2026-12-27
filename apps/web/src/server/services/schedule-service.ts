/**
 * Schedule (Phase 6b, D56): proposed automatically over the tournament's courts and days,
 * adjusted by hand (move, swap, take off), then published. Changes after publishing are
 * marked so players notice them. The database refuses two matches on one court at once.
 */
import { prisma, type Prisma } from '@tourneasy/db';
import {
  amsterdamLocalToUtc,
  amsterdamToday,
  applyEvents,
  bookedCourts,
  courtPlanSchema,
  defaultRestMinutes,
  EMPTY_COURT_PLAN,
  firstCourts,
  isKnockoutMatch,
  outOfOrder,
  outsideBooking,
  planDays,
  planForDates,
  slotMinutes,
  utcToAmsterdamLocal,
  checkedInFor,
  formatDate,
  formatTime,
  proposeSchedule,
  restConflicts,
  rulesForMatch,
  type CourtPlan,
  type ScheduleDay as PlanDay,
  type FixedSlot,
  type Game,
  type ScheduleMatch,
  type ScoreEvent,
} from '@tourneasy/shared';
import { messages } from '@tourneasy/shared/i18n';
import { z } from 'zod';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import type { RequestMeta } from '../lib/request-meta';
import { parseInput } from '../lib/validation';
import { appUrl, siteUrl } from '../lib/urls';
import type { ScheduleDay } from '../email/templates';
import { enqueueEmails } from './notification-service';
import { assertCan, assertCanManageTournament } from './permissions';
import { eventText, fullName, publicName } from './registration-service';
import type { Actor } from './session-service';
import { emailLogo } from './logo-service';
import { isCheckInClosed, isScoreLocked } from '../lib/match-lock';
import { notifySchedulePushed } from './push-service';

type Tx = Prisma.TransactionClient;

const entrySelect = {
  id: true,
  registrationId: true,
  seed: true,
  registration: {
    select: {
      participants: {
        where: { active: true },
        orderBy: { role: 'asc' },
        select: {
          id: true,
          checkedInAt: true,
          player: {
            select: {
              id: true,
              userId: true,
              memberNumber: true,
              firstName: true,
              lastNamePrefix: true,
              lastName: true,
              dateOfBirth: true,
              club: { select: { name: true, shortName: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.DrawEntrySelect;

export const matchSelect = {
  id: true,
  matchNumber: true,
  round: true,
  bracket: true,
  status: true,
  version: true,
  nextMatchId: true,
  nextMatchSlot: true,
  loserNextMatchId: true,
  loserNextMatchSlot: true,
  winnerEntryId: true,
  umpireStartServer: true,
  startedAt: true,
  completedAt: true,
  lockedAt: true,
  scoreUnlockedAt: true,
  entryA: { select: entrySelect },
  entryB: { select: entrySelect },
  sets: { orderBy: { setNumber: 'asc' }, select: { setNumber: true, scoreA: true, scoreB: true } },
  slot: {
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      createdAt: true,
      updatedAt: true,
      court: { select: { id: true, number: true, name: true } },
    },
  },
  draw: {
    select: {
      id: true,
      type: true,
      stage: true,
      name: true,
      status: true,
      size: true,
      event: {
        select: {
          id: true,
          sortOrder: true,
          discipline: true,
          name: true,
          drawType: true,
          restMinutes: true,
          bestOf: true,
          pointsToWin: true,
          pointsCap: true,
          koScoringFrom: true,
          koBestOf: true,
          koPointsToWin: true,
          koPointsCap: true,
          ageCategory: { select: { code: true, name: true } },
          levelClass: { select: { code: true } },
          tournamentId: true,
        },
      },
    },
  },
} satisfies Prisma.MatchSelect;
export type MatchRow = Prisma.MatchGetPayload<{ select: typeof matchSelect }>;

/** "Anna de Vries / Bram Jansen"; on public pages under-16s are shortened (D83). */
export const sideName = (entry: MatchRow['entryA'], publicView = false) =>
  entry?.registration
    ? entry.registration.participants
        .map((p) => (publicView ? publicName(p.player) : fullName(p.player)))
        .join(' / ')
    : null;
/** The side's club(s), once each: "BC Utrecht" or "BC Utrecht / Amstel" (exports, D79). */
export const sideClub = (entry: MatchRow['entryA']) => {
  const clubs = [
    ...new Set(
      entry?.registration?.participants.map((p) => p.player.club?.name).filter(Boolean) ?? [],
    ),
  ];
  return clubs.length ? clubs.join(' / ') : null;
};
export const sidePlayers = (entry: MatchRow['entryA']) =>
  entry?.registration?.participants.map((p) => p.player.id) ?? [];

export async function loadTournament(tournamentId: string) {
  const t = await prisma.tournament.findFirst({
    where: { id: tournamentId, deletedAt: null },
    select: {
      id: true,
      name: true,
      slug: true,
      startsOn: true,
      endsOn: true,
      dayStartTime: true,
      dayEndTime: true,
      matchMinutes: true,
      singleGameMinutes: true,
      noShowMinutes: true,
      restMinutes: true,
      courtsAvailable: true,
      courtPlan: true,
      schedulePublishedAt: true,
      venue: { select: { id: true, numberOfCourts: true } },
    },
  });
  if (!t) throw new AppError('notFound');
  return t;
}
type TournamentRow = Awaited<ReturnType<typeof loadTournament>>;

/**
 * The tournament's courts (created for the venue on first use). One read when they all exist,
 * which is nearly always: this runs on every schedule page load (D124).
 */
async function ensureCourts(tx: Tx | typeof prisma, t: TournamentRow) {
  if (!t.venue) throw new AppError('noVenue');
  const numbers = courtNumbers(t);
  const find = () =>
    tx.court.findMany({
      where: { venueId: t.venue!.id, number: { in: numbers } },
      orderBy: { number: 'asc' },
      select: { id: true, number: true, name: true },
    });
  const existing = await find();
  if (existing.length >= numbers.length) return existing;
  const have = new Set(existing.map((c) => c.number));
  await tx.court.createMany({
    data: numbers.filter((n) => !have.has(n)).map((number) => ({ venueId: t.venue!.id, number })),
    skipDuplicates: true,
  });
  return find();
}

/**
 * The courts a tournament plays on: the ones it booked, or else numbers 1 up to its own court
 * count or the venue's.
 * A venue can have court rows above that number, so never list a venue's courts directly.
 */
export async function tournamentCourts(tournamentId: string) {
  const t = await loadTournament(tournamentId);
  return t.venue ? ensureCourts(prisma, t) : [];
}

/** The tournament's courts, for the match desk (D126). */
export async function deskCourts(actor: Actor, tournamentId: string) {
  await assertCanManageTournament(actor, tournamentId);
  return tournamentCourts(tournamentId);
}

type PlanFields = Pick<
  TournamentRow,
  'startsOn' | 'endsOn' | 'dayStartTime' | 'dayEndTime' | 'courtsAvailable' | 'courtPlan'
> & { venue: { numberOfCourts: number } | null };

/** The tournament's days, "YYYY-MM-DD". */
export function tournamentDates(t: Pick<TournamentRow, 'startsOn' | 'endsOn'>) {
  const dates: string[] = [];
  for (let d = new Date(t.startsOn); d <= t.endsOn; d = new Date(d.getTime() + 86_400_000))
    dates.push(d.toISOString().slice(0, 10));
  return dates;
}

/** Court bookings, breaks and order of play for the days the tournament has now. */
export function courtPlanOf(t: Pick<PlanFields, 'startsOn' | 'endsOn' | 'courtPlan'>): CourtPlan {
  const stored = courtPlanSchema.safeParse(t.courtPlan);
  return planForDates(stored.success ? stored.data : EMPTY_COURT_PLAN, tournamentDates(t));
}

/** The courts and times of every day when no courts are booked. */
export const courtDefaults = (t: PlanFields) => ({
  from: t.dayStartTime ?? '09:00',
  to: t.dayEndTime ?? '22:00',
  courts: firstCourts(t.courtsAvailable ?? t.venue?.numberOfCourts ?? 0),
});

export const courtNumbers = (t: PlanFields) =>
  bookedCourts(courtPlanOf(t)) ?? courtDefaults(t).courts;

/**
 * Playing days in UTC (Dutch clock times): the booked times per court minus breaks, or else
 * every day from the start time to the end time.
 */
export function scheduleDays(t: PlanFields, courts: { id: string; number: number }[]) {
  const ids = new Map(courts.map((c) => [c.number, c.id]));
  return planDays(
    courtPlanOf(t),
    tournamentDates(t),
    courtDefaults(t),
    (date, hhmm) => amsterdamLocalToUtc(`${date}T${hhmm}`)!,
    (number) => ids.get(number),
  );
}

/** What the planner needs to know about the order of play. */
export function playOrder(plan: CourtPlan) {
  return {
    leaguesFirst: plan.leaguesFirst === 'OFF' ? null : plan.leaguesFirst,
    dateOf: (eventId: string) =>
      plan.leaguesFirst === 'DAY' ? (plan.eventDays[eventId] ?? null) : null,
  };
}
export const phaseOf = (draw: { stage: string; type: string }) =>
  isKnockoutMatch(draw) ? ('KNOCKOUT' as const) : ('LEAGUE' as const);

/** Planned matches still to play that break the order of play or a player's break. */
export function orderProblems(
  matches: Awaited<ReturnType<typeof tournamentMatches>>,
  plan: CourtPlan,
  days: PlanDay[],
) {
  const order = playOrder(plan);
  const planned = matches.filter((m) => m.slot);
  const found = outOfOrder(
    planned.map((m) => ({
      matchId: m.id,
      date: utcToAmsterdamLocal(m.slot!.startsAt).slice(0, 10),
      eventDate: order.dateOf(m.draw.event.id),
      start: m.slot!.startsAt,
      end: m.slot!.endsAt,
      players: [...sidePlayers(m.entryA), ...sidePlayers(m.entryB)],
      phase: phaseOf(m.draw),
    })),
    days,
    order.leaguesFirst,
  );
  for (const m of planned)
    if (m.status !== 'SCHEDULED' && m.status !== 'CALLED') found.delete(m.id);
  return found;
}

/** All matches of published draws that need a court (byes and cancelled ones don't). */
export async function tournamentMatches(tournamentId: string) {
  return prisma.match.findMany({
    where: {
      draw: { status: { not: 'DRAFT' }, event: { tournamentId, deletedAt: null } },
      status: { notIn: ['BYE', 'CANCELLED'] },
    },
    orderBy: [{ slot: { startsAt: 'asc' } }, { matchNumber: 'asc' }],
    select: matchSelect,
  });
}

function feedersOf(
  matches: { id: string; nextMatchId: string | null; loserNextMatchId: string | null }[],
) {
  const feeders = new Map<string, string[]>();
  for (const m of matches) {
    for (const target of [m.nextMatchId, m.loserNextMatchId]) {
      if (target) feeders.set(target, [...(feeders.get(target) ?? []), m.id]);
    }
  }
  return feeders;
}

const restFor = (m: MatchRow, tournamentRest: number) =>
  m.draw.event.restMinutes ?? defaultRestMinutes(m.draw.event.drawType, tournamentRest);

/** Slot length of a match: from its number of games, knockout scoring included (D61). */
const minutesFor = (m: MatchRow, t: Pick<TournamentRow, 'matchMinutes' | 'singleGameMinutes'>) =>
  slotMinutes(
    rulesForMatch(m.draw.event, { ...m.draw, round: m.round, bracket: m.bracket }).bestOf,
    t,
  );

/**
 * Court times whose match is gone (a draw was made again or removed: the link is set to null,
 * the time stays). They mean nothing, but they block the court, so planning and moving a match
 * would hit the "court taken" rule on a time nobody sees (D118).
 */
async function clearOrphanSlots(tx: Tx, tournamentId: string) {
  await tx.courtSlot.deleteMany({ where: { tournamentId, matchId: null } });
}

const proposeSchema = z.object({ mode: z.enum(['all', 'remaining']).default('all') });

/**
 * Proposes the schedule. "all" re-plans every match that hasn't started; "remaining" keeps the
 * current slots and only plans matches without one (e.g. a knockout made after the groups).
 */
export async function proposeTournamentSchedule(
  actor: Actor,
  tournamentId: string,
  input: unknown,
  meta: RequestMeta,
) {
  await assertCan(actor, tournamentId, 'draws');
  const { mode } = parseInput(proposeSchema, input ?? {});
  const t = await loadTournament(tournamentId);
  const courts = await ensureCourts(prisma, t);
  const matches = await tournamentMatches(tournamentId);
  if (matches.length === 0) throw new AppError('noPublishedDraws');
  const allMatches = await prisma.match.findMany({
    where: { draw: { event: { tournamentId } } },
    select: { id: true, nextMatchId: true, loserNextMatchId: true },
  });
  const feeders = feedersOf(allMatches);
  const order = playOrder(courtPlanOf(t));
  // Byes and walkovers never get a court: treat matches without a slot need as already done.
  const scheduledIds = new Set(matches.map((m) => m.id));
  const keep = (m: MatchRow) => m.slot && (m.status !== 'SCHEDULED' || mode === 'remaining');
  const fixed: FixedSlot[] = matches.filter(keep).map((m) => ({
    matchId: m.id,
    court: m.slot!.court.id,
    start: m.slot!.startsAt,
    end: m.slot!.endsAt,
    players: [...sidePlayers(m.entryA), ...sidePlayers(m.entryB)],
    phase: phaseOf(m.draw),
  }));
  // Finished matches without a court (e.g. a walkover) count as done for their followers.
  const doneWithoutSlot = matches.filter(
    (m) => !m.slot && m.status !== 'SCHEDULED' && m.status !== 'CALLED',
  );
  const plan = matches
    .filter((m) => !keep(m) && !doneWithoutSlot.includes(m))
    .map((m): ScheduleMatch => ({
      id: m.id,
      eventOrder: m.draw.event.sortOrder,
      bracket: m.bracket as 'W' | 'L' | 'F',
      round: m.round,
      number: m.matchNumber,
      players: [...sidePlayers(m.entryA), ...sidePlayers(m.entryB)],
      // Feeders that are byes (no court) are already decided.
      feeders: (feeders.get(m.id) ?? []).filter(
        (f) => scheduledIds.has(f) && !doneWithoutSlot.some((d) => d.id === f),
      ),
      restMinutes: restFor(m, t.restMinutes),
      minutes: minutesFor(m, t),
      phase: phaseOf(m.draw),
      date: order.dateOf(m.draw.event.id),
    }));
  // Never plan in the past: today starts at the next 5-minute mark (tests plan fixed days).
  const floor = process.env.NODE_ENV === 'test' ? 0 : Math.ceil(Date.now() / 300_000) * 300_000;
  const days = scheduleDays(t, courts)
    .map((d) => ({ ...d, start: new Date(Math.max(d.start.getTime(), floor)) }))
    .filter(
      (d) =>
        d.end.getTime() - d.start.getTime() >=
        Math.min(t.matchMinutes, t.singleGameMinutes) * 60_000,
    );
  const result = proposeSchedule({
    matches: plan,
    courts: courts.map((c) => c.id),
    days,
    fixed,
    leaguesFirst: order.leaguesFirst,
  });
  // Where these matches were before, to tell players what's new or moved (D85).
  const before = new Map(
    (
      await prisma.courtSlot.findMany({
        where: { tournamentId, matchId: { in: plan.map((p) => p.id) } },
        select: { matchId: true, courtId: true, startsAt: true },
      })
    ).map((x) => [x.matchId!, x]),
  );
  await prisma.$transaction(
    async (tx) => {
      await clearOrphanSlots(tx, tournamentId);
      await tx.courtSlot.deleteMany({
        where: { tournamentId, matchId: { in: plan.map((p) => p.id) } },
      });
      await tx.courtSlot.createMany({
        data: result.slots.map((s) => ({
          tournamentId,
          courtId: s.court,
          matchId: s.matchId,
          startsAt: s.start,
          endsAt: s.end,
          isPublished: !!t.schedulePublishedAt,
        })),
      });
      await writeAudit(tx, {
        actorId: actor.userId,
        action: 'schedule.propose',
        entityType: 'Tournament',
        entityId: tournamentId,
        after: { mode, scheduled: result.slots.length, unscheduled: result.unscheduled.length },
        meta,
      });
    },
    { timeout: 60_000 },
  );
  // Planned after publishing: the players of new or moved matches get an update.
  if (t.schedulePublishedAt) {
    const marks = new Map<string, 'new' | 'changed'>();
    for (const slot of result.slots) {
      const old = before.get(slot.matchId);
      if (!old) marks.set(slot.matchId, 'new');
      else if (old.courtId !== slot.court || old.startsAt.getTime() !== slot.start.getTime())
        marks.set(slot.matchId, 'changed');
    }
    await notifySchedule(tournamentId, { changed: true, key: `plan:${Date.now()}`, marks });
  }
  return { scheduled: result.slots.length, unscheduled: result.unscheduled.length };
}

const moveSchema = z.object({
  courtId: z.string().uuid(),
  /** "2027-03-13T10:30", Dutch time. */
  startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'invalid'),
});

async function matchTournament(matchId: string) {
  const m = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      status: true,
      draw: { select: { event: { select: { tournamentId: true } } } },
    },
  });
  if (!m) throw new AppError('notFound');
  return { ...m, tournamentId: m.draw.event.tournamentId };
}

/**
 * The desk's "On court": like moveMatch, but the court as it is now wins over the plan (see
 * fitSlot). Does nothing when the match already has this court and time.
 */
export async function placeMatch(actor: Actor, matchId: string, input: unknown, meta: RequestMeta) {
  const { courtId, startsAt } = parseInput(moveSchema, input);
  const slot = await prisma.courtSlot.findUnique({
    where: { matchId },
    select: { courtId: true, startsAt: true },
  });
  const start = amsterdamLocalToUtc(startsAt);
  if (slot && start && slot.courtId === courtId && slot.startsAt.getTime() === start.getTime()) {
    const m = await matchTournament(matchId);
    await assertCan(actor, m.tournamentId, 'draws');
    return;
  }
  await moveMatch(actor, matchId, input, meta, { fit: true });
}

/**
 * Makes room for a match that goes on court now. Refused only while another match is on that
 * court. A planned time that has already begun there (late, or finished early) is cut off at
 * `start`; the new time ends where the next planned one begins.
 */
async function fitSlot(tx: Tx, matchId: string, courtId: string, start: Date, end: Date) {
  const others = await tx.courtSlot.findMany({
    where: {
      courtId,
      matchId: { not: matchId },
      startsAt: { lt: end },
      endsAt: { gt: start },
    },
    orderBy: { startsAt: 'asc' },
    select: { id: true, startsAt: true, match: { select: { status: true } } },
  });
  if (others.some((o) => o.match?.status === 'IN_PROGRESS' || o.match?.status === 'CALLED'))
    throw new AppError('courtInUse');
  for (const o of others.filter((o) => o.startsAt < start))
    await tx.courtSlot.update({ where: { id: o.id }, data: { endsAt: start } });
  return others.find((o) => o.startsAt > start)?.startsAt ?? end;
}

/** Puts a match on a court at a time (by hand). Refused when the court is taken then. */
export async function moveMatch(
  actor: Actor,
  matchId: string,
  input: unknown,
  meta: RequestMeta,
  { fit = false } = {},
) {
  const m = await matchTournament(matchId);
  await assertCan(actor, m.tournamentId, 'draws');
  const { courtId, startsAt } = parseInput(moveSchema, input);
  const t = await loadTournament(m.tournamentId);
  const courts = await ensureCourts(prisma, t);
  if (!courts.some((c) => c.id === courtId))
    throw new AppError('validation', { fields: { courtId: 'invalid' } });
  const start = amsterdamLocalToUtc(startsAt);
  if (!start) throw new AppError('validation', { fields: { startsAt: 'invalid' } });
  const row = await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: matchSelect });
  const end = new Date(start.getTime() + minutesFor(row, t) * 60_000);
  try {
    await prisma.$transaction(async (tx) => {
      await clearOrphanSlots(tx, t.id);
      const endsAt = fit ? await fitSlot(tx, matchId, courtId, start, end) : end;
      // Update in place, so a moved match counts as "changed" rather than "new".
      await tx.courtSlot.upsert({
        where: { matchId },
        update: { courtId, startsAt: start, endsAt },
        create: {
          tournamentId: t.id,
          courtId,
          matchId,
          startsAt: start,
          endsAt,
          isPublished: !!t.schedulePublishedAt,
        },
      });
      await writeAudit(tx, {
        actorId: actor.userId,
        action: 'schedule.move',
        entityType: 'Match',
        entityId: matchId,
        after: { courtId, startsAt: start.toISOString() },
        meta,
      });
    });
  } catch (error) {
    if (String(error).includes('court_slot_no_overlap')) throw new AppError('courtTaken');
    throw error;
  }
  await notifySchedule(m.tournamentId, {
    changed: true,
    key: `move:${matchId}:${start.toISOString()}`,
    marks: new Map([[matchId, 'changed']]),
  });
}

/** Exchanges the court and time of two matches. */
export async function swapMatches(actor: Actor, input: unknown, meta: RequestMeta) {
  const { a, b } = parseInput(z.object({ a: z.string().uuid(), b: z.string().uuid() }), input);
  const [ma, mb] = await Promise.all([matchTournament(a), matchTournament(b)]);
  if (ma.tournamentId !== mb.tournamentId)
    throw new AppError('validation', { fields: { b: 'invalid' } });
  await assertCan(actor, ma.tournamentId, 'draws');
  const slots = await prisma.courtSlot.findMany({ where: { matchId: { in: [a, b] } } });
  const sa = slots.find((s) => s.matchId === a);
  const sb = slots.find((s) => s.matchId === b);
  if (!sa || !sb) throw new AppError('notScheduled');
  const t = await loadTournament(ma.tournamentId);
  try {
    await prisma.$transaction(async (tx) => {
      // The slots stay where they are; the matches change places (matchId is unique, hence
      // the three steps).
      await tx.courtSlot.update({ where: { id: sa.id }, data: { matchId: null } });
      await tx.courtSlot.update({ where: { id: sb.id }, data: { matchId: a } });
      await tx.courtSlot.update({ where: { id: sa.id }, data: { matchId: b } });
      // Each match keeps its own length (a one-game match is shorter) from the slot's start.
      for (const [slot, matchId] of [
        [sa, b],
        [sb, a],
      ] as const) {
        const row = await tx.match.findUniqueOrThrow({
          where: { id: matchId },
          select: matchSelect,
        });
        await tx.courtSlot.update({
          where: { id: slot.id },
          data: { endsAt: new Date(slot.startsAt.getTime() + minutesFor(row, t) * 60_000) },
        });
      }
      await writeAudit(tx, {
        actorId: actor.userId,
        action: 'schedule.swap',
        entityType: 'Match',
        entityId: a,
        after: { with: b },
        meta,
      });
    });
  } catch (error) {
    if (String(error).includes('court_slot_no_overlap')) throw new AppError('courtTaken');
    throw error;
  }
  await notifySchedule(ma.tournamentId, {
    changed: true,
    key: `swap:${a}:${b}:${Date.now()}`,
    marks: new Map([
      [a, 'changed'],
      [b, 'changed'],
    ]),
  });
}

export async function unscheduleMatch(actor: Actor, matchId: string, meta: RequestMeta) {
  const m = await matchTournament(matchId);
  await assertCan(actor, m.tournamentId, 'draws');
  if (m.status !== 'SCHEDULED') throw new AppError('drawStarted');
  await prisma.$transaction(async (tx) => {
    await tx.courtSlot.deleteMany({ where: { matchId } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'schedule.remove',
      entityType: 'Match',
      entityId: matchId,
      meta,
    });
  });
}

export async function publishSchedule(
  actor: Actor,
  tournamentId: string,
  publish: boolean,
  meta: RequestMeta,
) {
  await assertCan(actor, tournamentId, 'draws');
  await prisma.$transaction(async (tx) => {
    await tx.courtSlot.updateMany({ where: { tournamentId }, data: { isPublished: publish } });
    // Stamped after the slots, so only later changes count as "changed".
    await tx.tournament.update({
      where: { id: tournamentId },
      data: { schedulePublishedAt: publish ? new Date() : null },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: publish ? 'schedule.publish' : 'schedule.unpublish',
      entityType: 'Tournament',
      entityId: tournamentId,
      meta,
    });
  });
  if (publish) {
    const t = await prisma.tournament.findUniqueOrThrow({
      where: { id: tournamentId },
      select: { schedulePublishedAt: true },
    });
    await notifySchedule(tournamentId, {
      changed: false,
      key: `publish:${t.schedulePublishedAt!.toISOString()}`,
    });
  }
}

/**
 * Emails players their matches (D62, D85): everyone when the schedule is published, or, after
 * that, only the players of the matches in `marks` (moved, swapped, or planned later), with
 * those matches marked as new or changed. Each email lists all of the player's planned
 * matches per day, both sides in full, with the first match, the venue and when to report.
 */
async function notifySchedule(
  tournamentId: string,
  opts: { changed: boolean; key: string; marks?: Map<string, 'new' | 'changed'> },
) {
  const t = await prisma.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: {
      id: true,
      name: true,
      slug: true,
      schedulePublishedAt: true,
      venue: { select: { name: true, street: true, houseNumber: true, city: true } },
    },
  });
  if (!t.schedulePublishedAt) return;
  if (opts.marks && opts.marks.size === 0) return;
  const [matches, nums] = await Promise.all([
    tournamentMatches(tournamentId),
    numbering(tournamentId),
  ]);
  const slotted = matches
    .filter((m) => m.slot)
    .sort(
      (p, q) =>
        p.slot!.startsAt.getTime() - q.slot!.startsAt.getTime() ||
        p.slot!.court.number - q.slot!.court.number,
    );
  // Player → their account (players without an account get no email).
  const accountOf = new Map<string, { userId: string; firstName: string }>();
  for (const m of slotted) {
    for (const e of [m.entryA, m.entryB]) {
      for (const p of e?.registration?.participants ?? []) {
        if (p.player.userId)
          accountOf.set(p.player.id, { userId: p.player.userId, firstName: p.player.firstName });
      }
    }
  }
  const marks = opts.marks;
  const targets = new Set(
    (marks ? slotted.filter((m) => marks.has(m.id)) : slotted).flatMap((m) => [
      ...sidePlayers(m.entryA),
      ...sidePlayers(m.entryB),
    ]),
  );
  const venue = t.venue
    ? `${t.venue.name}, ${t.venue.street} ${t.venue.houseNumber}, ${t.venue.city}`
    : null;

  const plan = (playerId: string, locale: 'nl' | 'en') => {
    const court = (c: { number: number; name: string | null }) =>
      c.name ?? messages[locale].Email.scheduleCourt.replace('{number}', String(c.number));
    const dayLabel = (d: Date) => {
      const text = formatDate(d, locale);
      return text.charAt(0).toUpperCase() + text.slice(1);
    };
    const mine = slotted.filter(
      (m) => sidePlayers(m.entryA).includes(playerId) || sidePlayers(m.entryB).includes(playerId),
    );
    const days: ScheduleDay[] = [];
    for (const m of mine) {
      const i = toItem(m, locale, null, nums);
      const onA = sidePlayers(m.entryA).includes(playerId);
      const label = dayLabel(m.slot!.startsAt);
      let day = days.at(-1);
      if (day?.label !== label) days.push((day = { label, matches: [] }));
      day.matches.push({
        time: formatTime(m.slot!.startsAt, locale),
        court: court(m.slot!.court),
        event: i.event,
        round: i.round,
        number: i.number,
        mine: (onA ? i.a : i.b) ?? '—',
        other: (onA ? i.b : i.a) ?? '—',
        ...(marks?.has(m.id) ? { mark: marks.get(m.id) } : {}),
      });
    }
    const firstMatch = mine[0];
    return {
      days,
      count: mine.length,
      first: firstMatch
        ? {
            when: `${dayLabel(firstMatch.slot!.startsAt)} · ${formatTime(firstMatch.slot!.startsAt, locale)}`,
            court: court(firstMatch.slot!.court),
          }
        : null,
      // Report to the desk half an hour before the first match.
      checkInBy: firstMatch
        ? formatTime(new Date(firstMatch.slot!.startsAt.getTime() - 30 * 60_000), locale)
        : null,
    };
  };
  const logo = await emailLogo(t.id, t.name);
  await enqueueEmails(
    [...targets]
      .filter((playerId) => accountOf.has(playerId))
      .map((playerId) => {
        const account = accountOf.get(playerId)!;
        return {
          userId: account.userId,
          type: 'MATCH_SCHEDULED' as const,
          dedupeKey: `SCHEDULE:${t.id}:${account.userId}:${opts.key}`,
          linkPath: `/tournaments/${t.slug}/schedule`,
          template: (locale: 'nl' | 'en') => ({
            kind: 'schedule' as const,
            logo,
            name: account.firstName,
            tournament: t.name,
            changed: opts.changed,
            ...plan(playerId, locale),
            venue,
            url: appUrl(locale, '/account?tab=schedule'),
            scheduleUrl: appUrl(locale, `/tournaments/${t.slug}/schedule`),
            pdfUrl: siteUrl(`/api/v1/tournaments/${t.slug}/schedule.pdf?lang=${locale}`),
          }),
        };
      }),
  );
  void notifySchedulePushed(
    [...targets]
      .map((playerId) => accountOf.get(playerId)?.userId)
      .filter((id): id is string => !!id),
    { name: t.name, slug: t.slug },
    opts.changed,
  );
}

/** Round name for lists: "Finale", "Halve finale", "Poule A · ronde 2", "Herkansing ronde 3". */
/**
 * Where a match sits, for the schedule and the desk: the knockout round by name (final,
 * semi-final, quarter-final, last 16/32…), or the stage and round before it (group, round
 * robin, preliminary rounds).
 */
export function roundLabel(m: MatchRow, locale: 'nl' | 'en') {
  const d = messages[locale].Draws as Record<string, string>;
  const fill = (key: string, params: Record<string, string | number> = {}) =>
    Object.entries(params).reduce((text, [k, v]) => text.replace(`{${k}}`, String(v)), d[key]!);
  if (m.bracket === 'F') return d.final!;
  if (m.bracket === 'L') return fill('losersRound', { round: m.round });
  if (
    m.draw.type === 'KNOCKOUT' ||
    m.draw.type === 'DOUBLE_KNOCKOUT' ||
    m.draw.stage === 'KNOCKOUT'
  ) {
    return knockoutRoundName(Math.log2(m.draw.size) - m.round, m.round, fill);
  }
  const round = fill('round', { round: m.round }).toLowerCase();
  if (m.draw.name) return `${fill('group', { name: m.draw.name })} · ${round}`;
  const stage =
    m.draw.type === 'HYBRID_ROUND_ROBIN_KNOCKOUT' ? fill('hybrid') : fill('roundRobinShort');
  return `${stage} · ${round}`;
}

/** Knockout round names by rounds left before the final (0 = final). */
export function knockoutRoundName(
  left: number,
  round: number,
  fill: (key: string, params?: Record<string, string | number>) => string,
) {
  if (left <= 0) return fill('final');
  if (left === 1) return fill('semiFinal');
  if (left === 2) return fill('quarterFinal');
  if (left === 3) return fill('eighthFinal');
  if (left <= 6) return fill('roundOf', { count: 2 ** (left + 1) });
  return fill('knockoutRound', { round });
}

export type ScheduleItem = ReturnType<typeof toItem>;

/** Null when the match has no stored start server: the replay can't be trusted then. */
type LiveScore = { games: Game[] | null; serving: 'A' | 'B' | null };

/**
 * Current score and server of the matches umpires are scoring (in progress, or sent to the
 * desk but not confirmed yet): the full stored log replayed from [] with the chosen first server.
 * Only games and serving leave this function; the rows carry no umpire or event id.
 */
async function liveScores(matches: MatchRow[]): Promise<Map<string, LiveScore>> {
  const scoring = matches.filter((m) => m.status === 'IN_PROGRESS' || m.status === 'AWAITING_DESK');
  const out = new Map<string, LiveScore>();
  if (scoring.length === 0) return out;
  const rows = await prisma.umpireEvent.findMany({
    where: { matchId: { in: scoring.map((m) => m.id) } },
    orderBy: [{ matchId: 'asc' }, { seq: 'asc' }],
    select: { id: true, matchId: true, kind: true, side: true },
  });
  const byMatch = new Map<string, ScoreEvent[]>();
  for (const r of rows) {
    const log = byMatch.get(r.matchId) ?? [];
    log.push({ id: r.id, kind: r.kind, ...(r.side ? { side: r.side } : {}) });
    byMatch.set(r.matchId, log);
  }
  for (const m of scoring) {
    // No start server stored: showing a guessed server and a score built on it would mislead.
    if (!m.umpireStartServer) {
      out.set(m.id, { games: null, serving: null });
      continue;
    }
    const rules = rulesForMatch(m.draw.event, { ...m.draw, round: m.round, bracket: m.bracket });
    const { games, serving, rejected } = applyEvents(
      [],
      byMatch.get(m.id) ?? [],
      rules,
      m.umpireStartServer,
    );
    // A stored log the rules refuse is corrupt: say so (match id and reason only), keep the score.
    if (rejected) console.warn('[live] umpire log rejected', { matchId: m.id, reason: rejected });
    out.set(m.id, { games, serving });
  }
  return out;
}

function toItem(
  m: MatchRow,
  locale: 'nl' | 'en',
  publishedAt: Date | null,
  nums: Numbering,
  /** The tournament's first day (YYYY-MM-DD): check-ins count per day from there (D74). */
  firstDay?: string,
  /** For public pages and dashboards: under-16s by first name and initial (D83). */
  publicView = false,
  /** Replayed umpire scores by match id, for matches still being scored. */
  live?: Map<string, LiveScore>,
) {
  const liveScore = live?.get(m.id);
  const placeholder = (slot: 'A' | 'B') => {
    const feeder = nums.feeders.get(`${m.id}${slot}`);
    const n = feeder ? nums.numberOf.get(feeder.matchId) : undefined;
    if (!n) return null;
    if (feeder!.loser) return locale === 'nl' ? `Verliezer #${n}` : `Loser #${n}`;
    return locale === 'nl' ? `Winnaar #${n}` : `Winner #${n}`;
  };
  return {
    id: m.id,
    number: nums.numberOf.get(m.id) ?? m.matchNumber,
    status: m.status,
    event: eventText(m.draw.event, locale),
    eventId: m.draw.event.id,
    round: roundLabel(m, locale),
    a: sideName(m.entryA, publicView) ?? placeholder('A'),
    b: sideName(m.entryB, publicView) ?? placeholder('B'),
    aClub: sideClub(m.entryA),
    bClub: sideClub(m.entryB),
    aEntryId: m.entryA?.id ?? null,
    bEntryId: m.entryB?.id ?? null,
    winnerEntryId: m.winnerEntryId,
    sets: m.sets,
    // Live fields: a confirmed match shows only the desk's MatchSet, never the umpire log.
    games:
      m.status === 'COMPLETED'
        ? m.sets.map((x): Game => [x.scoreA, x.scoreB])
        : liveScore
          ? liveScore.games
          : [],
    serving: m.status === 'COMPLETED' ? null : (liveScore?.serving ?? null),
    players: [...sidePlayers(m.entryA), ...sidePlayers(m.entryB)],
    court: m.slot?.court ?? null,
    startsAt: m.slot?.startsAt ?? null,
    endsAt: m.slot?.endsAt ?? null,
    // After publishing: a slot added later is "new", a moved one "changed".
    changed:
      publishedAt && m.slot
        ? m.slot.createdAt > publishedAt
          ? ('new' as const)
          : m.slot.updatedAt > publishedAt
            ? ('changed' as const)
            : null
        : null,
    checkIn: [m.entryA, m.entryB].map(
      (e) =>
        e?.registration?.participants.map((p) => ({
          id: p.id,
          playerId: p.player.id,
          name: fullName(p.player),
          // Checked in for this match's day (D74): later tournament days start fresh.
          checkedIn: firstDay
            ? checkedInFor(
                p.checkedInAt,
                utcToAmsterdamLocal(m.slot?.startsAt ?? new Date()).slice(0, 10),
                firstDay,
              )
            : !!p.checkedInAt,
        })) ?? [],
    ),
  };
}

type Numbering = {
  numberOf: Map<string, number>;
  feeders: Map<string, { matchId: string; loser: boolean }>;
};

const STAGE_ORDER: Record<string, number> = { GROUP: 0, MAIN: 1, KNOCKOUT: 2 };

/**
 * Match numbers unique within the tournament (per category, stage, round and group), so the
 * desk never sees two "#1"s; plus which match feeds which slot.
 */
export async function numbering(tournamentId: string): Promise<Numbering> {
  const rows = await prisma.match.findMany({
    where: { draw: { status: { not: 'DRAFT' }, event: { tournamentId, deletedAt: null } } },
    select: {
      id: true,
      status: true,
      round: true,
      bracket: true,
      matchNumber: true,
      nextMatchId: true,
      nextMatchSlot: true,
      loserNextMatchId: true,
      loserNextMatchSlot: true,
      draw: {
        select: {
          stage: true,
          groupNumber: true,
          event: { select: { id: true, sortOrder: true, createdAt: true } },
        },
      },
    },
  });
  const bracketOrder = (b: string) => (b === 'W' ? 0 : b === 'L' ? 1 : 2);
  const sorted = rows
    .filter((r) => r.status !== 'BYE' && r.status !== 'CANCELLED')
    .sort(
      (a, b) =>
        a.draw.event.sortOrder - b.draw.event.sortOrder ||
        a.draw.event.createdAt.getTime() - b.draw.event.createdAt.getTime() ||
        a.draw.event.id.localeCompare(b.draw.event.id) ||
        (STAGE_ORDER[a.draw.stage] ?? 1) - (STAGE_ORDER[b.draw.stage] ?? 1) ||
        // Groups: round by round across the groups, as they are played.
        (a.draw.stage === 'GROUP' ? a.round - b.round : 0) ||
        (a.draw.groupNumber ?? 0) - (b.draw.groupNumber ?? 0) ||
        bracketOrder(a.bracket) - bracketOrder(b.bracket) ||
        a.matchNumber - b.matchNumber,
    );
  const numberOf = new Map(sorted.map((r, i) => [r.id, i + 1]));
  const feeders = new Map<string, { matchId: string; loser: boolean }>();
  for (const r of rows) {
    if (r.nextMatchId)
      feeders.set(`${r.nextMatchId}${r.nextMatchSlot}`, { matchId: r.id, loser: false });
    if (r.loserNextMatchId)
      feeders.set(`${r.loserNextMatchId}${r.loserNextMatchSlot}`, { matchId: r.id, loser: true });
  }
  return { numberOf, feeders };
}

/** Organiser view: days with courts and matches, unscheduled matches and rest warnings. */
export async function getSchedule(actor: Actor, tournamentId: string, locale = actor.locale) {
  await assertCanManageTournament(actor, tournamentId);
  const t = await loadTournament(tournamentId);
  // Independent reads, together: the wait is the slowest one, not the sum (D124).
  const [courts, matches, feeders] = await Promise.all([
    t.venue ? ensureCourts(prisma, t) : Promise.resolve([]),
    tournamentMatches(tournamentId),
    numbering(tournamentId),
  ]);
  const items = matches.map((m) => toItem(m, locale, t.schedulePublishedAt, feeders));
  const restOf = new Map(matches.map((m) => [m.id, restFor(m, t.restMinutes)]));
  const conflicts = restConflicts(
    items
      .filter((i) => i.startsAt)
      .map((i) => ({
        matchId: i.id,
        start: i.startsAt!,
        end: i.endsAt!,
        players: i.players,
        restMinutes: restOf.get(i.id)!,
      })),
  );
  const days = scheduleDays(t, courts);
  // Still to play, but outside the booked courts and times (or in a break): a warning only,
  // because at the desk a late match has to go somewhere.
  const outside = outsideBooking(
    matches
      .filter((m) => m.slot && (m.status === 'SCHEDULED' || m.status === 'CALLED'))
      .map((m) => ({
        matchId: m.id,
        court: m.slot!.court.id,
        start: m.slot!.startsAt,
        end: m.slot!.endsAt,
      })),
    days,
  );
  return {
    tournament: t,
    courts,
    days,
    plan: courtPlanOf(t),
    outsideIds: new Set(outside),
    orderProblems: orderProblems(matches, courtPlanOf(t), days),
    scheduled: items.filter((i) => i.startsAt),
    unscheduled: items.filter(
      (i) => !i.startsAt && (i.status === 'SCHEDULED' || i.status === 'CALLED'),
    ),
    /** Played (or being played) without a time and court: shown, nothing left to plan. */
    playedUnplanned: items.filter(
      (i) => !i.startsAt && i.status !== 'SCHEDULED' && i.status !== 'CALLED',
    ),
    conflictIds: new Set(conflicts.map((c) => c.matchId)),
  };
}

/** Public: the published schedule of a tournament. */
export async function publicSchedule(slug: string, locale: 'nl' | 'en') {
  const t = await prisma.tournament.findFirst({
    where: { slug, isPublished: true, deletedAt: null },
    select: { id: true, schedulePublishedAt: true },
  });
  if (!t) throw new AppError('notFound');
  if (!t.schedulePublishedAt) return { published: false as const, items: [], unplanned: [] };
  const [matches, feeders] = await Promise.all([tournamentMatches(t.id), numbering(t.id)]);
  const live = await liveScores(matches);
  const item = (m: MatchRow) =>
    toItem(m, locale, t.schedulePublishedAt, feeders, undefined, true, live);
  return {
    published: true as const,
    items: matches.filter((m) => m.slot).map(item),
    /** Without a time and court yet (or played without one), by match number. */
    unplanned: matches
      .filter((m) => !m.slot)
      .map(item)
      .sort((a, b) => a.number - b.number),
  };
}

/**
 * Every match of the tournament for the exports (D79), with or without a time and court: a
 * match can be played and scored without being in the planning (a knockout final, say).
 * Access is checked by the caller.
 */
export async function scheduleExportItems(
  tournamentId: string,
  locale: 'nl' | 'en',
  publishedAt: Date | null,
  /** Downloaded by someone who doesn't manage the tournament: public names (D83). */
  publicView = false,
) {
  const [matches, feeders] = await Promise.all([
    tournamentMatches(tournamentId),
    numbering(tournamentId),
  ]);
  return matches.map((m) => toItem(m, locale, publishedAt, feeders, undefined, publicView));
}

const PLAYED = ['COMPLETED', 'WALKOVER', 'RETIRED', 'DISQUALIFIED'];

/**
 * Matches of these players in published schedules of published tournaments: planned ones by
 * time, then those without a time and court. `upcoming` leaves out played matches.
 */
export async function matchesOfPlayers(
  playerIds: string[],
  locale: 'nl' | 'en',
  options: { upcoming?: boolean } = {},
) {
  if (playerIds.length === 0) return [];
  const theirs = {
    registration: { participants: { some: { playerId: { in: playerIds }, active: true } } },
  };
  const matches = await prisma.match.findMany({
    where: {
      draw: {
        status: { not: 'DRAFT' },
        event: {
          deletedAt: null,
          tournament: { isPublished: true, deletedAt: null, schedulePublishedAt: { not: null } },
        },
      },
      status: { notIn: ['BYE', 'CANCELLED', ...(options.upcoming ? PLAYED : [])] as never },
      OR: [{ entryA: theirs }, { entryB: theirs }],
    },
    orderBy: [{ slot: { startsAt: 'asc' } }],
    select: {
      ...matchSelect,
      draw: {
        select: {
          ...matchSelect.draw.select,
          event: {
            select: {
              ...matchSelect.draw.select.event.select,
              tournament: { select: { name: true, slug: true, schedulePublishedAt: true } },
            },
          },
        },
      },
    },
  });
  const items = matches.map((m) => ({
    ...toItem(
      m as unknown as MatchRow,
      locale,
      m.draw.event.tournament.schedulePublishedAt,
      { numberOf: new Map(), feeders: new Map() },
      undefined,
      true,
    ),
    tournament: m.draw.event.tournament,
  }));
  // Postgres puts matches without a slot first in ascending order; they belong last.
  return [...items.filter((i) => i.startsAt), ...items.filter((i) => !i.startsAt)];
}

/** My matches (published schedules only), upcoming first, then played ones. */
export async function myMatches(actor: Actor, locale: 'nl' | 'en' = actor.locale) {
  const player = await prisma.playerProfile.findFirst({
    where: { userId: actor.userId, deletedAt: null },
    select: { id: true },
  });
  return player ? matchesOfPlayers([player.id], locale) : [];
}

/** Desk view: every match of the published draws with what the desk needs, per filter. */
export async function deskMatches(
  actor: Actor,
  tournamentId: string,
  view: 'now' | 'next' | 'done',
  locale = actor.locale,
) {
  await assertCanManageTournament(actor, tournamentId);
  const t = await loadTournament(tournamentId);
  const [matches, feeders] = await Promise.all([
    tournamentMatches(tournamentId),
    numbering(tournamentId),
  ]);
  const items = matches.map((m) => ({
    ...toItem(m, locale, t.schedulePublishedAt, feeders, t.startsOn.toISOString().slice(0, 10)),
    version: m.version,
    locked: isScoreLocked(m),
    checkInClosed: isCheckInClosed(m),
    // Score boxes per match: the knockout scoring where it applies (D61).
    bestOf: rulesForMatch(m.draw.event, { ...m.draw, round: m.round, bracket: m.bracket }).bestOf,
    ready: !!m.entryA?.registration && !!m.entryB?.registration,
  }));
  // Who and which courts are on court now (D116): waiting matches show it per player and
  // can't go on court until that match's result is in.
  const playing = items.filter((i) => i.status === 'IN_PROGRESS' || i.status === 'CALLED');
  const playerCourt = new Map<string, number | null>();
  for (const i of playing)
    for (const p of i.checkIn.flat()) playerCourt.set(p.playerId, i.court?.number ?? null);
  const courtMatch = new Map(
    playing.filter((i) => i.court).map((i) => [i.court!.id, i.number] as const),
  );
  const withBusy = items.map((i) => {
    if (i.status !== 'SCHEDULED' && i.status !== 'CALLED') return { ...i, busy: null };
    const players = i.checkIn
      .flat()
      .filter((p) => playerCourt.has(p.playerId))
      .map((p) => ({ id: p.id, name: p.name, court: playerCourt.get(p.playerId) ?? null }));
    const courtBusy = i.court ? (courtMatch.get(i.court.id) ?? null) : null;
    return { ...i, busy: players.length || courtBusy ? { players, courtMatch: courtBusy } : null };
  });
  // Semi-finals that can swap a team with the other semi-final (D130).
  const semiOf = new Map<string, typeof withBusy>();
  const roundsOf = new Map<string, number>();
  for (const m of matches)
    if (m.bracket === 'W' && m.draw.type !== 'DOUBLE_KNOCKOUT')
      roundsOf.set(m.draw.id, Math.max(roundsOf.get(m.draw.id) ?? 0, m.round));
  const drawOfMatch = new Map(matches.map((m) => [m.id, m] as const));
  for (const i of withBusy) {
    const m = drawOfMatch.get(i.id)!;
    if (m.bracket !== 'W' || m.round !== (roundsOf.get(m.draw.id) ?? 0) - 1) continue;
    semiOf.set(m.draw.id, [...(semiOf.get(m.draw.id) ?? []), i]);
  }
  const withSwap = withBusy.map((i) => {
    const m = drawOfMatch.get(i.id)!;
    const pair = semiOf.get(m.draw.id);
    const other = pair?.length === 2 ? pair.find((p) => p.id !== i.id) : undefined;
    const open = (s: string) => s === 'SCHEDULED' || s === 'CALLED';
    if (
      !actor.roles.includes('OWNER') ||
      !other ||
      !open(i.status) ||
      !open(other.status) ||
      !i.aEntryId ||
      !i.bEntryId
    )
      return { ...i, swap: null };
    if (!other.aEntryId || !other.bEntryId) return { ...i, swap: null };
    return {
      ...i,
      swap: {
        otherId: other.id,
        otherNumber: other.number,
        mine: [
          { side: 'A' as const, name: i.a ?? '' },
          { side: 'B' as const, name: i.b ?? '' },
        ],
        theirs: [
          { side: 'A' as const, name: other.a ?? '' },
          { side: 'B' as const, name: other.b ?? '' },
        ],
      },
    };
  });
  const done = (s: string) =>
    s === 'COMPLETED' || s === 'WALKOVER' || s === 'RETIRED' || s === 'DISQUALIFIED';
  const filtered =
    view === 'now'
      ? // On court: by court number, then by time, so the courts always read in the same order.
        withSwap
          .filter(
            (i) =>
              i.status === 'IN_PROGRESS' || i.status === 'CALLED' || i.status === 'AWAITING_DESK',
          )
          .sort(
            (a, b) =>
              (a.court?.number ?? Number.MAX_SAFE_INTEGER) -
                (b.court?.number ?? Number.MAX_SAFE_INTEGER) ||
              (a.startsAt?.getTime() ?? 0) - (b.startsAt?.getTime() ?? 0),
          )
      : view === 'next'
        ? withSwap.filter((i) => i.status === 'SCHEDULED' && i.ready)
        : withSwap.filter((i) => done(i.status)).reverse();
  // Courts in use at this venue, by number: any tournament's match on court today counts.
  // Matches from earlier days left on court (no result entered) don't block a court.
  const today = amsterdamToday();
  const nextDay = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  const venueBusy = t.venue
    ? await prisma.match.findMany({
        where: {
          status: { in: ['IN_PROGRESS', 'CALLED'] },
          slot: {
            court: { venueId: t.venue.id },
            startsAt: {
              gte: amsterdamLocalToUtc(`${today}T00:00`)!,
              lt: amsterdamLocalToUtc(`${nextDay}T00:00`)!,
            },
          },
        },
        select: { slot: { select: { court: { select: { number: true } } } } },
      })
    : [];
  const busyCourts = [...new Set(venueBusy.map((m) => m.slot?.court.number))]
    .filter((n): n is number => typeof n === 'number')
    .sort((a, b) => a - b);
  // Next also lists the matches still waiting for players, below the ready ones.
  const waiting =
    view === 'next' ? withSwap.filter((i) => i.status === 'SCHEDULED' && !i.ready) : [];
  return { tournament: t, items: filtered, waiting, busyCourts };
}

/**
 * Live block (D57): matches on court now and the next ones, for tournaments with a published
 * schedule that play today (one tournament by slug, or all for the home page).
 */
export async function liveMatches(locale: 'nl' | 'en', slug?: string, now = new Date()) {
  const today = new Date(now.toISOString().slice(0, 10));
  const tournaments = await prisma.tournament.findMany({
    where: {
      isPublished: true,
      deletedAt: null,
      schedulePublishedAt: { not: null },
      startsOn: { lte: today },
      endsOn: { gte: today },
      ...(slug ? { slug } : {}),
    },
    select: { id: true, name: true, slug: true, schedulePublishedAt: true },
    take: 5,
  });
  const out = [];
  for (const t of tournaments) {
    const [matches, feeders] = await Promise.all([tournamentMatches(t.id), numbering(t.id)]);
    const live = await liveScores(matches);
    const items = matches.map((m) =>
      toItem(m, locale, t.schedulePublishedAt, feeders, undefined, true, live),
    );
    const onCourt = items.filter((i) => i.status === 'IN_PROGRESS' || i.status === 'CALLED');
    const next = items
      .filter((i) => i.status === 'SCHEDULED' && i.startsAt && i.endsAt! > now)
      .slice(0, 6);
    if (onCourt.length || next.length) out.push({ tournament: t, onCourt, next });
  }
  return out;
}
