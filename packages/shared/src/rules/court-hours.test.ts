import { describe, expect, it } from 'vitest';
import {
  estimateCourtHours,
  otherScoringTeams,
  type EstimateCategory,
  type EstimateSettings,
} from './court-hours';

const settings: EstimateSettings = {
  courts: 6,
  days: 1,
  dayStartTime: '09:00',
  dayEndTime: '22:00',
  matchMinutes: 30,
  singleGameMinutes: 15,
  restMinutes: 20,
  margin: 10,
};

const category = (o: Partial<EstimateCategory> = {}): EstimateCategory => ({
  entries: 12,
  drawType: 'GROUPS_KNOCKOUT',
  groupSize: 4,
  advancePerGroup: 2,
  matchesPerEntry: 3,
  knockoutSize: 8,
  bestOf: 3,
  pointsToWin: 21,
  pointsCap: 30,
  koScoringFrom: null,
  koBestOf: 3,
  koPointsToWin: 21,
  koPointsCap: 30,
  restMinutes: null,
  ...o,
});

const formats: [Partial<EstimateCategory>, number][] = [
  [{}, 23], // 18 group + 5 knockout
  [{ drawType: 'KNOCKOUT', entries: 13 }, 12],
  [{ drawType: 'DOUBLE_KNOCKOUT', entries: 6 }, 10],
  [{ drawType: 'DOUBLE_KNOCKOUT', entries: 13 }, 24],
  [{ drawType: 'ROUND_ROBIN', entries: 6 }, 15],
  [{ drawType: 'SWISS' }, 24], // 4 rounds of 6
  [{ drawType: 'HYBRID_ROUND_ROBIN_KNOCKOUT' }, 25], // 18 + 7
];

describe('estimateCourtHours', () => {
  it('gives each format its number of matches', () => {
    for (const [o, count] of formats)
      expect(estimateCourtHours(settings, [category(o)]).matches).toHaveLength(count);
  });

  it('plans every match without court, player or feeder clashes', () => {
    const r = estimateCourtHours(
      { ...settings, days: 2 },
      formats.map(([o]) => category(o)),
    );
    expect(r.unscheduled).toEqual([]);
    const at = new Map(r.slots.map((s) => [s.matchId, s]));
    const clashes: string[] = [];
    for (const m of r.matches) {
      const s = at.get(m.id)!;
      for (const f of m.feeders)
        if (at.get(f)!.end.getTime() + m.restMinutes * 60_000 > s.start.getTime())
          clashes.push(m.id);
      for (const o of r.matches) {
        const x = at.get(o.id)!;
        if (o === m || !(s.start < x.end && x.start < s.end)) continue;
        if (x.court === s.court || m.players.some((p) => o.players.includes(p))) clashes.push(m.id);
      }
    }
    expect(clashes).toEqual([]);
  });

  it('gives other scoring to the rounds chosen', () => {
    for (const [koScoringFrom, teams, count] of [
      ['KO', 16, 15],
      ['QF', 8, 7],
      ['SF', 4, 3],
      ['F', 2, 1],
    ] as const) {
      const c = category({ entries: 32, bestOf: 1, koScoringFrom });
      const r = estimateCourtHours(settings, [c]);
      expect(otherScoringTeams(c)).toBe(teams);
      expect(r.matches.filter((m) => m.otherScoring)).toHaveLength(count);
      expect(r.matches.filter((m) => m.minutes === 30)).toHaveLength(count);
    }
  });

  it('says how many courts would fit when there are too few', () => {
    const r = estimateCourtHours({ ...settings, courts: 1, dayEndTime: '17:00' }, [category()]);
    expect(r.unscheduled.length).toBeGreaterThan(0);
    expect(r.courtsNeeded).toBeGreaterThan(1);
    const fits = estimateCourtHours({ ...settings, courts: r.courtsNeeded!, dayEndTime: '17:00' }, [
      category(),
    ]);
    expect(fits.unscheduled).toEqual([]);
  });

  it('skips a category that cannot be drawn and refuses huge inputs', () => {
    expect(estimateCourtHours(settings, [category({ entries: 1 })]).matches).toEqual([]);
    expect(
      estimateCourtHours(settings, [category({ drawType: 'ROUND_ROBIN', entries: 100 })]).tooMany,
    ).toBe(true);
  });
});
