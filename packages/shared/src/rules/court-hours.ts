/**
 * Court-hours estimate: how long to book the hall before there are any entries. Builds the
 * matches each category's format would give and plans them with the site's own scheduler.
 * Not counted: a player entered in more than one category.
 */
import {
  bracketOrder,
  distributeGroups,
  doubleKnockoutPlan,
  hybridRounds,
  knockoutPlan,
  nextPowerOfTwo,
  roundRobinRounds,
  seededRng,
  swissRoundCount,
  type MatchPlan,
} from './draws';
import { defaultRestMinutes, proposeSchedule, slotMinutes, type ScheduleMatch } from './schedule';
import { rulesForMatch, type EventScoring, type MatchPosition } from './scoring';

export type EstimateCategory = EventScoring & {
  drawType: string;
  /** Teams (pairs) or, for singles, players. */
  entries: number;
  groupSize: number;
  advancePerGroup: number;
  matchesPerEntry: number;
  knockoutSize: number;
  /** null = the tournament's rest (hybrid: shorter). */
  restMinutes: number | null;
};

export type EstimateSettings = {
  courts: number;
  days: number;
  /** "HH:MM" */
  dayStartTime: string;
  dayEndTime: string;
  matchMinutes: number;
  singleGameMinutes: number;
  restMinutes: number;
  /** Safety margin in percent. */
  margin: number;
};

export type EstimateMatch = ScheduleMatch & {
  category: number;
  /** Played in a knockout. */
  knockout: boolean;
  bestOf: number;
  /** Covered by the category's "different scoring for" choice. */
  otherScoring: boolean;
};

/** Above this many matches the estimate is not worked out (it would freeze the page). */
export const ESTIMATE_MATCH_LIMIT = 1500;
const MAX_COURTS = 60;

export function minimumEntries(c: Pick<EstimateCategory, 'drawType' | 'matchesPerEntry'>): number {
  if (c.drawType === 'DOUBLE_KNOCKOUT') return 4;
  if (c.drawType === 'HYBRID_ROUND_ROBIN_KNOCKOUT') return c.matchesPerEntry + 1;
  return 2;
}

export function categoryProblem(c: EstimateCategory): 'entries' | 'advance' | null {
  if (c.entries < minimumEntries(c)) return 'entries';
  if (c.drawType === 'GROUPS_KNOCKOUT' && c.advancePerGroup >= c.groupSize) return 'advance';
  return null;
}

const candidates = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, i) => ({
    id: `${prefix}t${i}`,
    strength: null,
    clubs: [],
    enteredAt: new Date(i),
  }));

const groupsOf = (c: EstimateCategory, prefix: string, seed: number) =>
  distributeGroups(candidates(c.entries, prefix), [], c.groupSize, seededRng(seed));

/** Teams in the knockout that follows groups or the hybrid round, or the whole knockout. */
export function knockoutTeams(c: EstimateCategory): number {
  switch (c.drawType) {
    case 'GROUPS_KNOCKOUT':
      return groupsOf(c, '', 1).reduce((n, g) => n + Math.min(c.advancePerGroup, g.length), 0);
    case 'HYBRID_ROUND_ROBIN_KNOCKOUT':
      return Math.min(c.knockoutSize, 2 ** Math.floor(Math.log2(Math.max(2, c.entries))));
    case 'KNOCKOUT':
    case 'DOUBLE_KNOCKOUT':
      return c.entries;
    default:
      return 0;
  }
}

/** Teams the "different scoring for" choice reaches. */
export function otherScoringTeams(c: EstimateCategory): number {
  const limit = { KO: Infinity, QF: 8, SF: 4, F: 2 }[c.koScoringFrom ?? ''] ?? 0;
  return Math.min(knockoutTeams(c), limit);
}

/** One side of a knockout match; null is a bye. */
type Side = { players: string[]; feeders: string[] } | null;

