/**
 * Schedule proposal (Phase 6b, D56). Greedy list scheduling over fixed time slots: at every
 * slot start, each free court gets the most urgent match that is ready — its feeder matches
 * have finished (plus rest) and none of its known players is still playing or resting.
 * Urgency: earlier rounds first, losers-bracket rounds between the winners rounds, the final
 * last; then the category order and the match number. Matches already on court or played
 * stay where they are and count as occupied time. Each match takes its own length: a one-game
 * match a short slot, best of 3 the normal one (slotMinutes); the grid steps by the shortest.
 * A day can have booked times per court, a break for every player, and knockouts that wait for
 * the leagues (court-plan.ts makes those from what the organiser entered).
 */

/** League: groups, round robin and hybrid rounds. Knockout: every elimination match. */
export type SchedulePhase = 'LEAGUE' | 'KNOCKOUT';

/** Whether a match belongs to a knockout: the stage after groups, or a knockout category. */
export const isKnockoutMatch = (d: { stage: string; type: string }) =>
  d.stage === 'KNOCKOUT' || d.type === 'KNOCKOUT' || d.type === 'DOUBLE_KNOCKOUT';

export type ScheduleMatch = {
  id: string;
  /** Category order on the tournament (smaller first). */
  eventOrder: number;
  bracket: 'W' | 'L' | 'F';
  round: number;
  number: number;
  /** Player ids known now (both sides); later knockout rounds may have none yet. */
  players: string[];
  /** Matches whose winner (or loser) plays in this one. */
  feeders: string[];
  /** Minimum rest before this match for its players, in minutes. */
  restMinutes: number;
  /** Length of this match's slot in minutes (see slotMinutes). */
  minutes: number;
  phase?: SchedulePhase;
  /** Only played on this day (ScheduleDay.date). */
  date?: string | null;
};

export type FixedSlot = {
  matchId: string;
  court: string;
  start: Date;
  end: Date;
  players: string[];
  phase?: SchedulePhase;
};
export type PlannedSlot = { matchId: string; court: string; start: Date; end: Date };
export type CourtWindow = { court: string; start: Date; end: Date };
export type ScheduleDay = {
  start: Date;
  end: Date;
  date?: string;
  /** When each court can be used; without it, every court from start to end. */
  windows?: CourtWindow[];
  /** Every player gets this many free minutes somewhere between start and end. */
  playerBreak?: { start: Date; end: Date; minutes: number } | null;
  /** Pause between the last league match and the first knockout match of this day. */
  knockoutBreakMinutes?: number;
};
/** TOURNAMENT: no knockout before every league is done. DAY: the same, for each day's leagues. */
export type LeaguesFirst = 'TOURNAMENT' | 'DAY';

const urgency = (m: ScheduleMatch) =>
  m.bracket === 'F' ? 1000 : m.bracket === 'L' ? (m.round + 1) / 2 + 0.5 : m.round;

