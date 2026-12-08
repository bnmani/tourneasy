import { prisma } from '@tourneasy/db';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPlayer, meta, resetDatabase } from '@/test/db';
import { createWebSession, actorFromWebToken, type Actor } from './session-service';
import {
  addSponsor,
  MAX_SPONSORS,
  moveSponsor,
  pageSponsors,
  removeSponsor,
} from './sponsor-service';

beforeEach(resetDatabase);

/** The header of a 200×100 PNG: all the size check reads. */
const png = () => {
  const b = new Uint8Array(32);
  b.set([0x89, 0x50, 0x4e, 0x47]);
  new DataView(b.buffer).setUint32(16, 200);
  new DataView(b.buffer).setUint32(20, 100);
  return b;
};

async function actorFor(admin: boolean): Promise<Actor> {
  const { userId } = await createPlayer();
  if (admin) await prisma.userRole.create({ data: { userId, role: 'ADMIN' } });
  const { token } = await createWebSession(userId, meta, true);
  return (await actorFromWebToken(token))!;
}

async function tournament(slug: string) {
  const venue = await prisma.venue.create({
    data: {
      name: slug,
      slug,
      street: 'Shuttleweg',
      houseNumber: '12',
      postcode: '3511 AB',
      city: 'Utrecht',
      province: 'UTRECHT',
      numberOfCourts: 6,
    },
  });
  return prisma.tournament.create({
    data: {
      name: slug,
      slug,
      venueId: venue.id,
      startsOn: new Date('2027-03-13'),
      endsOn: new Date('2027-03-13'),
      registrationOpensAt: new Date('2027-01-01'),
      registrationClosesAt: new Date('2027-03-01'),
      entryDeadline: new Date('2027-03-01'),
      withdrawalDeadline: new Date('2027-03-01'),
    },
  });
}

const names = async (slug: string) => (await pageSponsors(slug)).map((s) => s.name);

describe('tournament sponsors', () => {
  it('adds up to eight, reorders and removes them', async () => {
    const admin = await actorFor(true);
    const t = await tournament('open');
    const add = (name: string, url = '') =>
      addSponsor(admin, t.id, { name, url, bytes: png() }, meta);
    await add('First', 'example.com');
    await add('Second');
    const [first, second] = await pageSponsors('open');
    expect(first).toMatchObject({ url: 'https://example.com', width: 200, height: 100 });
    expect(second!.url).toBeNull();

    await moveSponsor(admin, t.id, second!.id, 'up', meta);
    await moveSponsor(admin, t.id, second!.id, 'up', meta); // already first
    expect(await names('open')).toEqual(['Second', 'First']);

    await removeSponsor(admin, t.id, second!.id, meta);
    expect(await names('open')).toEqual(['First']);

    for (let i = 1; i < MAX_SPONSORS; i++) await add(`More ${i}`);
    await expect(add('One too many')).rejects.toMatchObject({ code: 'sponsorLimit' });
  });

  it('refuses outsiders, bad input and another tournament’s sponsor', async () => {
    const admin = await actorFor(true);
    const player = await actorFor(false);
    const t = await tournament('open');
    const other = await tournament('other');
    const input = { name: 'Shop', url: '', bytes: png() };
    await expect(addSponsor(player, t.id, input, meta)).rejects.toThrow();
    await expect(
      addSponsor(admin, t.id, { ...input, url: 'javascript:alert(1)' }, meta),
    ).rejects.toMatchObject({ code: 'sponsorInvalid' });
    await expect(addSponsor(admin, t.id, { ...input, name: ' ' }, meta)).rejects.toMatchObject({
      code: 'sponsorInvalid',
    });
    await expect(
      addSponsor(admin, t.id, { ...input, bytes: new Uint8Array([1, 2, 3]) }, meta),
    ).rejects.toMatchObject({ code: 'logoInvalid' });

    await addSponsor(admin, t.id, input, meta);
    const [s] = await pageSponsors('open');
    await expect(removeSponsor(admin, other.id, s!.id, meta)).rejects.toMatchObject({
      code: 'notFound',
    });
    expect(await names('open')).toEqual(['Shop']);
  });
});
