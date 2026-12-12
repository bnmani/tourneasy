import { describe, expect, it } from 'vitest';
import { checkMatchScore, gameWinner, rulesForMatch, standings } from './scoring';

const bwf = { bestOf: 3, pointsToWin: 21, pointsCap: 30 };

describe('badminton scores', () => {
  it('accepts only valid final game scores', () => {
    const ok: [number, number][] = [
      [21, 19],
      [21, 0],
      [24, 22],
      [30, 29],
      [30, 28],
      [19, 21],
    ];
    const bad: [number, number][] = [
      [21, 20],
      [22, 21],
      [31, 29],
      [30, 27],
      [25, 21],
      [20, 18],
      [21, 21],
    ];
    expect(ok.map((g) => gameWinner(g, bwf))).toEqual(['A', 'A', 'A', 'A', 'A', 'B']);
    expect(bad.map((g) => gameWinner(g, bwf))).toEqual(bad.map(() => null));
    expect(gameWinner([15, 13], { bestOf: 3, pointsToWin: 15, pointsCap: 21 })).toBe('A');
  });

  it('checks the number of games and finds the winner', () => {
    expect(
      checkMatchScore(
        [
          [21, 15],
          [21, 18],
        ],
        bwf,
      ),
    ).toEqual({ ok: true, winner: 'A', games: [2, 0] });
    expect(
      checkMatchScore(
        [
          [15, 21],
          [21, 18],
          [19, 21],
        ],
        bwf,
      ),
    ).toMatchObject({ ok: true, winner: 'B' });
    expect(checkMatchScore([[21, 15]], bwf)).toEqual({ ok: false, error: 'tooFewGames' });
    expect(
      checkMatchScore(
        [
          [21, 15],
          [21, 18],
          [21, 3],
        ],
        bwf,
      ),
    ).toMatchObject({ error: 'tooManyGames', game: 3 });
    expect(
      checkMatchScore(
        [
          [21, 15],
          [21, 20],
        ],
        bwf,
      ),
    ).toMatchObject({ error: 'gameScore', game: 2 });
  });
});

describe('standings', () => {
  it('orders by wins, two tied by their mutual match', () => {
    const rows = standings(
      ['a', 'b', 'c'],
      [
        {
          a: 'a',
          b: 'b',
          winner: 'b',
          games: [
            [19, 21],
            [19, 21],
          ],
        },
        {
          a: 'a',
          b: 'c',
          winner: 'a',
          games: [
            [21, 5],
            [21, 5],
          ],
        },
        {
          a: 'b',
          b: 'c',
          winner: 'c',
          games: [
            [19, 21],
            [19, 21],
          ],
        },
      ],
    );
    // All one win and even games: three tied → point difference (a +28, b 0, c −28).
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    const two = standings(
      ['x', 'y', 'z'],
      [
        {
          a: 'x',
          b: 'y',
          winner: 'y',
          games: [
            [10, 21],
            [10, 21],
          ],
        },
        {
          a: 'x',
          b: 'z',
          winner: 'x',
          games: [
            [21, 0],
            [21, 0],
          ],
        },
        {
          a: 'y',
          b: 'z',
          winner: 'z',
          games: [
            [0, 21],
            [0, 21],
          ],
        },
      ],
    );
    expect(two.map((r) => r.won)).toEqual([1, 1, 1]);
  });

  it('counts a walkover as a straight-games win with the full score (21-0 per game)', () => {
    const [first, second] = standings(
      ['a', 'b'],
      [{ a: 'a', b: 'b', winner: 'a', games: [], walkover: true }],
    );
    expect(first).toMatchObject({
      id: 'a',
      won: 1,
      gamesFor: 2,
      pointsFor: 42,
      pointsAgainst: 0,
    });
    expect(second).toMatchObject({ id: 'b', lost: 1, gamesAgainst: 2, pointsAgainst: 42 });
  });
});

