/**
 * Tournament sponsors (D146): up to eight per tournament, each a name, a logo and an optional
 * website, shown on the public tournament page. Managed by admins and the tournament's
 * organisers.
 */
import { prisma, type Prisma } from '@tourneasy/db';
import { sponsorSchema } from '@tourneasy/shared';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import type { RequestMeta } from '../lib/request-meta';
import { checkedImage } from './logo-service';
import { assertCanManageTournament } from './permissions';
import type { Actor } from './session-service';

export const MAX_SPONSORS = 8;

const ORDER = [{ position: 'asc' }, { createdAt: 'asc' }] as const;

export async function tournamentSponsors(tournamentId: string) {
  const rows = await prisma.tournamentSponsor.findMany({
    where: { tournamentId },
    orderBy: [...ORDER],
    select: { id: true, name: true, url: true, width: true, height: true },
  });
  // A logo is never replaced in place, so the id alone is a safe cache key.
  return rows.map((s) => ({ ...s, logoUrl: `/api/v1/sponsor-logos/${s.id}` }));
}

/** The sponsors for a tournament page, found by its slug. */
export async function pageSponsors(slug: string) {
  const t = await prisma.tournament.findFirst({
    where: { slug, deletedAt: null },
    select: { id: true },
  });
  return t ? tournamentSponsors(t.id) : [];
}

export async function sponsorLogoFile(id: string) {
  return prisma.tournamentSponsor.findUnique({
    where: { id },
    select: { mimeType: true, data: true },
  });
}

/** Changes to one tournament's list happen one at a time, so the limit and order hold. */
async function locked<T>(tournamentId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "Tournament" WHERE id = ${tournamentId}::uuid FOR UPDATE`;
    return work(tx);
  });
}

export async function addSponsor(
  actor: Actor,
  tournamentId: string,
  input: { name: unknown; url: unknown; bytes: Uint8Array },
  meta: RequestMeta,
) {
  await assertCanManageTournament(actor, tournamentId);
  const parsed = sponsorSchema.safeParse(input);
  if (!parsed.success) throw new AppError('sponsorInvalid');
  const image = checkedImage(input.bytes);
  await locked(tournamentId, async (tx) => {
    const { _count, _max } = await tx.tournamentSponsor.aggregate({
      where: { tournamentId },
      _count: true,
      _max: { position: true },
    });
    if (_count >= MAX_SPONSORS) throw new AppError('sponsorLimit');
    await tx.tournamentSponsor.create({
      data: { tournamentId, ...parsed.data, ...image, position: (_max.position ?? 0) + 1 },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'tournament.sponsor.add',
      entityType: 'Tournament',
      entityId: tournamentId,
      after: parsed.data,
      meta,
    });
  });
}

/** Swaps a sponsor with its neighbour; at the end of the list nothing happens. */
export async function moveSponsor(
  actor: Actor,
  tournamentId: string,
  sponsorId: string,
  direction: 'up' | 'down',
  meta: RequestMeta,
) {
  await assertCanManageTournament(actor, tournamentId);
  await locked(tournamentId, async (tx) => {
    const ids = (
      await tx.tournamentSponsor.findMany({
        where: { tournamentId },
        orderBy: [...ORDER],
        select: { id: true },
      })
    ).map((s) => s.id);
    const from = ids.indexOf(sponsorId);
    if (from < 0) throw new AppError('notFound');
    const to = direction === 'up' ? from - 1 : from + 1;
    if (to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to]!, ids[from]!];
    for (const [i, id] of ids.entries())
      await tx.tournamentSponsor.update({ where: { id }, data: { position: i + 1 } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'tournament.sponsor.move',
      entityType: 'Tournament',
      entityId: tournamentId,
      meta,
    });
  });
}

export async function removeSponsor(
  actor: Actor,
  tournamentId: string,
  sponsorId: string,
  meta: RequestMeta,
) {
  await assertCanManageTournament(actor, tournamentId);
  await locked(tournamentId, async (tx) => {
    // Scoped to the tournament: an organiser can't remove another tournament's sponsor.
    const sponsor = await tx.tournamentSponsor.findFirst({
      where: { id: sponsorId, tournamentId },
      select: { name: true, url: true },
    });
    if (!sponsor) throw new AppError('notFound');
    await tx.tournamentSponsor.delete({ where: { id: sponsorId } });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'tournament.sponsor.remove',
      entityType: 'Tournament',
      entityId: tournamentId,
      before: sponsor,
      meta,
    });
  });
}
