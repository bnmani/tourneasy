/**
 * Court-hours estimate: how long to book the hall before there are any entries. Builds the
 * matches each category's format would give and plans them with the site's own scheduler.
 * With the real entries of a tournament, someone in several categories is one player here too.
 */
import {
  bookedCourts,
  blockMinutes,
  changeCourts,
  EMPTY_COURT_PLAN,
  endDaysAt,
  extendDays,
  firstCourts,
  planDays,
  planForDates,
  toClock,
  toMinutes,
  withBlocks,
  type CourtBlock,
  type CourtPlan,
} from './court-plan';
import {
  bracketOrder,
  distributeGroups,
  doubleKnockoutPlan,
  hybridRounds,
  knockoutPlan,
  nextPowerOfTwo,
  roundRobinRounds,
  seededRng,
  type MatchPlan,
} from './draws';
import {
  defaultRestMinutes,
  isKnockoutMatch,
  proposeSchedule,
  slotMinutes,
  type ScheduleMatch,
} from './schedule';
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
  /** Key in CourtPlan.eventDays. */
  id?: string;
  /** The players of each entry so far; entries beyond these are made up. */
  teams?: string[][];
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
  /** The tournament's days ("YYYY-MM-DD"); made-up ones without. */
  dates?: string[];
  /** Bookings, breaks and order of play; bookings replace `courts` and the day times. */
  plan?: CourtPlan;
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
  const teams = new Map(c.teams?.map((players, i) => [`${prefix}t${i}`, players]));
  const date = t.plan?.leaguesFirst === 'DAY' ? t.plan.eventDays[c.id ?? ''] : undefined;

  const add = (
    position: MatchPosition,
    number: number,
    players: string[],
    feeders: string[],
  ): string => {
    const id = `${prefix}m${out.length + 1}`;
    const { bestOf } = rulesForMatch(c, position);
    const knockout = isKnockoutMatch(position);
    out.push({
      id,
      category: index,
      eventOrder: index,
      bracket: position.bracket as ScheduleMatch['bracket'],
      round: position.round,
      number,
      players: players.flatMap((p) => teams.get(p) ?? [p]),
      feeders,
      restMinutes,
      minutes: slotMinutes(bestOf, t),
      phase: knockout ? 'KNOCKOUT' : 'LEAGUE',
      date,
      bestOf,
      knockout,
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
  } else {
    // Hybrid: random opponents, then the knockout.
    const rounds = hybridRounds(
      candidates(c.entries, prefix),
      c.matchesPerEntry,
      seededRng(index + 1),
    );
    knockoutAfter(roundRobin(rounds, c.entries));
  }
  return out;
}

/** What the matches need, apart from the bookings: worked out once per estimate. */
function trial(t: EstimateSettings, categories: EstimateCategory[]) {
  const dates =
    t.dates ??
    Array.from({ length: t.days }, (_, d) =>
      new Date(Date.UTC(2000, 0, 1 + d)).toISOString().slice(0, 10),
    );
  const plan = planForDates(t.plan ?? EMPTY_COURT_PLAN, dates);
  const matches = categories.flatMap((c, i) =>
    categoryProblem(c) ? [] : categoryMatches(c, i, { ...t, plan }),
  );
  const defaults = { from: t.dayStartTime, to: t.dayEndTime, courts: firstCourts(t.courts) };
  const run = (p: CourtPlan) => {
    // A plain clock on these dates: only the times of day matter.
    const days = planDays(p, dates, defaults, (d, hhmm) => new Date(`${d}T${hhmm}:00Z`), String);
    const planned = proposeSchedule({
      matches,
      courts: (bookedCourts(p) ?? defaults.courts).map(String),
      days,
      leaguesFirst: p.leaguesFirst === 'OFF' ? null : p.leaguesFirst,
    });
    const used = days.map((day, index) => {
      const mine = planned.slots.filter((s) => s.start >= day.start && s.start < day.end);
      const play = mine.length
        ? (Math.max(...mine.map((s) => s.end.getTime())) - day.start.getTime()) / 60_000
        : 0;
      return {
        day: index,
        date: day.date,
        start: day.start,
        end: day.end,
        windows: day.windows,
        play,
        book: Math.ceil((play * (1 + t.margin / 100)) / 30) * 30,
      };
    });
    return { ...planned, used };
  };
  /** The same bookings, ending when the last match plus the margin is done. */
  const needed = (p: CourtPlan, used: ReturnType<typeof run>['used']) =>
    endDaysAt(
      p,
      Object.fromEntries(
        used
          .filter((d) => d.play > 0)
          .map((d) => [
            d.date,
            Math.min(24 * 60 - 1, d.start.getUTCHours() * 60 + d.start.getUTCMinutes() + d.book),
          ]),
      ),
    );
  /** The smallest number in low..high that fits, if the highest does. */
  const smallest = (low: number, high: number, fits: (n: number) => boolean) => {
    if (low > high || !fits(high)) return null;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (fits(mid)) high = mid;
      else low = mid + 1;
    }
    return low;
  };
  const booked = withBlocks(plan, dates, defaults);
  /** The bookings with every day's end moved until all matches fit; null when they never do. */
  const longer = (p: CourtPlan) => {
    const latest = Math.max(0, ...p.blocks.map((b) => toMinutes(b.to)));
    const steps = smallest(
      1,
      Math.floor((24 * 60 - 1 - latest) / 30),
      (n) => !run(extendDays(p, n * 30)).unscheduled.length,
    );
    return steps ? extendDays(p, steps * 30) : null;
  };
  return { dates, plan, matches, defaults, booked, run, needed, smallest, longer };
}

