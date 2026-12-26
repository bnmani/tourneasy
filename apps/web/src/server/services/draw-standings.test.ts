import { describe, expect, it } from 'vitest';
import { drawStandings } from './results-service';

describe('drawStandings', () => {
  it("credits a walkover with the category's own scoring", () => {
    const [winner] = drawStandings({
      event: { bestOf: 1, pointsToWin: 15 },
      entries: [
        { id: 'a', registrationId: 'ra', seed: null },
        { id: 'b', registrationId: 'rb', seed: null },
      ],
      matches: [{ status: 'WALKOVER', entryAId: 'a', entryBId: 'b', winnerEntryId: 'a', sets: [] }],
    } as unknown as Parameters<typeof drawStandings>[0]);
    expect(winner).toMatchObject({ id: 'a', gamesFor: 1, pointsFor: 15 });
  });
});
