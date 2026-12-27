/**
 * Court bookings of a tournament (blocks per day, breaks, leagues first): saving them, with a
 * check of the planned matches they no longer cover, and the setup the court-hours page loads.
 */
import { Prisma, prisma } from '@tourneasy/db';
import {
  courtPlanProblem,
  courtPlanSchema,
  EMPTY_COURT_PLAN,
  outsideBooking,
  planDays,
  planForDates,
  type OrderProblem,
  amsterdamLocalToUtc,
} from '@tourneasy/shared';
import { z } from 'zod';
import { writeAudit } from '../lib/audit';
import { validationError } from '../lib/errors';
import type { RequestMeta } from '../lib/request-meta';
import { parseInput } from '../lib/validation';
import { assertCanManageTournament } from './permissions';
import { ACTIVE, eventText } from './registration-service';
import {
  courtDefaults,
  courtPlanOf,
  loadTournament,
  numbering,
  orderProblems,
  tournamentDates,
  tournamentMatches,
} from './schedule-service';
import type { Actor } from './session-service';

type Locale = 'nl' | 'en';

/** What the booking form needs: the days, the hall, the categories and what is stored. */
export async function getCourtPlan(actor: Actor, tournamentId: string, locale: Locale) {
  await assertCanManageTournament(actor, tournamentId);
  const [t, events] = await Promise.all([
    loadTournament(tournamentId),
    prisma.tournamentEvent.findMany({
      where: { tournamentId, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: {
        ageCategory: { select: { code: true, name: true } },
        levelClass: { select: { code: true } },
        registrations: {
          where: { status: { in: ACTIVE } },
          orderBy: { createdAt: 'asc' },
          select: { participants: { where: { active: true }, select: { playerId: true } } },
        },
      },
    }),
  ]);
  const defaults = courtDefaults(t);
  // Numbers instead of ids: the page only has to know who is the same player.
  const players = new Map<string, string>();
  const alias = (id: string) => {
    if (!players.has(id)) players.set(id, `p${players.size}`);
    return players.get(id)!;
  };
  return {
    id: t.id,
    name: t.name,
    dates: tournamentDates(t),
    defaults,
    maxCourts: Math.max(t.venue?.numberOfCourts ?? 60, t.courtsAvailable ?? 0),
    plan: courtPlanOf(t),
    matchMinutes: t.matchMinutes,
    singleGameMinutes: t.singleGameMinutes,
    restMinutes: t.restMinutes,
    categories: events.map((e) => ({
      id: e.id,
      discipline: e.discipline,
      name: eventText(e, locale),
      drawType: e.drawType,
      maxEntries: e.maxEntries,
      groupSize: e.groupSize,
      advancePerGroup: e.advancePerGroup,
      matchesPerEntry: e.matchesPerEntry,
      knockoutSize: e.knockoutSize,
      restMinutes: e.restMinutes,
      bestOf: e.bestOf,
      pointsToWin: e.pointsToWin,
      pointsCap: e.pointsCap,
      koScoringFrom: e.koScoringFrom,
      koBestOf: e.koBestOf,
      koPointsToWin: e.koPointsToWin,
      koPointsCap: e.koPointsCap,
      teams: e.registrations.map((r) => r.participants.map((p) => alias(p.playerId))),
    })),
  };
}
export type CourtPlanSetup = Awaited<ReturnType<typeof getCourtPlan>>;

export type OutsideMatch = {
  number: number;
  event: string;
  court: number;
  startsAt: string;
  problem?: OrderProblem;
};

const saveSchema = z.object({ plan: courtPlanSchema, confirm: z.boolean() });

/**
 * Stores the bookings; with `confirm: false` only says which planned matches would fall outside
 * them, and which would no longer follow the order of play or the breaks. Planned matches never move here: that is up to the organiser, on the schedule.
 */
export async function saveCourtPlan(
  actor: Actor,
  tournamentId: string,
  input: unknown,
  meta: RequestMeta,
  locale: Locale = actor.locale,
): Promise<{ saved: boolean; outside: OutsideMatch[]; outOfOrder: OutsideMatch[] }> {
  await assertCanManageTournament(actor, tournamentId);
  const { plan, confirm } = parseInput(saveSchema, input);
  const t = await loadTournament(tournamentId);
  const dates = tournamentDates(t);
  const next = planForDates(plan, dates);
  const defaults = courtDefaults(t);
  const maxCourts = Math.max(t.venue?.numberOfCourts ?? 60, t.courtsAvailable ?? 0);
  const problem = courtPlanProblem(next, dates, defaults, maxCourts);
  if (problem) throw validationError({ plan: problem.error });

  const all = await tournamentMatches(tournamentId);
  const matches = all.filter((m) => m.slot && (m.status === 'SCHEDULED' || m.status === 'CALLED'));
  const days = planDays(
    next,
    dates,
    defaults,
    (date, hhmm) => amsterdamLocalToUtc(`${date}T${hhmm}`)!,
    String,
  );
  const ids = new Set(
    outsideBooking(
      matches.map((m) => ({
        matchId: m.id,
        court: String(m.slot!.court.number),
        start: m.slot!.startsAt,
        end: m.slot!.endsAt,
      })),
      days,
    ),
  );
  const { numberOf } = await numbering(tournamentId);
  const problems = orderProblems(all, next, days);
  const sorted = [...matches].sort(
    (a, b) =>
      a.slot!.startsAt.getTime() - b.slot!.startsAt.getTime() ||
      a.slot!.court.number - b.slot!.court.number,
  );
  const describe = (m: (typeof matches)[number]): OutsideMatch => ({
    number: numberOf.get(m.id)!,
    event: eventText(m.draw.event, locale),
    court: m.slot!.court.number,
    startsAt: m.slot!.startsAt.toISOString(),
  });
  const outside = sorted.filter((m) => ids.has(m.id)).map(describe);
  const outOfOrder = sorted
    .filter((m) => problems.has(m.id))
    .map((m) => ({ ...describe(m), problem: problems.get(m.id)! }));
  if (!confirm) return { saved: false, outside, outOfOrder };

  const before = courtPlanOf(t);
  const empty = JSON.stringify(next) === JSON.stringify(EMPTY_COURT_PLAN);
  await prisma.$transaction(async (tx) => {
    await tx.tournament.update({
      where: { id: tournamentId },
      data: { courtPlan: empty ? Prisma.DbNull : next },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'tournament.courtPlan',
      entityType: 'Tournament',
      entityId: tournamentId,
      before,
      after: next,
      meta,
    });
  });
  return { saved: true, outside, outOfOrder };
}
