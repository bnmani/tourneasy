/**
 * Court bookings, breaks and the order of play, as the organiser enters them. Times are clock
 * times on a tournament day; planDays turns them into the days the planner works with. Used by
 * the real schedule, the expected knockout rounds and the court-hours page, so they agree.
 */
import type { CourtWindow, LeaguesFirst, ScheduleDay, SchedulePhase } from './schedule';

export const BREAK_MODES = ['ALL', 'STAGGERED', 'PLAYER', 'BEFORE_KNOCKOUT'] as const;
export type BreakMode = (typeof BREAK_MODES)[number];
export const LEAGUES_FIRST = ['OFF', 'TOURNAMENT', 'DAY'] as const;

/** These courts are booked from–to on this date ("YYYY-MM-DD", "HH:MM"). */
export type CourtBlock = { date: string; from: string; to: string; courts: number[] };
export type DayBreak = {
  date: string;
  mode: BreakMode;
  minutes: number;
  /** Start of the break; PLAYER: start of the time in which everyone gets one. */
  from: string;
  /** PLAYER: end of that time. */
  until: string;
};
export type CourtPlan = {
  /** Empty: the tournament's own courts and times, the same every day. */
  blocks: CourtBlock[];
  /** At most one per day. */
  breaks: DayBreak[];
  leaguesFirst: (typeof LEAGUES_FIRST)[number];
  /** Category id → the only day it is played on (with DAY). */
  eventDays: Record<string, string>;
};
export const EMPTY_COURT_PLAN: CourtPlan = {
  blocks: [],
  breaks: [],
  leaguesFirst: 'OFF',
  eventDays: {},
};

/** The booking when no blocks are entered. */
export type CourtDefaults = { from: string; to: string; courts: number[] };