export function proposeSchedule(input: {
  matches: ScheduleMatch[];
  courts: string[];
  days: ScheduleDay[];
  fixed?: FixedSlot[];
  leaguesFirst?: LeaguesFirst | null;
}): { slots: PlannedSlot[]; unscheduled: string[] } {
  const minutes = input.matches.map((m) => m.minutes);
  // Step through the day by the greatest common divisor, so 15- and 30-minute slots line up.
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  // Booked times and breaks can start between two slots: the grid lines up with those too.
  const offsets = input.days.flatMap((d) => [
    ...(d.windows ?? []).map((w) => Math.abs(w.start.getTime() - d.start.getTime()) / 60_000),
    ...(input.leaguesFirst ? [d.knockoutBreakMinutes ?? 0] : []),
  ]);
  const stepMs = Math.max(5, [...minutes, ...offsets].reduce(gcd, minutes[0] ?? 30)) * 60_000;
  const perDay = input.leaguesFirst === 'DAY';
  const fixed = input.fixed ?? [];
  const courtFree = new Map(input.courts.map((c) => [c, 0]));
  const playerFree = new Map<string, number>(); // end of last match (rest added per match)
  const matchEnd = new Map<string, number>();
  for (const f of fixed) matchEnd.set(f.matchId, f.end.getTime());
  const occupy = (list: FixedSlot[]) => {
    for (const f of list) {
      courtFree.set(f.court, Math.max(courtFree.get(f.court) ?? 0, f.end.getTime()));
      for (const p of f.players)
        playerFree.set(p, Math.max(playerFree.get(p) ?? 0, f.end.getTime()));
    }
  };
  // Day by day, a match already planned on a later day does not keep its court busy today.
  if (!perDay) occupy(fixed);
  // A fixed slot later in the day also blocks its court from that start.
  const busy = fixed.map((f) => ({
    court: f.court,
    start: f.start.getTime(),
    end: f.end.getTime(),
  }));
  const overlapsFixed = (court: string, start: number, end: number) =>
    busy.some((b) => b.court === court && start < b.end && b.start < end);

  const pending = [...input.matches]
    .filter((m) => !matchEnd.has(m.id))
    .sort((a, b) => urgency(a) - urgency(b) || a.eventOrder - b.eventOrder || a.number - b.number);
  const slots: PlannedSlot[] = [];

  const leagueTimes = fixed
    .filter((f) => f.phase === 'LEAGUE')
    .map((f) => ({ start: f.start.getTime(), end: f.end.getTime() }));
  /** Knockouts wait until the leagues are done, plus the pause between the two. */
  const knockoutMayStart = (t: number, day: ScheduleDay) => {
    if (!input.leaguesFirst) return true;
    if (
      pending.some(
        (m) => m.phase === 'LEAGUE' && (!perDay || !m.date || !day.date || m.date === day.date),
      )
    )
      return false;
    const dayStart = day.start.getTime();
    return leagueTimes.every(
      (l) =>
        (perDay && l.start >= day.end.getTime()) ||
        l.end + (l.end > dayStart ? (day.knockoutBreakMinutes ?? 0) * 60_000 : 0) <= t,
    );
  };

  // A break for every player: who may play in a match, and when each of them is busy. The
  // players of a later knockout round are not known yet, so everyone who can reach it counts.
  const withBreaks = input.days.some((d) => d.playerBreak);
  const byId = new Map(input.matches.map((m) => [m.id, m]));
  const fixedPlayers = new Map(fixed.map((f) => [f.matchId, f.players]));
  const reach = new Map<string, Set<string>>();
  const mayPlay = (id: string): Set<string> => {
    const known = reach.get(id);
    if (known) return known;
    const m = byId.get(id);
    const out = new Set(m ? m.players : fixedPlayers.get(id));
    reach.set(id, out);
    for (const f of m?.feeders ?? []) for (const p of mayPlay(f)) out.add(p);
    return out;
  };
  const playing = new Map<string, [number, number][]>();
  const note = (players: Iterable<string>, start: number, end: number) => {
    for (const p of players) playing.set(p, [...(playing.get(p) ?? []), [start, end]]);
  };
  if (withBreaks) for (const f of fixed) note(f.players, f.start.getTime(), f.end.getTime());
  const keepsBreaks = (m: ScheduleMatch, start: number, end: number, day: ScheduleDay) => {
    const b = day.playerBreak;
    if (!b || start >= b.end.getTime() || end <= b.start.getTime()) return true;
    const hasGap = (times: [number, number][]) => {
      let from = b.start.getTime();
      for (const [s, e] of [...times].sort((x, y) => x[0] - y[0])) {
        if (Math.min(s, b.end.getTime()) - from >= b.minutes * 60_000) return true;
        from = Math.max(from, e);
      }
      return b.end.getTime() - from >= b.minutes * 60_000;
    };
    return [...mayPlay(m.id)].every((p) => {
      const times = playing.get(p) ?? [];
      return hasGap([...times, [start, end]]) || !hasGap(times);
    });
  };

  for (const day of input.days) {
    if (perDay) occupy(fixed.filter((f) => f.start < day.end));
    const open = (court: string, start: number, end: number) =>
      day.windows
        ? day.windows.some(
            (w) => w.court === court && w.start.getTime() <= start && end <= w.end.getTime(),
          )
        : end <= day.end.getTime();
    for (let t = day.start.getTime(); t < day.end.getTime() && pending.length; t += stepMs) {
      for (const court of input.courts) {
        if ((courtFree.get(court) ?? 0) > t) continue;
        const rest = (m: ScheduleMatch) => m.restMinutes * 60_000;
        const length = (m: ScheduleMatch) => m.minutes * 60_000;
        const knockouts = knockoutMayStart(t, day);
        const index = pending.findIndex(
          (m) =>
            open(court, t, t + length(m)) &&
            (knockouts || m.phase !== 'KNOCKOUT') &&
            (!m.date || !day.date || m.date === day.date) &&
            !overlapsFixed(court, t, t + length(m)) &&
            m.feeders.every((f) => matchEnd.has(f) && matchEnd.get(f)! + rest(m) <= t) &&
            m.players.every(
              (p) => (playerFree.get(p) ?? 0) + (playerFree.has(p) ? rest(m) : 0) <= t,
            ) &&
            keepsBreaks(m, t, t + length(m), day),
        );
        if (index < 0) continue;
        const [m] = pending.splice(index, 1);
        const end = t + length(m!);
        slots.push({ matchId: m!.id, court, start: new Date(t), end: new Date(end) });
        courtFree.set(court, end);
        matchEnd.set(m!.id, end);
        for (const p of m!.players) playerFree.set(p, end);
        if (m!.phase === 'LEAGUE') leagueTimes.push({ start: t, end });
        if (withBreaks) note(mayPlay(m!.id), t, end);
      }
    }
  }
  return { slots, unscheduled: pending.map((m) => m.id) };
}

/**
 * Slot length for a match from its number of games: one game the short slot (default 15),
 * best of 3 the normal one (default 30), best of 5 proportionally longer.
 */
export function slotMinutes(
  bestOf: number,
  t: { matchMinutes: number; singleGameMinutes: number },
): number {
  if (bestOf <= 1) return t.singleGameMinutes;
  if (bestOf >= 5) return Math.round((t.matchMinutes * 5) / 3 / 5) * 5;
  return t.matchMinutes;
}

/** Default rest for a category: hybrid formats play short matches in a row (D56). */
export function defaultRestMinutes(drawType: string, tournamentRest: number): number {
  return drawType === 'HYBRID_ROUND_ROBIN_KNOCKOUT' ? Math.min(tournamentRest, 10) : tournamentRest;
}

/** Players who play twice too close together (for warnings after manual changes). */
export function restConflicts(
  slots: { matchId: string; start: Date; end: Date; players: string[]; restMinutes: number }[],
): { matchId: string; player: string }[] {
  const out: { matchId: string; player: string }[] = [];
  const sorted = [...slots].sort((a, b) => a.start.getTime() - b.start.getTime());
  const last = new Map<string, { end: number }>();
  for (const s of sorted) {
    for (const p of s.players) {
      const prev = last.get(p);
      if (prev && prev.end + s.restMinutes * 60_000 > s.start.getTime())
        out.push({ matchId: s.matchId, player: p });
      last.set(p, { end: s.end.getTime() });
    }
  }
  return out;
}