export type BookingStatus = 'FITS' | 'TIGHT' | 'TOO_MUCH' | 'TOO_LITTLE';

export function estimateCourtHours(t: EstimateSettings, categories: EstimateCategory[]) {
  const { plan, matches, defaults, booked, run, needed, smallest, longer } = trial(t, categories);
  const tooMany = matches.length > ESTIMATE_MATCH_LIMIT;
  const { slots, unscheduled, used } = tooMany
    ? { slots: [], unscheduled: [], used: [] }
    : run(plan);
  const count = plan.blocks.length ? bookedCourts(plan)!.length : t.courts;
  // The fewest extra courts that would fit everything, if more courts can solve it at all.
  const extraCourts = unscheduled.length
    ? smallest(1, MAX_COURTS - count, (n) => !run(changeCourts(booked, n)).unscheduled.length)
    : null;
  const need = needed(booked, used);

  // What the breaks cost: the same plan without them.
  let breakCost: { minutes: number; matches: number } | null = null;
  if (plan.breaks.length && !tooMany) {
    const without = run({ ...plan, breaks: [] });
    const play = (list: typeof used) => list.reduce((n, d) => n + d.play, 0);
    breakCost = {
      minutes: Math.max(0, play(used) - play(without.used)),
      matches: Math.max(0, unscheduled.length - without.unscheduled.length),
    };
  }

  const blocks = booked.blocks.map((block) => {
    const day = used.find((d) => d.date === block.date);
    const until = day?.play
      ? toMinutes(toClock(day.start.getUTCHours() * 60 + day.start.getUTCMinutes() + day.book))
      : 0;
    const from = Math.max(until, toMinutes(block.from));
    // Under half an hour is not worth a call to the hall.
    return { block, releaseFrom: toMinutes(block.to) - from >= 30 ? toClock(from) : null };
  });
  const tight = used.some((d) => d.play > 0 && d.start.getTime() + d.book * 60_000 > +d.end);
  const status: BookingStatus = unscheduled.length
    ? 'TOO_LITTLE'
    : tight
      ? 'TIGHT'
      : blocks.some((b) => b.releaseFrom)
        ? 'TOO_MUCH'
        : 'FITS';
  return {
    matches,
    slots,
    unscheduled,
    used,
    tooMany,
    courts: bookedCourts(plan) ?? defaults.courts,
    courtsNeeded: extraCourts && count + extraCourts,
    extraCourts,
    breakCost,
    check: {
      status,
      blocks,
      bookedMinutes: blockMinutes(booked.blocks),
      /** The bookings as needed: until the last match plus the margin. */
      need: need.blocks,
      neededMinutes: blockMinutes(need.blocks),
      /** Too little: the same courts, but booked until everything fits. */
      longer: unscheduled.length ? (longer(booked)?.blocks ?? null) : null,
    },
  };
}

export type BookingOption = {
  /** Courts more or fewer than now, in every booking. */
  delta: number;
  plan: CourtPlan;
  blocks: CourtBlock[];
  courtMinutes: number;
};

/** Other ways to book the same tournament: fewer or more courts, each until it all fits. */
export function bookingOptions(
  t: EstimateSettings,
  categories: EstimateCategory[],
  maxCourts = MAX_COURTS,
): BookingOption[] {
  const { booked, matches, run, needed, longer } = trial(t, categories);
  if (!matches.length || matches.length > ESTIMATE_MATCH_LIMIT || !booked.blocks.length) return [];
  const fewest = Math.min(...booked.blocks.map((b) => b.courts.length));
  return [-2, -1, 0, 1, 2].flatMap((delta) => {
    if (fewest + delta < 1) return [];
    const changed = changeCourts(booked, delta);
    if (changed.blocks.some((b) => b.courts.some((c) => c > maxCourts))) return [];
    let plan = changed;
    let result = run(plan);
    if (result.unscheduled.length) {
      const more = longer(changed);
      if (!more) return [];
      plan = more;
      result = run(plan);
    }
    plan = needed(plan, result.used);
    return [{ delta, plan, blocks: plan.blocks, courtMinutes: blockMinutes(plan.blocks) }];
  });
}
