import { describe, expect, it } from 'vitest';
import { matchScores } from './match-scores';

const sets = [
  { scoreA: 21, scoreB: 15 },
  { scoreA: 18, scoreB: 21 },
];

describe('matchScores', () => {
  it('shows the umpire’s running score while a match is in progress', () => {
    const item = { status: 'IN_PROGRESS', sets: [], games: [[3, 0]] as [number, number][] };
    expect(matchScores(item)).toEqual({ a: [3], b: [0] });
  });

  it('shows every game so far, finished and running', () => {
    const item = {
      status: 'IN_PROGRESS',
      sets: [],
      games: [
        [21, 15],
        [4, 7],
      ] as [number, number][],
    };
    expect(matchScores(item)).toEqual({ a: [21, 4], b: [15, 7] });
  });

  it('also shows it once the umpire has sent the final score to the desk', () => {
    const item = { status: 'AWAITING_DESK', sets: [], games: [[21, 10]] as [number, number][] };
    expect(matchScores(item)).toEqual({ a: [21], b: [10] });
  });

  it('shows only the desk’s confirmed sets once a match is finished', () => {
    const item = { status: 'COMPLETED', sets, games: [[1, 1]] as [number, number][] };
    expect(matchScores(item)).toEqual({ a: [21, 18], b: [15, 21] });
  });

  it('shows nothing when no score is known yet', () => {
    expect(matchScores({ status: 'IN_PROGRESS', sets: [], games: [] })).toEqual({ a: [], b: [] });
    expect(matchScores({ status: 'SCHEDULED', sets: [], games: [] })).toEqual({ a: [], b: [] });
    // No stored start server: the replay can't be trusted, so no score is shown.
    expect(matchScores({ status: 'IN_PROGRESS', sets: [], games: null })).toEqual({ a: [], b: [] });
  });
});
