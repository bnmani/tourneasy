import { prisma } from '@tourneasy/db';
import { assertCanManageTournament } from './permissions';
import type { AppLocale } from '@tourneasy/shared/i18n';
import { eventText, fullName } from './registration-service';
import type { Actor } from './session-service';

export type UmpireStatus = 'active' | 'expired' | 'revoked';

/** What the admin list shows of a profile: never a PIN, a QR token or a hash. */
export type UmpireListItem = {
  id: string;
  displayName: string;
  status: UmpireStatus;
  expiresAt: Date;
  hasDevice: boolean;
};

export function umpireStatus(
  u: { revokedAt: Date | null; expiresAt: Date },
  now = new Date(),
): UmpireStatus {
  if (u.revokedAt) return 'revoked';
  return u.expiresAt > now ? 'active' : 'expired';
}

/** Umpire profiles of a tournament, for organisers and admins of that tournament. */
export async function listUmpires(
  actor: Actor | null,
  tournamentId: string,
): Promise<UmpireListItem[]> {
  await assertCanManageTournament(actor, tournamentId);
  const rows = await prisma.umpire.findMany({
    where: { tournamentId },
    orderBy: [{ createdAt: 'asc' }, { displayName: 'asc' }],
    // Only these columns leave the database: hashes stay out of reach of the page.
    select: { id: true, displayName: true, revokedAt: true, expiresAt: true, deviceId: true },
  });
  const now = new Date();
  return rows.map((u) => ({
    id: u.id,
    displayName: u.displayName,
    status: umpireStatus(u, now),
    expiresAt: u.expiresAt,
    hasDevice: u.deviceId !== null,
  }));
}

/** A match an umpire scored (or ended early), for the organiser's list. */
export type UmpiredMatch = {
  id: string;
  matchNumber: number;
  round: number;
  status: string;
  event: string;
  sideA: string | null;
  sideB: string | null;
};

// The audit action written when an umpire sends a walkover, retirement or disqualification.
const EARLY_ACTION = 'match.umpireEarlyEnd';

/**
 * The matches each umpire of a tournament did: every match they sent points for, plus the ones
 * they ended early (a walkover has no points, so only its audit entry says who sent it).
 */
export async function listUmpiredMatches(
  actor: Actor | null,
  tournamentId: string,
  locale: AppLocale,
): Promise<Map<string, UmpiredMatch[]>> {
  await assertCanManageTournament(actor, tournamentId);
  const [scored, early] = await Promise.all([
    prisma.umpireEvent.findMany({
      where: { umpire: { tournamentId } },
      distinct: ['umpireId', 'matchId'],
      select: { umpireId: true, matchId: true },
    }),
    prisma.auditLog.findMany({
      where: { action: EARLY_ACTION, entityType: 'Match' },
      select: { entityId: true, after: true },
    }),
  ]);
  const pairs = new Map<string, Set<string>>();
  const add = (umpireId: string, matchId: string) => {
    const set = pairs.get(umpireId) ?? new Set<string>();
    set.add(matchId);
    pairs.set(umpireId, set);
  };
  for (const e of scored) add(e.umpireId, e.matchId);
  const umpireIds = new Set(
    (await prisma.umpire.findMany({ where: { tournamentId }, select: { id: true } })).map(
      (u) => u.id,
    ),
  );
  for (const a of early) {
    const by = (a.after as { umpireId?: unknown } | null)?.umpireId;
    if (typeof by === 'string' && umpireIds.has(by) && a.entityId) add(by, a.entityId);
  }
  const matchIds = [...new Set([...pairs.values()].flatMap((set) => [...set]))];
  const side = {
    select: {
      registration: {
        select: {
          participants: {
            where: { active: true },
            orderBy: { role: 'asc' as const },
            select: {
              player: {
                select: { firstName: true, lastNamePrefix: true, lastName: true },
              },
            },
          },
        },
      },
    },
  };
  const matches = await prisma.match.findMany({
    where: { id: { in: matchIds }, draw: { event: { tournamentId } } },
    orderBy: [{ startedAt: 'asc' }, { matchNumber: 'asc' }],
    select: {
      id: true,
      matchNumber: true,
      round: true,
      status: true,
      draw: {
        select: {
          event: {
            select: {
              discipline: true,
              name: true,
              ageCategory: { select: { code: true, name: true } },
              levelClass: { select: { code: true } },
            },
          },
        },
      },
      entryA: side,
      entryB: side,
    },
  });
  const name = (e: (typeof matches)[number]['entryA']) =>
    e?.registration ? e.registration.participants.map((p) => fullName(p.player)).join(' / ') : null;
  const byId = new Map<string, UmpiredMatch>(
    matches.map((m) => [
      m.id,
      {
        id: m.id,
        matchNumber: m.matchNumber,
        round: m.round,
        status: m.status,
        event: eventText(m.draw.event, locale),
        sideA: name(m.entryA),
        sideB: name(m.entryB),
      },
    ]),
  );
  const out = new Map<string, UmpiredMatch[]>();
  for (const [umpireId, set] of pairs) {
    const list = [...set].map((id) => byId.get(id)).filter((m): m is UmpiredMatch => !!m);
    out.set(umpireId, list);
  }
  return out;
}
