/**
 * Check-in at the desk (D74): the players of one tournament day with their first match, check-in
 * for all their entries in one tap, and payment of what's still open at the desk. "Present"
 * means checked in on that day, so a two-day tournament starts each day fresh.
 */
import { prisma } from '@tourneasy/db';
import {
  amsterdamLocalToUtc,
  checkedInFor,
  formatEuro,
  utcToAmsterdamLocal,
} from '@tourneasy/shared';
import type { AppLocale } from '@tourneasy/shared/i18n';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import type { RequestMeta } from '../lib/request-meta';
import { amountsDue } from '../payments/pricing';
import { buildCheckInPdf } from '../pdf/checkin-pdf';
import { tournamentLogoFile } from './logo-service';
import { markShareAsPaid } from './payment-service';
import { assertCan, assertCanManageTournament } from './permissions';
import { fullName } from './registration-service';
import type { Actor } from './session-service';

/** The day (YYYY-MM-DD, Dutch time) of a moment. */
export const amsterdamDay = (d: Date) => utcToAmsterdamLocal(d).slice(0, 10);

const ACTIVE = { in: ['CONFIRMED', 'PENDING'] as ('CONFIRMED' | 'PENDING')[] };

function tournamentDays(startsOn: Date, endsOn: Date) {
  const days: string[] = [];
  for (let d = new Date(startsOn); d <= endsOn; d = new Date(d.getTime() + 86_400_000))
    days.push(d.toISOString().slice(0, 10));
  return days;
}

export type CheckInPlayer = Awaited<ReturnType<typeof checkInList>>['players'][number];

/** Everyone playing on the day (all entrants while nothing is scheduled), first match first. */
export async function checkInList(
  actor: Actor,
  tournamentId: string,
  requestedDay?: string,
  now = new Date(),
) {
  await assertCanManageTournament(actor, tournamentId);
  const t = await prisma.tournament.findFirst({
    where: { id: tournamentId, deletedAt: null },
    select: { id: true, startsOn: true, endsOn: true },
  });
  if (!t) throw new AppError('notFound');
  const days = tournamentDays(t.startsOn, t.endsOn);
  const today = amsterdamDay(now);
  const day =
    requestedDay && days.includes(requestedDay)
      ? requestedDay
      : days.includes(today)
        ? today
        : days[0]!;
  const from = amsterdamLocalToUtc(`${day}T00:00`)!;
  const to = new Date(from.getTime() + 86_400_000);

  const shares = await prisma.registrationParticipant.findMany({
    where: {
      active: true,
      registration: { status: ACTIVE, event: { tournamentId, deletedAt: null } },
      player: { deletedAt: null },
    },
    select: {
      id: true,
      registrationId: true,
      paymentStatus: true,
      checkedInAt: true,
      registration: { select: { event: { select: { feeCents: true } } } },
      // Paid at the desk and not refunded: the desk can undo it (D96).
      orderItems: {
        where: {
          refundedCents: 0,
          order: {
            status: 'PAID',
            payments: { some: { method: 'MANUAL', status: 'SUCCEEDED' } },
          },
        },
        select: { id: true },
        take: 1,
      },
      player: {
        select: {
          id: true,
          firstName: true,
          lastNamePrefix: true,
          lastName: true,
          memberNumber: true,
          club: { select: { name: true } },
        },
      },
    },
  });
  const [matchesToday, anySlot, playingNow] = await Promise.all([
    prisma.match.findMany({
      where: {
        draw: { event: { tournamentId } },
        status: { notIn: ['BYE', 'CANCELLED'] },
        slot: { startsAt: { gte: from, lt: to } },
      },
      select: {
        slot: { select: { startsAt: true } },
        entryA: { select: { registrationId: true } },
        entryB: { select: { registrationId: true } },
      },
    }),
    prisma.courtSlot.count({ where: { tournamentId } }),
    // Matches on court now: their players are busy (D140), with the court they are on.
    prisma.match.findMany({
      where: {
        draw: { event: { tournamentId } },
        status: { in: ['IN_PROGRESS', 'CALLED'] },
      },
      select: {
        slot: { select: { court: { select: { number: true } } } },
        entryA: { select: { registrationId: true } },
        entryB: { select: { registrationId: true } },
      },
    }),
  ]);
  const busyRegistration = new Map<string, number | null>();
  for (const m of playingNow) {
    for (const regId of [m.entryA?.registrationId, m.entryB?.registrationId]) {
      if (regId) busyRegistration.set(regId, m.slot?.court.number ?? null);
    }
  }
  // Per entry: first match time and number of matches that day.
  const byRegistration = new Map<string, { first: Date; count: number }>();
  for (const m of matchesToday) {
    for (const regId of [m.entryA?.registrationId, m.entryB?.registrationId]) {
      if (!regId) continue;
      const cur = byRegistration.get(regId);
      byRegistration.set(regId, {
        first: cur && cur.first < m.slot!.startsAt ? cur.first : m.slot!.startsAt,
        count: (cur?.count ?? 0) + 1,
      });
    }
  }

  const players = new Map<
    string,
    {
      playerId: string;
      name: string;
      sortName: string;
      memberNumber: string;
      club: string | null;
      firstMatch: Date | null;
      matches: number;
      shares: typeof shares;
      busy: boolean;
      court: number | null;
    }
  >();
  for (const s of shares) {
    const today = byRegistration.get(s.registrationId);
    if (anySlot > 0 && !today) continue;
    const p = players.get(s.player.id) ?? {
      playerId: s.player.id,
      name: fullName(s.player),
      sortName: `${s.player.firstName} ${s.player.lastName}`.toLowerCase(),
      memberNumber: s.player.memberNumber,
      club: s.player.club?.name ?? null,
      firstMatch: null,
      matches: 0,
      shares: [],
      busy: false,
      court: null,
    };
    const onCourt = busyRegistration.get(s.registrationId);
    if (onCourt !== undefined) {
      p.busy = true;
      p.court = onCourt;
    }
    p.shares.push(s);
    if (today) {
      p.matches += today.count;
      if (!p.firstMatch || today.first < p.firstMatch) p.firstMatch = today.first;
    }
    players.set(s.player.id, p);
  }

  const list = await Promise.all(
    [...players.values()].map(async (p) => {
      const unpaid = p.shares.filter(
        (s) => s.paymentStatus === 'UNPAID' && s.registration.event.feeCents > 0,
      );
      const due = unpaid.length ? await amountsDue(p.playerId, tournamentId) : new Map();
      return {
        playerId: p.playerId,
        name: p.name,
        sortName: p.sortName,
        memberNumber: p.memberNumber,
        club: p.club,
        firstMatch: p.firstMatch,
        matches: p.matches,
        present: p.shares.every((s) => checkedInFor(s.checkedInAt, day, days[0]!)),
        busy: p.busy ? { court: p.court } : null,
        unpaidCents: unpaid.reduce((sum, s) => sum + (due.get(s.id) ?? 0), 0),
        deskPaid: p.shares.some((s) => s.paymentStatus === 'PAID' && s.orderItems.length > 0),
      };
    }),
  );
  // Whoever plays first on top; same time by first name; no match that day last.
  list.sort(
    (a, b) =>
      (a.firstMatch?.getTime() ?? Infinity) - (b.firstMatch?.getTime() ?? Infinity) ||
      a.sortName.localeCompare(b.sortName, 'nl'),
  );
  return { days, day, players: list };
}

