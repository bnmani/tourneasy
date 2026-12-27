import { describe, expect, it } from 'vitest';
import {
  blockMinutes,
  changeCourts,
  courtPlanProblem,
  courtTimes,
  EMPTY_COURT_PLAN,
  firstCourts,
  outOfOrder,
  outsideBooking,
  planDays,
  type CourtBlock,
  type CourtPlan,
  type DayBreak,
} from './court-plan';
import { bookingOptions, estimateCourtHours, type EstimateCategory } from './court-hours';
import { proposeSchedule, type ScheduleMatch } from './schedule';

const D1 = '2027-03-13';
const D2 = '2027-03-14';
const defaults = { from: '09:00', to: '18:00', courts: firstCourts(4) };
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00Z`);
const block = (from: string, to: string, courts: number, date = D1): CourtBlock => ({
  date,
  from,
  to,
  courts: firstCourts(courts),
});
const plan = (o: Partial<CourtPlan>): CourtPlan => ({ ...EMPTY_COURT_PLAN, ...o });
const pause = (o: Partial<DayBreak>): DayBreak => ({
  date: D1,
  mode: 'ALL',
  minutes: 30,
  from: '12:00',
  until: '14:00',
  ...o,
});
const match = (n: number, o: Partial<ScheduleMatch> = {}): ScheduleMatch => ({
  id: `m${n}`,
  eventOrder: 0,
  bracket: 'W',
  round: 1,
  number: n,
  players: [`a${n}`, `b${n}`],
  feeders: [],
  restMinutes: 0,
  minutes: 30,
  phase: 'LEAGUE',
  ...o,
});
const matches = (count: number, o: Partial<ScheduleMatch> = {}) =>
  Array.from({ length: count }, (_, i) => match(i + 1, o));
const propose = (p: CourtPlan, list: ScheduleMatch[], dates = [D1], courts = 9) =>
  proposeSchedule({
    matches: list,
    courts: firstCourts(courts).map(String),
    days: planDays(p, dates, defaults, at, String),
    leaguesFirst: p.leaguesFirst === 'OFF' ? null : p.leaguesFirst,
  });
const hhmm = (d: Date) => d.toISOString().slice(11, 16);

/** The example: the full hall (9 courts) for 6 hours, then 6 courts for 3 hours. */
const hall = plan({ blocks: [block('09:00', '15:00', 9), block('15:00', '18:00', 6)] });

describe('court bookings', () => {
  it('adds up the court hours of the bookings', () => {
    expect(blockMinutes(hall.blocks) / 60).toBe(72);
  });

  it('plans only inside the bookings, never past the end of a court', () => {
    // 50-minute matches: a match on court 7–9 that would end after 15:00 must not start.
    const { slots, unscheduled } = propose(hall, matches(200, { minutes: 50 }));
    expect(unscheduled.length).toBeGreaterThan(0);
    const late = slots.filter((s) => Number(s.court) > 6);
    expect(late.length).toBe(3 * 7);
    expect(late.every((s) => hhmm(s.end) <= '15:00')).toBe(true);
    // Courts 1–6 run on without a break at 15:00.
    expect(slots.some((s) => hhmm(s.start) < '15:00' && hhmm(s.end) > '15:00')).toBe(true);
    expect(slots.every((s) => hhmm(s.end) <= '18:00')).toBe(true);
  });

  it('plans nothing in a gap or on a day without a booking', () => {
    const p = plan({ blocks: [block('09:00', '10:00', 1), block('13:00', '14:00', 1)] });
    const { slots } = propose(p, matches(9), [D1, D2]);
    expect(slots.map((s) => hhmm(s.start))).toEqual(['09:00', '09:30', '13:00', '13:30']);
  });

  it('refuses the same court twice, a wrong end time and too many courts', () => {
    const problem = (blocks: CourtBlock[], max?: number) =>
      courtPlanProblem(plan({ blocks }), [D1, D2], defaults, max)?.error ?? null;
    expect(problem(hall.blocks)).toBeNull();
    expect(problem([...hall.blocks].reverse())).toBeNull();
    expect(problem([block('09:00', '15:00', 9), block('14:30', '18:00', 6)])).toBe('courtTwice');
    expect(problem([block('09:00', '15:00', 9), block('14:30', '18:00', 6, D2)])).toBeNull();
    expect(problem([block('15:00', '09:00', 9)])).toBe('endBeforeStart');
    expect(problem([block('09:00', '15:00', 0)])).toBe('courtsMissing');
    expect(problem(hall.blocks, 8)).toBe('courtsTooMany');
  });

  it('adds free courts to overlapping bookings', () => {
    const p = plan({
      blocks: [block('09:00', '18:00', 2), { ...block('09:00', '12:00', 0), courts: [3] }],
    });
    const more = changeCourts(p, 1);
    expect(more.blocks.map((b) => b.courts)).toEqual([
      [1, 2, 4],
      [3, 5],
    ]);
    expect(courtPlanProblem(more, [D1], defaults)).toBeNull();
  });

  it('finds planned matches outside a new booking', () => {
    const days = planDays(hall, [D1], defaults, at, String);
    const slot = (matchId: string, court: string, from: string, to: string) => ({
      matchId,
      court,
      start: at(D1, from),
      end: at(D1, to),
    });
    const slots = [
      slot('in', '6', '14:45', '15:15'),
      slot('late', '7', '14:45', '15:15'),
      slot('court', '10', '10:00', '10:30'),
    ];
    expect(outsideBooking(slots, days)).toEqual(['late', 'court']);
    expect(outsideBooking(slots, planDays(EMPTY_COURT_PLAN, [D1], defaults, at, String))).toEqual(
      [],
    );
  });
});

describe('breaks', () => {
  it('stops every court, or half the courts after the other half', () => {
    const all = courtTimes(plan({ breaks: [pause({})] }), D1, defaults);
    expect([...all.values()]).toEqual(
      Array.from({ length: 4 }, () => [
        [540, 720],
        [750, 1080],
      ]),
    );
    const staggered = courtTimes(plan({ breaks: [pause({ mode: 'STAGGERED' })] }), D1, defaults);
    expect(staggered.get(2)).toEqual([
      [540, 720],
      [750, 1080],
    ]);
    expect(staggered.get(3)).toEqual([
      [540, 750],
      [780, 1080],
    ]);
  });

  it('gives every player free time inside the window', () => {
    // Two courts, four players who could play non-stop all day.
    const players = ['a', 'b', 'c', 'd'];
    const list = matches(24).map((m, i) => ({
      ...m,
      players: i % 2 ? players.slice(2) : players.slice(0, 2),
    }));
    const longest = (p: CourtPlan) => {
      const { slots } = propose(p, list, [D1], 2);
      return players.map((name) => {
        const mine = slots
          .filter((s) => list.find((m) => m.id === s.matchId)!.players.includes(name))
          .sort((x, y) => x.start.getTime() - y.start.getTime());
        let from = at(D1, '12:00').getTime();
        let best = 0;
        for (const s of mine) {
          if (s.end.getTime() <= from) continue;
          best = Math.max(best, Math.min(s.start.getTime(), +at(D1, '14:00')) - from);
          from = Math.max(from, s.end.getTime());
        }
        return Math.max(best, +at(D1, '14:00') - from) / 60_000;
      });
    };
    expect(Math.min(...longest(EMPTY_COURT_PLAN))).toBeLessThan(30);
    expect(
      Math.min(...longest(plan({ breaks: [pause({ mode: 'PLAYER' })] }))),
    ).toBeGreaterThanOrEqual(30);
  });

  it('checks what was entered', () => {
    const problem = (b: Partial<DayBreak>, o: Partial<CourtPlan> = {}) =>
      courtPlanProblem(plan({ breaks: [pause(b)], ...o }), [D1], defaults)?.error ?? null;
    expect(problem({})).toBeNull();
    expect(problem({ from: '19:00' })).toBe('breakOutside');
    expect(problem({ mode: 'PLAYER', until: '12:15' })).toBe('breakTooLong');
    expect(problem({ mode: 'BEFORE_KNOCKOUT' })).toBe('breakNeedsLeaguesFirst');
    expect(problem({ mode: 'BEFORE_KNOCKOUT' }, { leaguesFirst: 'TOURNAMENT' })).toBeNull();
  });
});

describe('all leagues before any knockout', () => {
  // Category A: a short league, then a final. Category B: a long league on the same court count.
  const a = [
    match(1),
    match(2, { id: 'fa', phase: 'KNOCKOUT', round: 2, players: [], feeders: ['m1'] }),
  ];
  const b = Array.from({ length: 6 }, (_, i) => match(10 + i, { eventOrder: 1 }));

  it('waits for every category, plus the break in between', () => {
    const start = (o: Partial<CourtPlan>) =>
      hhmm(propose(plan(o), [...a, ...b], [D1], 1).slots.find((s) => s.matchId === 'fa')!.start);
    expect(start({ leaguesFirst: 'TOURNAMENT' })).toBe('12:30');
    expect(
      start({
        leaguesFirst: 'TOURNAMENT',
        breaks: [pause({ mode: 'BEFORE_KNOCKOUT', minutes: 45 })],
      }),
    ).toBe('13:15');
    // Off: with two courts, the final of A does not wait for B.
    const off = propose(EMPTY_COURT_PLAN, [...a, ...b], [D1], 2).slots;
    expect(hhmm(off.find((s) => s.matchId === 'fa')!.start) < '11:00').toBe(true);
  });

  it('per day: each day has its own leagues and knockouts', () => {
    const dayA = a.map((m) => ({ ...m, date: D1 }));
    const dayB = b.map((m) => ({ ...m, date: D2 }));
    const { slots, unscheduled } = propose(
      plan({ leaguesFirst: 'DAY' }),
      [...dayA, ...dayB],
      [D1, D2],
      1,
    );
    expect(unscheduled).toEqual([]);
    expect(slots.find((s) => s.matchId === 'fa')!.start).toEqual(at(D1, '09:30'));
    expect(slots.find((s) => s.matchId === 'm10')!.start).toEqual(at(D2, '09:00'));
  });
});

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
const settings = {
  courts: 4,
  days: 1,
  dates: [D1],
  dayStartTime: '09:00',
  dayEndTime: '18:00',
  matchMinutes: 30,
  singleGameMinutes: 15,
  restMinutes: 20,
  margin: 10,
};

describe('booking check in the court-hours estimate', () => {
  it('says what to release, and that the booking it leaves fits', () => {
    const r = estimateCourtHours({ ...settings, plan: hall }, [category(), category()]);
    expect(r.check.status).toBe('TOO_MUCH');
    expect(r.check.bookedMinutes).toBe(72 * 60);
    expect(r.check.neededMinutes).toBeLessThan(r.check.bookedMinutes);
    const again = estimateCourtHours({ ...settings, plan: { ...hall, blocks: r.check.need } }, [
      category(),
      category(),
    ]);
    expect(again.check.status).toBe('FITS');
  });

  it('says how many matches do not fit, and until when to book', () => {
    const p = plan({ blocks: [block('09:00', '12:00', 3)] });
    const r = estimateCourtHours({ ...settings, plan: p }, [category(), category()]);
    expect(r.check.status).toBe('TOO_LITTLE');
    expect(r.unscheduled.length).toBeGreaterThan(0);
    const longer = estimateCourtHours({ ...settings, plan: { ...p, blocks: r.check.longer! } }, [
      category(),
      category(),
    ]);
    expect(longer.unscheduled).toEqual([]);
  });

  it('compares bookings that all fit', () => {
    const cats = [category(), category()];
    const options = bookingOptions({ ...settings, plan: hall }, cats, 10);
    expect(options.map((o) => o.delta)).toEqual([-2, -1, 0, 1]);
    for (const o of options)
      expect(estimateCourtHours({ ...settings, plan: o.plan }, cats).unscheduled).toEqual([]);
  });

  it('shows what a break costs', () => {
    const p = plan({ blocks: hall.blocks, breaks: [pause({ from: '10:00', minutes: 45 })] });
    const r = estimateCourtHours({ ...settings, plan: p }, [category(), category()]);
    expect(r.breakCost!.minutes).toBeGreaterThan(0);
    expect(r.breakCost!.matches).toBe(0);
  });

  it('never has one player on two courts when they play in two categories', () => {
    // The same 8 players in both categories.
    const teams = Array.from({ length: 8 }, (_, i) => [`p${i}`]);
    const c = category({ drawType: 'ROUND_ROBIN', entries: 8, teams });
    const r = estimateCourtHours({ ...settings, courts: 8, dayEndTime: '23:30' }, [c, c]);
    expect(r.unscheduled).toEqual([]);
    const of = new Map(r.matches.map((m) => [m.id, m.players]));
    const clash = r.slots.some((x) =>
      r.slots.some(
        (y) =>
          x !== y &&
          x.start.getTime() < y.end.getTime() + 20 * 60_000 &&
          y.start.getTime() < x.end.getTime() + 20 * 60_000 &&
          of.get(x.matchId)!.some((p) => of.get(y.matchId)!.includes(p)),
      ),
    );
    expect(clash).toBe(false);
    const apart = estimateCourtHours({ ...settings, courts: 8 }, [
      { ...c, teams: undefined },
      { ...c, teams: undefined },
    ]);
    expect(r.used[0]!.play).toBeGreaterThan(apart.used[0]!.play);
  });
});

describe('outOfOrder', () => {
  const at = (day: number, hhmm: string) => new Date(`2027-03-${day}T${hhmm}:00Z`);
  const slot = (
    matchId: string,
    phase: 'LEAGUE' | 'KNOCKOUT',
    day: number,
    from: string,
    to: string,
    players: string[] = [],
    eventDate: string | null = null,
  ) => ({
    matchId,
    phase,
    players,
    eventDate,
    date: `2027-03-${day}`,
    start: at(day, from),
    end: at(day, to),
  });
  const day = (d: number, extra = {}) => ({
    date: `2027-03-${d}`,
    start: at(d, '09:00'),
    end: at(d, '18:00'),
    ...extra,
  });

  it('finds knockouts before the leagues, for the tournament or per day', () => {
    const slots = [
      slot('l1', 'LEAGUE', 13, '09:00', '10:00'),
      slot('k1', 'KNOCKOUT', 13, '10:00', '11:00'),
      slot('l2', 'LEAGUE', 14, '09:00', '10:00'),
      slot('k2', 'KNOCKOUT', 14, '10:00', '11:00'),
    ];
    const days = [day(13), day(14)];
    expect([...outOfOrder(slots, days, null)]).toEqual([]);
    expect([...outOfOrder(slots, days, 'TOURNAMENT')]).toEqual([['k1', 'knockoutEarly']]);
    expect([...outOfOrder(slots, days, 'DAY')]).toEqual([]);
    const paused = [day(13), day(14, { knockoutBreakMinutes: 30 })];
    expect([...outOfOrder(slots, paused, 'DAY')]).toEqual([['k2', 'knockoutEarly']]);
  });

  it('finds a category on another day, and a player without a break', () => {
    const wrong = [slot('a', 'LEAGUE', 13, '09:00', '10:00', [], '2027-03-14')];
    expect([...outOfOrder(wrong, [day(13)], 'DAY')]).toEqual([['a', 'wrongDay']]);
    const busy = [
      slot('b', 'LEAGUE', 13, '12:00', '12:40', ['p', 'q']),
      slot('c', 'LEAGUE', 13, '13:00', '13:40', ['p']),
    ];
    const playerBreak = { start: at(13, '12:00'), end: at(13, '14:00'), minutes: 30 };
    expect([...outOfOrder(busy, [day(13, { playerBreak })], null).keys()]).toEqual(['b', 'c']);
    expect(
      outOfOrder(busy, [day(13, { playerBreak: { ...playerBreak, minutes: 20 } })], null).size,
    ).toBe(0);
  });
});