describe('scoring per stage (D61)', () => {
  const event = {
    bestOf: 1,
    pointsToWin: 21,
    pointsCap: 30,
    koScoringFrom: 'SF' as string | null,
    koBestOf: 3,
    koPointsToWin: 21,
    koPointsCap: 30,
  };
  const ko = (round: number, size = 16, bracket = 'W') => ({
    stage: 'MAIN',
    type: 'KNOCKOUT',
    size,
    round,
    bracket,
  });

  it('uses the knockout scoring from the chosen round on', () => {
    expect(rulesForMatch(event, ko(1)).bestOf).toBe(1);
    expect(rulesForMatch(event, ko(2)).bestOf).toBe(1); // quarter-final
    expect(rulesForMatch(event, ko(3)).bestOf).toBe(3); // semi-final
    expect(rulesForMatch(event, ko(4)).bestOf).toBe(3); // final
    expect(rulesForMatch({ ...event, koScoringFrom: 'F' }, ko(3)).bestOf).toBe(1);
    expect(rulesForMatch({ ...event, koScoringFrom: 'QF' }, ko(2)).bestOf).toBe(3);
  });

  it('uses it for the whole knockout stage after groups, not in the groups', () => {
    const groups = { ...event, koScoringFrom: 'KO' };
    expect(
      rulesForMatch(groups, {
        stage: 'GROUP',
        type: 'GROUPS_KNOCKOUT',
        size: 4,
        round: 1,
        bracket: 'W',
      }).bestOf,
    ).toBe(1);
    expect(
      rulesForMatch(groups, {
        stage: 'KNOCKOUT',
        type: 'KNOCKOUT',
        size: 8,
        round: 1,
        bracket: 'W',
      }).bestOf,
    ).toBe(3);
  });

  it('keeps the normal scoring without a choice and in the losers bracket', () => {
    expect(rulesForMatch({ ...event, koScoringFrom: null }, ko(4)).bestOf).toBe(1);
    expect(
      rulesForMatch(event, {
        stage: 'MAIN',
        type: 'DOUBLE_KNOCKOUT',
        size: 8,
        round: 4,
        bracket: 'L',
      }).bestOf,
    ).toBe(1);
    expect(
      rulesForMatch(event, {
        stage: 'MAIN',
        type: 'DOUBLE_KNOCKOUT',
        size: 8,
        round: 1,
        bracket: 'F',
      }).bestOf,
    ).toBe(3);
  });

  it('credits the winner of a retirement or disqualification with a full win', () => {
    // A leads 3-0 in game 1 when B goes out: A is credited both games at the full score, B keeps 0.
    const [a1, b1] = standings(
      ['a', 'b'],
      [{ a: 'a', b: 'b', winner: 'a', games: [[3, 0]], early: true }],
    );
    expect(a1).toMatchObject({ won: 1, gamesFor: 2, pointsFor: 42, pointsAgainst: 0 });
    expect(b1).toMatchObject({ lost: 1, gamesAgainst: 2, pointsFor: 0, pointsAgainst: 42 });
  });

  it('keeps the points the other side scored, and finished games as played', () => {
    // A won game 1 21-15; in game 2 B led 10-8 when B was disqualified, so A wins the match.
    const [a, b] = standings(
      ['a', 'b'],
      [
        {
          a: 'a',
          b: 'b',
          winner: 'a',
          games: [
            [21, 15],
            [8, 10],
          ],
          early: true,
        },
      ],
    );
    expect(a).toMatchObject({ gamesFor: 2, gamesAgainst: 0, pointsFor: 42, pointsAgainst: 25 });
    expect(b).toMatchObject({ gamesFor: 0, gamesAgainst: 2, pointsFor: 25, pointsAgainst: 42 });
  });

  it('counts a game the retiring side already won', () => {
    // B won game 1 21-10, then A led 5-2 and B retired in game 2: B is the winner of the match.
    const [b, a] = standings(
      ['a', 'b'],
      [
        {
          a: 'a',
          b: 'b',
          winner: 'b',
          games: [
            [10, 21],
            [5, 2],
          ],
          early: true,
        },
      ],
    );
    expect(b).toMatchObject({ gamesFor: 2, gamesAgainst: 0, pointsFor: 42, pointsAgainst: 15 });
    expect(a).toMatchObject({ gamesFor: 0, gamesAgainst: 2, pointsFor: 15, pointsAgainst: 42 });
  });
});
