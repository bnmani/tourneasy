/** Events of a tournament ("tournament setup"): category, level, fee, capacity, format. */
import { Prisma, prisma, type Discipline, type DrawType } from '@tourneasy/db';
import { eventSchema } from '@tourneasy/shared';
import { writeAudit } from '../lib/audit';
import { AppError, validationError } from '../lib/errors';
import type { RequestMeta } from '../lib/request-meta';
import { localized } from '../lib/slug';
import { parseInput } from '../lib/validation';
import { assertCanManageTournament } from './permissions';
import type { Actor } from './session-service';

function toData(input: ReturnType<typeof eventSchema.parse>) {
  const groups = input.drawType === 'GROUPS_KNOCKOUT';
  const hybrid = input.drawType === 'HYBRID_ROUND_ROBIN_KNOCKOUT';
  return {
    discipline: input.discipline as Discipline,
    ageCategoryId: input.ageCategoryId ?? null,
    levelClassId: input.levelClassId ?? null,
    name: localized(input.nameNl, input.nameEn) ?? Prisma.DbNull,
    feeCents: input.fee,
    maxEntries: input.maxEntries ?? null,
    drawType: input.drawType as DrawType,
    groupSize: groups ? (input.groupSize ?? null) : null,
    advancePerGroup: groups ? (input.advancePerGroup ?? null) : null,
    matchesPerEntry: hybrid ? (input.matchesPerEntry ?? null) : null,
    knockoutSize: hybrid ? (input.knockoutSize ?? null) : null,
    bestOf: input.bestOf,
    pointsToWin: input.pointsToWin,
    pointsCap: input.pointsCap,
    restMinutes: input.restMinutes ?? null,
    prizePlaces: input.prizePlaces,
    koScoringFrom: input.koScoringFrom ?? null,
    koBestOf: input.koScoringFrom ? (input.koBestOf ?? 3) : null,
    koPointsToWin: input.koScoringFrom ? (input.koPointsToWin ?? 21) : null,
    koPointsCap: input.koScoringFrom ? (input.koPointsCap ?? 30) : null,
    isOpen: input.isOpen,
  };
}

/** Swiss is no longer offered: only an event that already is Swiss may stay one. */
function assertOffered(drawType: DrawType, before?: DrawType) {
  if (drawType === 'SWISS' && before !== 'SWISS') throw validationError({ drawType: 'invalid' });
}

/** Same discipline + age category + level can exist only once per tournament (NULLs included). */
async function assertUnique(
  tournamentId: string,
  data: ReturnType<typeof toData>,
  exceptId?: string,
) {
  const clash = await prisma.tournamentEvent.findFirst({
    where: {
      tournamentId,
      deletedAt: null,
      discipline: data.discipline,
      ageCategoryId: data.ageCategoryId,
      levelClassId: data.levelClassId,
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
  });
  if (clash) throw new AppError('duplicateEvent');
}

export async function getEvent(actor: Actor, tournamentId: string, eventId: string) {
  await assertCanManageTournament(actor, tournamentId);
  const event = await prisma.tournamentEvent.findFirst({
    where: { id: eventId, tournamentId, deletedAt: null },
  });
  if (!event) throw new AppError('notFound');
  return event;
}

export async function createEvent(
  actor: Actor,
  tournamentId: string,
  input: unknown,
  meta: RequestMeta,
) {
  await assertCanManageTournament(actor, tournamentId);
  const data = toData(parseInput(eventSchema, input));
  assertOffered(data.drawType);
  await assertUnique(tournamentId, data);
  const last = await prisma.tournamentEvent.aggregate({
    where: { tournamentId },
    _max: { sortOrder: true },
  });
  const event = await prisma.tournamentEvent.create({
    data: { ...data, tournamentId, sortOrder: (last._max.sortOrder ?? -1) + 1 },
  });
  await writeAudit(prisma, {
    actorId: actor.userId,
    action: 'event.create',
    entityType: 'TournamentEvent',
    entityId: event.id,
    after: {
      tournamentId,
      discipline: event.discipline,
      feeCents: event.feeCents,
      drawType: event.drawType,
    },
    meta,
  });
  return event;
}

export async function updateEvent(
  actor: Actor,
  tournamentId: string,
  eventId: string,
  input: unknown,
  meta: RequestMeta,
) {
  const before = await getEvent(actor, tournamentId, eventId);
  const data = toData(parseInput(eventSchema, input));
  assertOffered(data.drawType, before.drawType);
  await assertUnique(tournamentId, data, eventId);
  const entries = await prisma.registration.count({
    where: { eventId, status: { in: ['PENDING', 'CONFIRMED', 'WAITLISTED'] } },
  });
  // With entries, the category itself can't change (would invalidate eligibility).
  if (
    entries > 0 &&
    (data.discipline !== before.discipline ||
      data.ageCategoryId !== before.ageCategoryId ||
      data.levelClassId !== before.levelClassId)
  ) {
    throw new AppError('hasRegistrations');
  }
  const event = await prisma.tournamentEvent.update({ where: { id: eventId }, data });
  await writeAudit(prisma, {
    actorId: actor.userId,
    action: 'event.update',
    entityType: 'TournamentEvent',
    entityId: eventId,
    before: { feeCents: before.feeCents, maxEntries: before.maxEntries, drawType: before.drawType },
    after: { feeCents: event.feeCents, maxEntries: event.maxEntries, drawType: event.drawType },
    meta,
  });
  return event;
}

export async function deleteEvent(
  actor: Actor,
  tournamentId: string,
  eventId: string,
  meta: RequestMeta,
) {
  await getEvent(actor, tournamentId, eventId);
  const entries = await prisma.registration.count({ where: { eventId } });
  if (entries > 0) throw new AppError('hasRegistrations');
  await prisma.tournamentEvent.update({ where: { id: eventId }, data: { deletedAt: new Date() } });
  await writeAudit(prisma, {
    actorId: actor.userId,
    action: 'event.delete',
    entityType: 'TournamentEvent',
    entityId: eventId,
    meta,
  });
}

/** Age categories and levels for the event form. */
export async function eventOptions() {
  const [ageCategories, levels] = await Promise.all([
    prisma.ageCategory.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, code: true, name: true },
    }),
    prisma.levelClass.findMany({
      where: { isActive: true },
      orderBy: { rank: 'asc' },
      select: { id: true, code: true },
    }),
  ]);
  return { ageCategories, levels };
}

/**
 * Moves an event one place up or down (D111). The order is the tournament's priority: the
 * scheduler puts earlier events on court first when it has a choice. Schedules already made
 * don't change until they are made again.
 */
export async function moveEvent(
  actor: Actor,
  tournamentId: string,
  eventId: string,
  direction: 'up' | 'down',
  meta: RequestMeta,
) {
  await assertCanManageTournament(actor, tournamentId);
  const events = await prisma.tournamentEvent.findMany({
    where: { tournamentId, deletedAt: null },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    select: { id: true },
  });
  const from = events.findIndex((e) => e.id === eventId);
  if (from < 0) throw new AppError('notFound');
  const to = direction === 'up' ? from - 1 : from + 1;
  if (to < 0 || to >= events.length) return;
  const order = events.map((e) => e.id);
  [order[from], order[to]] = [order[to]!, order[from]!];
  await prisma.$transaction(
    order.map((id, i) => prisma.tournamentEvent.update({ where: { id }, data: { sortOrder: i } })),
  );
  await writeAudit(prisma, {
    actorId: actor.userId,
    action: 'event.move',
    entityType: 'TournamentEvent',
    entityId: eventId,
    after: { direction, position: to + 1 },
    meta,
  });
}