export const toMinutes = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const toClock = (minutes: number) => {
  const m = Math.max(0, Math.min(minutes, 24 * 60 - 1));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
/** 6 → courts 1 to 6. */
export const firstCourts = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

export function dayBlocks(plan: CourtPlan, date: string, defaults: CourtDefaults): CourtBlock[] {
  return plan.blocks.length ? plan.blocks.filter((b) => b.date === date) : [{ date, ...defaults }];
}

/** Every court the tournament books, low to high; null without bookings. */
export function bookedCourts(plan: CourtPlan): number[] | null {
  if (!plan.blocks.length) return null;
  return [...new Set(plan.blocks.flatMap((b) => b.courts))].sort((a, b) => a - b);
}

/** Court minutes paid for: courts × time, breaks included. */
export const blockMinutes = (blocks: CourtBlock[]) =>
  blocks.reduce(
    (n, b) => n + b.courts.length * Math.max(0, toMinutes(b.to) - toMinutes(b.from)),
    0,
  );

/** Only what is about these dates: a tournament whose dates moved keeps no old bookings. */
export const planForDates = (plan: CourtPlan, dates: string[]): CourtPlan => ({
  ...plan,
  blocks: plan.blocks.filter((b) => dates.includes(b.date)),
  breaks: plan.breaks.filter((b) => dates.includes(b.date)),
  eventDays: Object.fromEntries(
    Object.entries(plan.eventDays).filter(([, date]) => dates.includes(date)),
  ),
});

/** The same plan with its bookings written out, also when it runs on the defaults. */
export const withBlocks = (
  plan: CourtPlan,
  dates: string[],
  defaults: CourtDefaults,
): CourtPlan => ({ ...plan, blocks: dates.flatMap((d) => dayBlocks(plan, d, defaults)) });

const overlaps = (a: CourtBlock, b: CourtBlock) =>
  a.date === b.date && toMinutes(a.from) < toMinutes(b.to) && toMinutes(b.from) < toMinutes(a.to);

/** Every booking with this many courts more or fewer (never less than one). */
export function changeCourts(plan: CourtPlan, delta: number): CourtPlan {
  const blocks = plan.blocks.map((b) => ({ ...b }));
  for (const [i, b] of blocks.entries()) {
    if (delta < 0) b.courts = b.courts.slice(0, Math.max(1, b.courts.length + delta));
    const taken = new Set(
      blocks.filter((o, j) => j !== i && overlaps(o, b)).flatMap((o) => o.courts),
    );
    const extra: number[] = [];
    for (let c = 1; extra.length < delta; c++)
      if (!b.courts.includes(c) && !taken.has(c)) extra.push(c);
    b.courts = [...b.courts, ...extra].sort((x, y) => x - y);
  }
  return { ...plan, blocks };
}

const lastEnd = (blocks: CourtBlock[], date: string) =>
  Math.max(...blocks.filter((b) => b.date === date).map((b) => toMinutes(b.to)));

/** The last booking of every day this many minutes longer. */
export const extendDays = (plan: CourtPlan, minutes: number): CourtPlan => ({
  ...plan,
  blocks: plan.blocks.map((b) =>
    toMinutes(b.to) === lastEnd(plan.blocks, b.date)
      ? { ...b, to: toClock(toMinutes(b.to) + minutes) }
      : b,
  ),
});

/** Bookings that end when each day needs them to; a break after that has no use any more. */
export function endDaysAt(plan: CourtPlan, until: Record<string, number>): CourtPlan {
  const blocks = plan.blocks.flatMap((b) => {
    const need = until[b.date] ?? 0;
    const to =
      toMinutes(b.to) === lastEnd(plan.blocks, b.date) ? need : Math.min(need, toMinutes(b.to));
    return to > toMinutes(b.from) ? [{ ...b, to: toClock(to) }] : [];
  });
  return {
    ...plan,
    blocks,
    breaks: plan.breaks.filter(
      (p) =>
        p.mode === 'BEFORE_KNOCKOUT' ||
        blocks.some(
          (b) =>
            b.date === p.date &&
            toMinutes(b.from) <= toMinutes(p.from) &&
            toMinutes(p.from) < toMinutes(b.to),
        ),
    ),
  };
}

export type CourtPlanProblem = {
  date: string;
  /** Position in plan.blocks; absent for a problem with the break. */
  block?: number;
  error:
    | 'timeInvalid'
    | 'endBeforeStart'
    | 'courtsMissing'
    | 'courtTwice'
    | 'courtsTooMany'
    | 'breakOutside'
    | 'breakTooLong'
    | 'breakMinutes'
    | 'breakNeedsLeaguesFirst';
};

/** The first thing wrong with what was entered, or null. */
export function courtPlanProblem(
  plan: CourtPlan,
  dates: string[],
  defaults: CourtDefaults,
  maxCourts = 60,
): CourtPlanProblem | null {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  for (const [block, b] of plan.blocks.entries()) {
    const { date } = b;
    if (!dates.includes(date)) continue;
    if (!time.test(b.from) || !time.test(b.to)) return { date, block, error: 'timeInvalid' };
    if (toMinutes(b.to) <= toMinutes(b.from)) return { date, block, error: 'endBeforeStart' };
    if (!b.courts.length) return { date, block, error: 'courtsMissing' };
    if (b.courts.some((c) => c > maxCourts)) return { date, block, error: 'courtsTooMany' };
    const twice = plan.blocks
      .slice(0, block)
      .some((o) => overlaps(o, b) && o.courts.some((c) => b.courts.includes(c)));
    if (twice) return { date, block, error: 'courtTwice' };
  }
  for (const b of plan.breaks) {
    const { date } = b;
    const blocks = dates.includes(date) ? dayBlocks(plan, date, defaults) : [];
    if (!blocks.length) continue;
    if (!(b.minutes >= 5 && b.minutes <= 240)) return { date, error: 'breakMinutes' };
    if (b.mode === 'BEFORE_KNOCKOUT') {
      if (plan.leaguesFirst === 'OFF') return { date, error: 'breakNeedsLeaguesFirst' };
      continue;
    }
    if (!time.test(b.from)) return { date, error: 'timeInvalid' };
    const from = toMinutes(b.from);
    if (b.mode === 'PLAYER') {
      if (!time.test(b.until)) return { date, error: 'timeInvalid' };
      if (toMinutes(b.until) <= from) return { date, error: 'endBeforeStart' };
      if (toMinutes(b.until) - from < b.minutes) return { date, error: 'breakTooLong' };
    }
    if (!blocks.some((x) => toMinutes(x.from) <= from && from < toMinutes(x.to)))
      return { date, error: 'breakOutside' };
  }
  return null;
}

type Span = [number, number];

/** Joins times that touch, so a match may run from one block into the next on the same court. */
function merge(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}
const without = (spans: Span[], [from, to]: Span): Span[] =>
  spans.flatMap(([a, b]): Span[] =>
    to <= a || b <= from
      ? [[a, b]]
      : (
          [
            [a, from],
            [to, b],
          ] as Span[]
        ).filter(([x, y]) => y > x),
  );

/** When each court can be used on a day, in minutes since midnight: bookings minus the break. */
export function courtTimes(
  plan: CourtPlan,
  date: string,
  defaults: CourtDefaults,
): Map<number, Span[]> {
  const blocks = dayBlocks(plan, date, defaults);
  const courts = [...new Set(blocks.flatMap((b) => b.courts))].sort((a, b) => a - b);
  const times = new Map(
    courts.map((c) => [
      c,
      merge(
        blocks
          .filter((b) => b.courts.includes(c))
          .map((b): Span => [toMinutes(b.from), toMinutes(b.to)]),
      ),
    ]),
  );
  const pause = plan.breaks.find((b) => b.date === date);
  if (pause?.mode === 'ALL' || pause?.mode === 'STAGGERED') {
    const from = toMinutes(pause.from);
    // Staggered: the first half of the courts in use stops, then the other half.
    const inUse = courts.filter((c) => times.get(c)!.some(([a, b]) => a <= from && from < b));
    const second = new Set(
      pause.mode === 'STAGGERED' ? inUse.slice(Math.ceil(inUse.length / 2)) : [],
    );
    for (const c of courts) {
      const start = from + (second.has(c) ? pause.minutes : 0);
      times.set(c, without(times.get(c)!, [start, start + pause.minutes]));
    }
  }
  return times;
}

/** The planner's days. `at` makes a moment of a date and clock time, `courtId` a court's id. */
export function planDays(
  plan: CourtPlan,
  dates: string[],
  defaults: CourtDefaults,
  at: (date: string, hhmm: string) => Date,
  courtId: (court: number) => string | undefined,
): (ScheduleDay & { date: string })[] {
  return dates.map((date) => {
    const pause = plan.breaks.find((b) => b.date === date);
    const base = {
      date,
      playerBreak:
        pause?.mode === 'PLAYER'
          ? { start: at(date, pause.from), end: at(date, pause.until), minutes: pause.minutes }
          : null,
      knockoutBreakMinutes: pause?.mode === 'BEFORE_KNOCKOUT' ? pause.minutes : 0,
    };
    if (!plan.blocks.length && (!pause || !['ALL', 'STAGGERED'].includes(pause.mode)))
      return { ...base, start: at(date, defaults.from), end: at(date, defaults.to) };
    const windows: CourtWindow[] = [...courtTimes(plan, date, defaults)].flatMap(([c, spans]) => {
      const court = courtId(c);
      return court
        ? spans.map(([a, b]) => ({
            court,
            start: at(date, toClock(a)),
            end: at(date, toClock(b)),
          }))
        : [];
    });
    // Nothing booked on this day: a day without length, so nothing is planned.
    if (!windows.length) {
      const start = at(date, defaults.from);
      return { ...base, start, end: start, windows };
    }
    return {
      ...base,
      start: new Date(Math.min(...windows.map((w) => w.start.getTime()))),
      end: new Date(Math.max(...windows.map((w) => w.end.getTime()))),
      windows,
    };
  });
}

/** Planned matches outside the booked times, or in a break when courts stop. */
export function outsideBooking(
  slots: { matchId: string; court: string; start: Date; end: Date }[],
  days: ScheduleDay[],
): string[] {
  const windows = days.flatMap((d) => d.windows ?? []);
  if (!days.some((d) => d.windows)) return [];
  return slots
    .filter(
      (s) =>
        !windows.some((w) => w.court === s.court && w.start <= s.start && s.end <= w.end) &&
        // A day that has no windows of its own runs on the tournament's times.
        !days.some((d) => !d.windows && d.start <= s.start && s.end <= d.end),
    )
    .map((s) => s.matchId);
}

export type OrderProblem = 'knockoutEarly' | 'wrongDay' | 'noBreak';

/**
 * Planned matches that no longer follow the order of play: a knockout before the leagues (and
 * the pause after them) are done, a category on another day than its own, or a match that
 * leaves one of its players without the free time of that day. Same rules as proposeSchedule.
 */
export function outOfOrder(
  slots: {
    matchId: string;
    /** The day it is planned on, and the day its category has to be played on, if any. */
    date: string;
    eventDate: string | null;
    start: Date;
    end: Date;
    players: string[];
    phase: SchedulePhase;
  }[],
  days: ScheduleDay[],
  leaguesFirst: LeaguesFirst | null,
): Map<string, OrderProblem> {
  const out = new Map<string, OrderProblem>();
  const dayOf = new Map(days.map((d) => [d.date, d]));
  const leagues = slots.filter((s) => s.phase === 'LEAGUE');
  for (const s of slots) {
    const day = dayOf.get(s.date);
    if (leaguesFirst === 'DAY' && s.eventDate && s.eventDate !== s.date)
      out.set(s.matchId, 'wrongDay');
    else if (
      leaguesFirst &&
      s.phase === 'KNOCKOUT' &&
      leagues.some(
        (l) =>
          (leaguesFirst === 'TOURNAMENT' || l.date <= s.date) &&
          l.end.getTime() + (l.date === s.date ? (day?.knockoutBreakMinutes ?? 0) * 60_000 : 0) >
            s.start.getTime(),
      )
    )
      out.set(s.matchId, 'knockoutEarly');
  }
  for (const day of days) {
    const b = day.playerBreak;
    if (!b) continue;
    const inBreak = slots
      .filter((s) => s.start < b.end && s.end > b.start)
      .sort((x, y) => x.start.getTime() - y.start.getTime());
    for (const player of new Set(inBreak.flatMap((s) => s.players))) {
      const mine = inBreak.filter((s) => s.players.includes(player));
      let from = b.start.getTime();
      let longest = 0;
      for (const s of mine) {
        longest = Math.max(longest, s.start.getTime() - from);
        from = Math.max(from, s.end.getTime());
      }
      longest = Math.max(longest, b.end.getTime() - from);
      if (longest < b.minutes * 60_000)
        for (const s of mine) if (!out.has(s.matchId)) out.set(s.matchId, 'noBreak');
    }
  }
  return out;
}