/** The day's check-in list as a printable PDF (D77), in the same order as on screen. */
export async function checkInPdf(
  actor: Actor,
  tournamentId: string,
  requestedDay: string | undefined,
  locale: AppLocale,
) {
  const list = await checkInList(actor, tournamentId, requestedDay);
  const t = await prisma.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: { name: true, slug: true, venue: { select: { name: true, city: true } } },
  });
  const logo = await tournamentLogoFile(tournamentId);
  const bytes = await buildCheckInPdf({
    locale,
    tournament: { name: t.name, venue: t.venue ? `${t.venue.name}, ${t.venue.city}` : null },
    day: new Date(`${list.day}T12:00:00Z`),
    logo: logo ? { bytes: new Uint8Array(logo.data), mimeType: logo.mimeType } : null,
    rows: list.players.map((p) => ({
      name: p.name,
      memberNumber: p.memberNumber,
      club: p.club,
      firstMatch: p.firstMatch,
      matches: p.matches,
      present: p.present,
      toPay: p.unpaidCents > 0 ? formatEuro(p.unpaidCents, locale) : null,
    })),
    generatedAt: new Date(),
  });
  const name = locale === 'nl' ? 'aanmeldlijst' : 'check-in';
  return { bytes, filename: `${name}-${t.slug}-${list.day}.pdf` };
}

/** Checks a player in (or undoes it) for all their entries in the tournament. */
export async function setPlayerCheckIn(
  actor: Actor,
  tournamentId: string,
  playerId: string,
  present: boolean,
  meta: RequestMeta,
) {
  await assertCan(actor, tournamentId, 'results');
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.registrationParticipant.updateMany({
      where: {
        playerId,
        active: true,
        registration: { status: ACTIVE, event: { tournamentId } },
      },
      data: present
        ? { checkedInAt: new Date(), checkedInById: actor.userId }
        : { checkedInAt: null, checkedInById: null },
    });
    if (count === 0) throw new AppError('notFound');
    await writeAudit(tx, {
      actorId: actor.userId,
      action: present ? 'checkin.player.in' : 'checkin.player.undo',
      entityType: 'PlayerProfile',
      entityId: playerId,
      after: { tournamentId, entries: count },
      meta,
    });
  });
}

/** Records everything the player still owes for this tournament as paid at the desk. */
export async function payAtDesk(
  actor: Actor,
  tournamentId: string,
  playerId: string,
  meta: RequestMeta,
) {
  await assertCan(actor, tournamentId, 'entries');
  const unpaid = await prisma.registrationParticipant.findMany({
    where: {
      playerId,
      active: true,
      paymentStatus: 'UNPAID',
      registration: { status: ACTIVE, event: { tournamentId, feeCents: { gt: 0 } } },
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (unpaid.length === 0) throw new AppError('statusTransition');
  for (const s of unpaid) await markShareAsPaid(actor, { participantId: s.id }, meta);
  return unpaid.length;
}