function categoryMatches(c: EstimateCategory, index: number, t: EstimateSettings): EstimateMatch[] {
  const prefix = `c${index}`;
  const out: EstimateMatch[] = [];
  const restMinutes = c.restMinutes ?? defaultRestMinutes(c.drawType, t.restMinutes);

  const add = (
    position: MatchPosition,
    number: number,
    players: string[],
    feeders: string[],
  ): string => {
    const id = `${prefix}m${out.length + 1}`;
    const { bestOf } = rulesForMatch(c, position);
    out.push({
      id,
      category: index,
      eventOrder: index,
      bracket: position.bracket as ScheduleMatch['bracket'],
      round: position.round,
      number,
      players,
      feeders,
      restMinutes,
      minutes: slotMinutes(bestOf, t),
      bestOf,
      knockout:
        position.stage === 'KNOCKOUT' ||
        position.type === 'KNOCKOUT' ||
        position.type === 'DOUBLE_KNOCKOUT',
      otherScoring: rulesForMatch({ ...c, bestOf: 1, koBestOf: 3 }, position).bestOf === 3,
    });
    return id;
  };

  const roundRobin = (
    rounds: [{ id: string } | string, { id: string } | string][][],
    size: number,
  ) => {
    const id = (x: { id: string } | string) => (typeof x === 'string' ? x : x.id);
    return rounds
      .flatMap((pairs, r) => pairs.map((pair) => ({ pair, round: r + 1 })))
      .map(({ pair: [a, b], round }, i) =>
        add(
          {
            stage: c.drawType === 'ROUND_ROBIN' ? 'MAIN' : 'GROUP',
            type: c.drawType,
            size,
            round,
            bracket: 'W',
          },
          i + 1,
          [id(a), id(b)],
          [],
        ),
      );
  };

  /** Single or double knockout. Byes never get a court. */
  const bracket = (
    plan: MatchPlan[],
    size: number,
    positions: Side[],
    stage: 'MAIN' | 'KNOCKOUT',
    firstFeeders: string[],
  ) => {
    const sides = new Map(plan.map((p) => [p.number, { A: null as Side, B: null as Side }]));
    for (const p of plan) {
      if (p.a !== null) sides.get(p.number)!.A = positions[p.a - 1] ?? null;
      if (p.b !== null) sides.get(p.number)!.B = positions[p.b - 1] ?? null;
    }
    for (const p of plan) {
      const { A, B } = sides.get(p.number)!;
      let winner: Side = A ?? B;
      let loser: Side = null;
      if (A && B) {
        const first = p.round === 1 && p.bracket === 'W' ? firstFeeders : [];
        const id = add(
          {
            stage,
            type: stage === 'KNOCKOUT' ? 'KNOCKOUT' : c.drawType,
            size,
            round: p.round,
            bracket: p.bracket,
          },
          p.number,
          [...A.players, ...B.players],
          [...new Set([...A.feeders, ...B.feeders, ...first])],
        );
        winner = loser = { players: [], feeders: [id] };
      }
      if (p.next) sides.get(p.next.match)![p.next.slot] = winner;
      if (p.loserNext) sides.get(p.loserNext.match)![p.loserNext.slot] = loser;
    }
  };

  const knockoutAfter = (firstFeeders: string[]) => {
    const qualifiers = knockoutTeams(c);
    if (qualifiers < 2) return;
    const size = nextPowerOfTwo(qualifiers);
    const positions = bracketOrder(size).map((rank) =>
      rank <= qualifiers ? { players: [], feeders: [] } : null,
    );
    bracket(knockoutPlan(size), size, positions, 'KNOCKOUT', firstFeeders);
  };

  if (c.drawType === 'KNOCKOUT' || c.drawType === 'DOUBLE_KNOCKOUT') {
    const double = c.drawType === 'DOUBLE_KNOCKOUT';
    const size = Math.max(double ? 4 : 2, nextPowerOfTwo(c.entries));
    const positions = bracketOrder(size).map((rank) =>
      rank <= c.entries ? { players: [`${prefix}t${rank - 1}`], feeders: [] } : null,
    );
    bracket(double ? doubleKnockoutPlan(size) : knockoutPlan(size), size, positions, 'MAIN', []);
  } else if (c.drawType === 'ROUND_ROBIN') {
    roundRobin(roundRobinRounds(candidates(c.entries, prefix)), c.entries);
  } else if (c.drawType === 'GROUPS_KNOCKOUT') {
    knockoutAfter(
      groupsOf(c, prefix, index + 1).flatMap((g) => roundRobin(roundRobinRounds(g), g.length)),
    );
  } else if (c.drawType === 'HYBRID_ROUND_ROBIN_KNOCKOUT') {
    const rounds = hybridRounds(
      candidates(c.entries, prefix),
      c.matchesPerEntry,
      seededRng(index + 1),
    );
    knockoutAfter(roundRobin(rounds, c.entries));
  } else {
    // Swiss: each round is paired from the results, so it waits for the whole round before.
    let previous: string[] = [];
    const half = Math.floor(c.entries / 2);
    for (let round = 1; round <= swissRoundCount(c.entries); round++) {
      previous = Array.from({ length: half }, (_, i) =>
        add(
          { stage: 'MAIN', type: c.drawType, size: c.entries, round, bracket: 'W' },
          i + 1,
          round === 1 ? [`${prefix}t${i}`, `${prefix}t${i + half}`] : [],
          previous,
        ),
      );
    }
  }
  return out;
}

export function estimateCourtHours(t: EstimateSettings, categories: EstimateCategory[]) {
  const matches = categories.flatMap((c, i) =>
    categoryProblem(c) ? [] : categoryMatches(c, i, t),
  );
  const time = (day: number, hhmm: string) => {
    const [h = 0, m = 0] = hhmm.split(':').map(Number);
    // A plain clock on made-up dates: only the times of day matter.
    return new Date(Date.UTC(2000, 0, 1 + day, h, m));
  };
  const days = Array.from({ length: t.days }, (_, d) => ({
    start: time(d, t.dayStartTime),
    end: time(d, t.dayEndTime),
  }));
  const tooMany = matches.length > ESTIMATE_MATCH_LIMIT;
  const run = (courts: number) =>
    proposeSchedule({
      matches,
      courts: Array.from({ length: courts }, (_, k) => String(k)),
      days,
    });
  const { slots, unscheduled } = tooMany ? { slots: [], unscheduled: [] } : run(t.courts);
  const used = days.map((day, index) => {
    const mine = slots.filter((s) => s.start >= day.start && s.start < day.end);
    const play = mine.length
      ? (Math.max(...mine.map((s) => s.end.getTime())) - day.start.getTime()) / 60_000
      : 0;
    return {
      day: index,
      start: day.start,
      end: day.end,
      play,
      book: Math.ceil((play * (1 + t.margin / 100)) / 30) * 30,
    };
  });
  // The fewest courts that would fit everything, if more courts can solve it at all.
  let courtsNeeded: number | null = null;
  if (unscheduled.length && t.courts < MAX_COURTS && !run(MAX_COURTS).unscheduled.length) {
    let low = t.courts + 1;
    let high = MAX_COURTS;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (run(mid).unscheduled.length) low = mid + 1;
      else high = mid;
    }
    courtsNeeded = low;
  }
  return { matches, slots, unscheduled, used, courtsNeeded, tooMany };
}
