'use client';

import {
  blockMinutes,
  bookingOptions,
  categoryProblem,
  courtPlanProblem,
  EMPTY_COURT_PLAN,
  toMinutes,
  firstCourts,
  withBlocks,
  type BookingOption,
  type CourtBlock,
  type CourtPlan,
  estimateCourtHours,
  ESTIMATE_MATCH_LIMIT,
  KO_SCORING_FROM,
  minimumEntries,
  otherScoringTeams,
  type EstimateCategory,
} from '@tourneasy/shared/rules';
import {
  DISCIPLINES,
  DRAW_TYPES,
  KNOCKOUT_SIZE_OPTIONS,
  MATCHES_PER_ENTRY_OPTIONS,
} from '@tourneasy/shared/schemas';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useId, useMemo, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/i18n/navigation';
import type { CourtPlanSetup } from '@/server/services/court-plan-service';
import { CourtPlanEditor, courtRanges, roundHours, type PlanDay } from './court-plan-editor';
import { SaveCourtPlan, usePlanDays } from './court-plan-save';
import { cardClass, Choice, gridClass, inputClass, Labelled, NumberInput } from './plan-fields';

// Category colours in the timeline; the first two are the match desk's court colours.
const COLORS = [
  '#C8F135',
  '#FF7A3D',
  '#6FD3DB',
  '#F4C95D',
  '#C7B3F5',
  '#F59AB5',
  '#9ED9A0',
  '#D9C2A3',
];

type Category = {
  key: number;
  /** From a loaded tournament: the category's id, its entries and the most it takes. */
  id?: string;
  teams?: string[][];
  maxEntries?: number | null;
  discipline: (typeof DISCIPLINES)[number];
  name: string;
  drawType: (typeof DRAW_TYPES)[number];
  koScoringFrom: '' | (typeof KO_SCORING_FROM)[number];
  entries: string;
  groupSize: string;
  advancePerGroup: string;
  matchesPerEntry: string;
  knockoutSize: string;
  bestOf: string;
  pointsToWin: string;
  pointsCap: string;
  koBestOf: string;
  koPointsToWin: string;
  koPointsCap: string;
  restMinutes: string;
};

const newCategory = (key: number, discipline: Category['discipline']): Category => ({
  key,
  discipline,
  name: '',
  drawType: 'GROUPS_KNOCKOUT',
  koScoringFrom: '',
  entries: '12',
  groupSize: '4',
  advancePerGroup: '2',
  matchesPerEntry: '3',
  knockoutSize: '8',
  bestOf: '3',
  pointsToWin: '21',
  pointsCap: '30',
  koBestOf: '3',
  koPointsToWin: '21',
  koPointsCap: '30',
  restMinutes: '',
});

const clamp = (value: string, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(Number(value) || 0)));

const idOf = (c: Category) => c.id ?? String(c.key);

const fromTournament = (c: CourtPlanSetup['categories'][number], key: number): Category => {
  const base = newCategory(key, c.discipline);
  const text = (v: number | null, fallback: string) => (v === null ? fallback : String(v));
  return {
    ...base,
    id: c.id,
    teams: c.teams,
    maxEntries: c.maxEntries,
    name: c.name,
    drawType: c.drawType,
    entries: String(c.teams.length),
    groupSize: text(c.groupSize, base.groupSize),
    advancePerGroup: text(c.advancePerGroup, base.advancePerGroup),
    matchesPerEntry: text(c.matchesPerEntry, base.matchesPerEntry),
    knockoutSize: text(c.knockoutSize, base.knockoutSize),
    bestOf: String(c.bestOf),
    pointsToWin: String(c.pointsToWin),
    pointsCap: String(c.pointsCap),
    koScoringFrom: (c.koScoringFrom ?? '') as Category['koScoringFrom'],
    koBestOf: text(c.koBestOf, base.koBestOf),
    koPointsToWin: text(c.koPointsToWin, base.koPointsToWin),
    koPointsCap: text(c.koPointsCap, base.koPointsCap),
    restMinutes: text(c.restMinutes, ''),
  };
};

const toRules = (c: Category): EstimateCategory => ({
  id: idOf(c),
  teams: c.teams,
  drawType: c.drawType,
  entries: clamp(c.entries, 0, 512),
  groupSize: clamp(c.groupSize, 3, 8),
  advancePerGroup: clamp(c.advancePerGroup, 1, 4),
  matchesPerEntry: Number(c.matchesPerEntry),
  knockoutSize: Number(c.knockoutSize),
  bestOf: Number(c.bestOf),
  pointsToWin: Number(c.pointsToWin),
  pointsCap: clamp(c.pointsCap, 11, 40),
  koScoringFrom: c.koScoringFrom || null,
  koBestOf: Number(c.koBestOf),
  koPointsToWin: Number(c.koPointsToWin),
  koPointsCap: clamp(c.koPointsCap, 11, 40),
  restMinutes: c.restMinutes === '' ? null : clamp(c.restMinutes, 0, 180),
});

/** The same choices as the category form offers for this format (D61). */
function scoringChoices(drawType: string): readonly Category['koScoringFrom'][] {
  if (drawType === 'GROUPS_KNOCKOUT' || drawType === 'HYBRID_ROUND_ROBIN_KNOCKOUT')
    return KO_SCORING_FROM;
  if (drawType === 'ROUND_ROBIN') return [];
  return ['QF', 'SF', 'F'];
}

const clock = (d: Date) =>
  `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;

/** A select with an "i" button that explains the current choice, without taking up space. */
function ChoiceWithInfo({
  label,
  info,
  infoLabel,
  value,
  options,
  onChange,
}: {
  label: string;
  info: string | null;
  infoLabel: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const id = useId();
  const [pinned, setPinned] = useState(false);
  const [over, setOver] = useState(false);
  const open = !!info && (pinned || over);
  return (
    <div className="relative grid min-w-0 gap-1.5 text-sm font-medium">
      <span className="flex items-center gap-2">
        <label htmlFor={id}>{label}</label>
        {info && (
          <button
            type="button"
            aria-label={infoLabel}
            aria-expanded={open}
            onClick={() => setPinned((p) => !p)}
            onMouseEnter={() => setOver(true)}
            onMouseLeave={() => setOver(false)}
            onFocus={() => setOver(true)}
            onBlur={() => {
              setOver(false);
              setPinned(false);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              setOver(false);
              setPinned(false);
            }}
            className="inline-flex size-5 items-center justify-center rounded-full border border-primary font-serif text-xs font-bold italic focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            i
          </button>
        )}
      </span>
      <span
        role="status"
        className={
          open
            ? 'absolute bottom-full left-0 z-10 mb-1 w-max max-w-64 rounded-md bg-foreground px-3 py-2 text-background shadow-lg'
            : 'sr-only'
        }
      >
        {open ? info : ''}
      </span>
      <select
        id={id}
        className={inputClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** "9 × 6 h + 6 × 3 h" */
const blockSum = (blocks: CourtBlock[], hours: (minutes: number) => string) =>
  blocks
    .map((b) => `${b.courts.length} × ${hours(toMinutes(b.to) - toMinutes(b.from))}`)
    .join(' + ');

/** Loads one of the user's tournaments; the address keeps it, so the page can be shared. */
function LoadTournament({
  tournaments,
  current,
}: {
  tournaments: { id: string; name: string }[];
  current: string;
}) {
  const t = useTranslations('Admin.courtHours');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <div className="max-w-xl" aria-busy={pending}>
      <Choice
        label={t('load')}
        value={current}
        options={[
          { value: '', label: t('loadNone') },
          ...tournaments.map((x) => ({ value: x.id, label: x.name })),
        ]}
        onChange={(v) =>
          startTransition(() =>
            router.push(v ? `/admin/court-hours?tournament=${v}` : '/admin/court-hours'),
          )
        }
      />
      {pending && (
        <p role="status" className="mt-1 text-sm text-muted-foreground">
          {t('loading')}
        </p>
      )}
    </div>
  );
}

export function CourtHoursEstimator({
  tournaments,
  loaded,
}: {
  tournaments: { id: string; name: string }[];
  loaded: CourtPlanSetup | null;
}) {
  const tp = useTranslations('Admin.courtPlan');
  const t = useTranslations('Admin.courtHours');
  const te = useTranslations('Admin.events');
  const td = useTranslations('Disciplines');
  const tdt = useTranslations('DrawTypes');
  const tdh = useTranslations('DrawTypeHelp');
  const [settings, setSettings] = useState({
    courts: String(loaded?.defaults.courts.length || 6),
    days: '1',
    dayStartTime: loaded?.defaults.from ?? '09:00',
    dayEndTime: loaded?.defaults.to ?? '22:00',
    matchMinutes: String(loaded?.matchMinutes ?? 30),
    singleGameMinutes: String(loaded?.singleGameMinutes ?? 15),
    restMinutes: String(loaded?.restMinutes ?? 20),
    margin: '10',
  });
  const [categories, setCategories] = useState(() =>
    loaded
      ? loaded.categories.map(fromTournament)
      : (['HD', 'DD', 'GD'] as const).map((d, i) => newCategory(i, d)),
  );
  const [entriesFrom, setEntriesFrom] = useState<'now' | 'max'>('now');
  const takeEntries = (from: 'now' | 'max') => {
    setEntriesFrom(from);
    setCategories((list) =>
      list.map((c) =>
        c.teams
          ? {
              ...c,
              entries: String(Math.max(c.teams.length, from === 'max' ? (c.maxEntries ?? 0) : 0)),
            }
          : c,
      ),
    );
  };

  // The days: the tournament's own, or made-up dates that only show as "Day 1", "Day 2".
  const count = clamp(settings.days, 1, 7);
  const dates = useMemo(
    () =>
      loaded?.dates ??
      Array.from({ length: count }, (_, d) =>
        new Date(Date.UTC(2000, 0, 1 + d)).toISOString().slice(0, 10),
      ),
    [loaded, count],
  );
  const dated = usePlanDays(dates);
  const days: PlanDay[] = loaded
    ? dated
    : dates.map((date, i) => ({ date, label: t('day', { day: i + 1 }) }));
  const dayLabel = (date: string) => days.find((d) => d.date === date)?.label ?? date;

  const maxCourts = loaded?.maxCourts ?? 60;
  const defaults = {
    from: settings.dayStartTime || '09:00',
    to: settings.dayEndTime || '22:00',
    courts: firstCourts(clamp(settings.courts, 1, 60)),
  };
  const [plan, setPlan] = useState<CourtPlan>(loaded?.plan ?? EMPTY_COURT_PLAN);
  // While a booking is half typed, the figures stay on the last one that was right.
  const planProblem = courtPlanProblem(plan, dates, defaults, maxCourts);
  const [validPlan, setValidPlan] = useState(plan);
  if (!planProblem && validPlan !== plan) setValidPlan(plan);
  const input = useMemo(
    () => ({
      settings: {
        courts: clamp(settings.courts, 1, 60),
        days: dates.length,
        dates,
        plan: validPlan,
        dayStartTime: settings.dayStartTime || '09:00',
        dayEndTime: settings.dayEndTime || '22:00',
        matchMinutes: clamp(settings.matchMinutes, 10, 120),
        singleGameMinutes: clamp(settings.singleGameMinutes, 5, 120),
        restMinutes: clamp(settings.restMinutes, 0, 180),
        margin: clamp(settings.margin, 0, 100),
      },
      categories,
    }),
    [settings, categories, dates, validPlan],
  );
  // Planning hundreds of matches takes a moment: typing stays responsive.
  const planned = useDeferredValue(input);
  const result = useMemo(
    () => estimateCourtHours(planned.settings, planned.categories.map(toRules)),
    [planned],
  );

  const set = (key: keyof typeof settings) => (v: string) =>
    setSettings((s) => ({ ...s, [key]: v }));
  const update = (key: number, patch: Partial<Category>) =>
    setCategories((list) => list.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  const nameOf = (c: Category) => c.name.trim() || td(c.discipline);
  const singles = (c: Category) => c.discipline === 'HE' || c.discipline === 'DE';
  const hours = (minutes: number) => t('hours', { hours: roundHours(minutes) });
  const numbers = (list: readonly number[]) =>
    list.map((n) => ({ value: String(n), label: String(n) }));

  const courts = result.courts.length;
  const booked = planned.settings.plan.blocks.length > 0;
  const multiDay = planned.settings.days > 1;
  const { check, breakCost } = result;

  // Other ways to book, worked out on request: each one means planning everything again.
  const [comparing, startComparing] = useTransition();
  const [compared, setCompared] = useState<{ of: typeof input; list: BookingOption[] } | null>(
    null,
  );
  const options = compared?.of === planned ? compared.list : null;
  const compare = () =>
    startComparing(() =>
      setCompared({
        of: planned,
        list: bookingOptions(planned.settings, planned.categories.map(toRules), maxCourts),
      }),
    );
  // "Apply" stores what is on screen; courts and times changed above count as bookings too.
  const changedDefaults =
    !!loaded &&
    (defaults.from !== loaded.defaults.from ||
      defaults.to !== loaded.defaults.to ||
      defaults.courts.length !== loaded.defaults.courts.length);
  const planToSave = useMemo(
    () =>
      !plan.blocks.length && changedDefaults
        ? withBlocks(plan, dates, {
            from: settings.dayStartTime || '09:00',
            to: settings.dayEndTime || '22:00',
            courts: firstCourts(clamp(settings.courts, 1, 60)),
          })
        : plan,
    [plan, changedDefaults, dates, settings],
  );
  const active = result.used.filter((d) => d.play > 0);
  const fits = !result.tooMany && result.unscheduled.length === 0;
  const book = result.used.reduce((n, d) => n + d.book, 0);
  // Court time until the last match ends: only what is booked, breaks left out.
  const available = result.used.reduce((n, d) => {
    const last = d.start.getTime() + d.play * 60_000;
    return (
      n +
      (d.windows
        ? d.windows.reduce(
            (m, w) => m + Math.max(0, Math.min(w.end.getTime(), last) - w.start.getTime()) / 60_000,
            0,
          )
        : d.play * courts)
    );
  }, 0);
  const playMinutes = result.matches.reduce((n, m) => n + m.minutes, 0);
  const placedMinutes = result.slots.reduce(
    (n, s) => n + (s.end.getTime() - s.start.getTime()) / 60_000,
    0,
  );
  const bookedUntil = (d: (typeof active)[number]) => new Date(d.start.getTime() + d.book * 60_000);
  // The timeline runs to the end of the bookings, or to where the margin ends if that is later.
  const shownUntil = (d: (typeof active)[number]) =>
    d.windows ? new Date(Math.max(bookedUntil(d).getTime(), d.end.getTime())) : bookedUntil(d);
  const place = (d: (typeof active)[number], from: Date, to: Date) => {
    const total = shownUntil(d).getTime() - d.start.getTime();
    return {
      left: `${((from.getTime() - d.start.getTime()) / total) * 100}%`,
      width: `${((to.getTime() - from.getTime()) / total) * 100}%`,
    };
  };
  const slotOf = new Map(result.slots.map((s) => [s.matchId, s]));
  const matchOf = new Map(result.matches.map((m) => [m.id, m]));
  const when = (d: Date) =>
    multiDay ? `${dayLabel(d.toISOString().slice(0, 10))}, ${clock(d)}` : clock(d);
  const latest = (ids: string[]) => {
    const ends = ids.flatMap((id) => slotOf.get(id)?.end.getTime() ?? []);
    return ends.length === ids.length && ends.length ? when(new Date(Math.max(...ends))) : '–';
  };

  const rows = planned.categories.map((c, i) => {
    const matches = result.matches.filter((m) => m.category === i);
    const knockout = matches.filter((m) => m.knockout).length;
    return {
      category: c,
      color: COLORS[i % COLORS.length]!,
      entries: matches.length ? toRules(c).entries : 0,
      before: matches.length - knockout,
      knockout,
      total: matches.length,
      minutes: matches.reduce((n, m) => n + m.minutes, 0),
      end: latest(matches.map((m) => m.id)),
    };
  });
  const sum = (key: 'entries' | 'before' | 'knockout' | 'total' | 'minutes') =>
    rows.reduce((n, r) => n + r[key], 0);

  const warning = result.tooMany
    ? t('tooMany', { limit: ESTIMATE_MATCH_LIMIT })
    : result.unscheduled.length
      ? booked
        ? tp('check.tooLittle', { count: result.unscheduled.length, total: result.matches.length })
        : `${t('doesNotFit', {
            count: result.unscheduled.length,
            total: result.matches.length,
            days: planned.settings.days,
            courts,
          })} ${result.courtsNeeded ? t('courtsNeeded', { courts: result.courtsNeeded }) : t('addTime')}`
      : // With bookings, the booking check says this.
        !booked && active.some((d) => bookedUntil(d) > d.end)
        ? t('marginPastEnd')
        : null;

  const stats = [
    {
      label: t('bookHall'),
      value: fits ? hours(book) : '–',
      note: fits
        ? active
            .map(
              (d) =>
                `${multiDay ? `${dayLabel(d.date)}: ` : ''}${clock(d.start)} – ${clock(bookedUntil(d))}`,
            )
            .join(' · ')
        : '',
    },
    {
      label: t('courtHours'),
      value: fits ? hours(booked ? check.neededMinutes : book * courts) : '–',
      note: fits ? (booked ? blockSum(check.need, hours) : `${courts} × ${hours(book)}`) : '',
    },
    {
      label: t('matches'),
      value: String(result.matches.length),
      note: t('ofPlay', { hours: hours(playMinutes) }),
    },
    {
      label: t('inUse'),
      value: available ? `${Math.round((placedMinutes / available) * 100)}%` : '–',
      note: t('inUseNote'),
    },
  ];

  return (
    <div className="space-y-6">
      {tournaments.length > 0 && (
        <section className={cardClass}>
          <LoadTournament tournaments={tournaments} current={loaded?.id ?? ''} />
          {loaded && (
            <>
              <p className="text-sm text-muted-foreground">{t('loaded')}</p>
              {categories.some((c) => c.maxEntries) && (
                <div className="max-w-xl">
                  <Choice
                    label={t('entriesFrom')}
                    value={entriesFrom}
                    options={[
                      { value: 'now', label: t('entriesNow') },
                      { value: 'max', label: t('entriesMax') },
                    ]}
                    onChange={(v) => takeEntries(v as 'now' | 'max')}
                  />
                </div>
              )}
            </>
          )}
        </section>
      )}
      {planProblem && (
        <p
          role="alert"
          className="rounded-md border border-destructive px-4 py-3 text-sm font-medium text-destructive"
        >
          {tp('fixFirst')}
        </p>
      )}
      {warning && (
        <p
          role="alert"
          className="rounded-md border border-amber-500/60 bg-amber-500/10 px-4 py-3 text-sm font-medium"
        >
          {warning}
        </p>
      )}
      <dl aria-live="polite" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {stats.map((s, i) => (
          <div
            key={s.label}
            className={`min-w-0 rounded-lg border p-4 ${i === 0 ? 'border-primary bg-primary text-primary-foreground' : 'bg-card'}`}
          >
            <dt className="text-sm">{s.label}</dt>
            <dd className="text-2xl font-bold tabular-nums">{s.value}</dd>
            <dd className="text-xs">{s.note}</dd>
          </div>
        ))}
      </dl>
      {breakCost && (
        <p className="text-sm">
          {breakCost.matches
            ? tp('breakCost.matches', { count: breakCost.matches })
            : tp('breakCost.minutes', { minutes: breakCost.minutes })}
        </p>
      )}

      <section className={cardClass}>
        <h2 className="text-lg font-semibold">{tp('check.title')}</h2>
        {booked && !result.tooMany && result.matches.length > 0 && (
          <>
            <p className="font-medium" aria-live="polite">
              {check.status === 'TOO_LITTLE'
                ? [
                    tp('check.tooLittle', {
                      count: result.unscheduled.length,
                      total: result.matches.length,
                    }),
                    result.extraCourts && tp('check.addCourts', { count: result.extraCourts }),
                    check.longer &&
                      tp('check.bookUntil', {
                        times: dates
                          .flatMap((date) => {
                            const mine = check.longer!.filter((b) => b.date === date);
                            if (!mine.length) return [];
                            const end = mine
                              .map((b) => b.to)
                              .sort()
                              .at(-1)!;
                            return [multiDay ? `${dayLabel(date)} ${end}` : end];
                          })
                          .join(', '),
                      }),
                    !result.extraCourts && !check.longer && tp('check.addDays'),
                  ]
                    .filter(Boolean)
                    .join(' ')
                : tp(`check.${check.status}`, {
                    hours: hours(Math.max(0, check.bookedMinutes - check.neededMinutes)),
                  })}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b align-bottom">
                    {(['booking', 'courts', 'courtHours', 'advice'] as const).map((k, i) => (
                      <th
                        key={k}
                        scope="col"
                        className={`px-2 py-2 font-semibold ${i === 1 || i === 2 ? 'text-right' : 'text-left'}`}
                      >
                        {tp(`check.columns.${k}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {check.blocks.map(({ block: b, releaseFrom }, i) => (
                    <tr key={i} className="border-b">
                      <th scope="row" className="px-2 py-2 text-left font-normal">
                        {multiDay && `${dayLabel(b.date)}, `}
                        {b.from} – {b.to}
                      </th>
                      <td className="px-2 py-2 text-right whitespace-nowrap">
                        {b.courts.length} ({courtRanges(b.courts)})
                      </td>
                      <td className="px-2 py-2 text-right">{hours(blockMinutes([b]))}</td>
                      <td className="px-2 py-2">
                        {check.status === 'TOO_LITTLE' || !releaseFrom
                          ? tp('check.keep')
                          : releaseFrom === b.from
                            ? tp('check.releaseAll')
                            : tp('check.release', {
                                count: b.courts.length,
                                from: releaseFrom,
                                to: b.to,
                              })}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-bold">
                    <th scope="row" colSpan={2} className="px-2 py-2 text-left">
                      {tp('check.bookedAndNeeded')}
                    </th>
                    <td className="px-2 py-2 text-right">{hours(check.bookedMinutes)}</td>
                    <td className="px-2 py-2">
                      {fits ? tp('check.needed', { hours: hours(check.neededMinutes) }) : '–'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
        <p className="text-sm text-muted-foreground">{tp('check.compareIntro')}</p>
        <Button
          type="button"
          variant="outline"
          disabled={comparing || result.tooMany || !!planProblem || !result.matches.length}
          onClick={compare}
        >
          {tp(comparing ? 'check.comparing' : 'check.compare')}
        </Button>
        {options &&
          (options.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b align-bottom">
                    {(['option', 'bookings', 'courtHours'] as const).map((k) => (
                      <th
                        key={k}
                        scope="col"
                        className={`px-2 py-2 font-semibold ${k === 'courtHours' ? 'text-right' : 'text-left'}`}
                      >
                        {tp(`check.columns.${k}`)}
                      </th>
                    ))}
                    <th scope="col">
                      <span className="sr-only">{tp('check.use')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {options.map((o) => (
                    <tr key={o.delta} className="border-b">
                      <th scope="row" className="px-2 py-2 text-left font-normal">
                        {o.delta === 0
                          ? tp('check.sameCourts')
                          : tp(o.delta < 0 ? 'check.fewer' : 'check.more', {
                              count: Math.abs(o.delta),
                            })}
                      </th>
                      <td className="px-2 py-2">
                        {o.blocks.map((b, i) => (
                          <span key={i} className="block">
                            {multiDay && `${dayLabel(b.date)}, `}
                            {tp('blockLine', {
                              from: b.from,
                              to: b.to,
                              count: b.courts.length,
                              courts: courtRanges(b.courts),
                            })}
                          </span>
                        ))}
                      </td>
                      <td className="px-2 py-2 text-right">{hours(o.courtMinutes)}</td>
                      <td className="px-2 py-2 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setPlan(o.plan)}
                        >
                          {tp('check.use')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm">{tp('check.noOptions')}</p>
          ))}
        {loaded && (
          <div className="space-y-2 border-t pt-4">
            <p className="text-sm">{tp('applyIntro', { tournament: loaded.name })}</p>
            <p className="rounded-md border border-amber-500/60 bg-amber-500/10 px-4 py-3 text-sm font-medium">
              {tp('applyWarning')}
            </p>
            <SaveCourtPlan
              preview
              tournamentId={loaded.id}
              plan={planToSave}
              stored={loaded.plan}
              days={days}
              defaults={loaded.defaults}
              maxCourts={maxCourts}
              label={tp('apply')}
            />
          </div>
        )}
      </section>

      <section className={cardClass}>
        <h2 className="text-lg font-semibold">{tp('title')}</h2>
        <p className="text-sm text-muted-foreground">{tp('editorIntro')}</p>
        <CourtPlanEditor
          plan={plan}
          onChange={setPlan}
          days={days}
          defaults={defaults}
          maxCourts={maxCourts}
          categories={categories.map((c) => ({ id: idOf(c), name: nameOf(c) }))}
        />
      </section>

      <section className={cardClass}>
        <h2 className="text-lg font-semibold">{t('setup')}</h2>
        <div className={gridClass}>
          {plan.blocks.length === 0 && (
            <NumberInput
              label={t('courts')}
              value={settings.courts}
              min={1}
              max={60}
              onChange={set('courts')}
            />
          )}
          {!loaded && (
            <NumberInput
              label={t('days')}
              value={settings.days}
              min={1}
              max={7}
              onChange={set('days')}
            />
          )}
          {(plan.blocks.length ? [] : (['dayStartTime', 'dayEndTime'] as const)).map((k) => (
            <Labelled key={k} label={t(k)}>
              <input
                type="time"
                className={inputClass}
                value={settings[k]}
                onChange={(e) => set(k)(e.target.value)}
              />
            </Labelled>
          ))}
          <NumberInput
            label={t('matchMinutes')}
            value={settings.matchMinutes}
            min={10}
            max={120}
            onChange={set('matchMinutes')}
          />
          <NumberInput
            label={t('singleGameMinutes')}
            value={settings.singleGameMinutes}
            min={5}
            max={120}
            onChange={set('singleGameMinutes')}
          />
          <NumberInput
            label={te('restMinutes')}
            value={settings.restMinutes}
            min={0}
            max={180}
            onChange={set('restMinutes')}
          />
          <NumberInput
            label={t('margin')}
            value={settings.margin}
            min={0}
            max={100}
            onChange={set('margin')}
          />
        </div>
      </section>

      <section className={cardClass}>
        <h2 className="text-lg font-semibold">{t('categories')}</h2>
        {categories.map((c) => {
          const rules = toRules(c);
          const problem = categoryProblem(rules);
          const mine = result.matches.filter((m) => planned.categories[m.category]?.key === c.key);
          const unit = singles(c) ? 'players' : 'teams';
          const covered = mine.filter((m) => m.otherScoring).length;
          const patch = (k: keyof Category) => (v: string) => update(c.key, { [k]: v });
          return (
            <fieldset key={c.key} className="min-w-0 space-y-4 rounded-md border p-4">
              <legend className="px-1 font-semibold">
                {nameOf(c)} · {t(`${unit}Count`, { count: rules.entries })}
              </legend>
              <div className={gridClass}>
                <NumberInput
                  strong
                  label={t(`${unit}In`)}
                  value={c.entries}
                  min={2}
                  max={512}
                  onChange={patch('entries')}
                />
                <Choice
                  label={te('discipline')}
                  value={c.discipline}
                  options={DISCIPLINES.map((d) => ({ value: d, label: td(d) }))}
                  onChange={patch('discipline')}
                />
                <Labelled label={t('name')}>
                  <input
                    className={inputClass}
                    value={c.name}
                    maxLength={80}
                    onChange={(e) => patch('name')(e.target.value)}
                  />
                </Labelled>
                <Choice
                  label={te('drawType')}
                  value={c.drawType}
                  options={DRAW_TYPES.map((d) => ({ value: d, label: tdt(d) }))}
                  onChange={(v) => {
                    const drawType = v as Category['drawType'];
                    update(c.key, {
                      drawType,
                      koScoringFrom: scoringChoices(drawType).includes(c.koScoringFrom)
                        ? c.koScoringFrom
                        : '',
                    });
                  }}
                />
                {c.drawType === 'GROUPS_KNOCKOUT' && (
                  <>
                    <NumberInput
                      label={te('groupSize')}
                      value={c.groupSize}
                      min={3}
                      max={8}
                      onChange={patch('groupSize')}
                    />
                    <NumberInput
                      label={te('advancePerGroup')}
                      value={c.advancePerGroup}
                      min={1}
                      max={4}
                      onChange={patch('advancePerGroup')}
                    />
                  </>
                )}
                {c.drawType === 'HYBRID_ROUND_ROBIN_KNOCKOUT' && (
                  <>
                    <Choice
                      label={te('matchesPerEntry')}
                      value={c.matchesPerEntry}
                      options={numbers(MATCHES_PER_ENTRY_OPTIONS)}
                      onChange={patch('matchesPerEntry')}
                    />
                    <Choice
                      label={te('knockoutSize')}
                      value={c.knockoutSize}
                      options={numbers(KNOCKOUT_SIZE_OPTIONS)}
                      onChange={patch('knockoutSize')}
                    />
                  </>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{tdh(c.drawType)}</p>
              <div className={gridClass}>
                <Choice
                  label={te('bestOf')}
                  value={c.bestOf}
                  options={numbers([1, 3])}
                  onChange={patch('bestOf')}
                />
                <Choice
                  label={te('pointsToWin')}
                  value={c.pointsToWin}
                  options={numbers([11, 15, 21])}
                  onChange={patch('pointsToWin')}
                />
                <NumberInput
                  label={te('pointsCap')}
                  value={c.pointsCap}
                  min={11}
                  max={40}
                  onChange={patch('pointsCap')}
                />
                <NumberInput
                  label={te('restMinutes')}
                  value={c.restMinutes}
                  min={0}
                  max={180}
                  placeholder={t('restDefault')}
                  onChange={patch('restMinutes')}
                />
                {scoringChoices(c.drawType).length > 0 && (
                  <ChoiceWithInfo
                    label={te('koScoringFrom')}
                    infoLabel={t('appliesLabel')}
                    info={
                      c.koScoringFrom && !problem
                        ? `${t(`${unit}Applies`, { count: otherScoringTeams(rules), matches: covered })}${c.drawType === 'DOUBLE_KNOCKOUT' ? ` ${t('winnersOnly')}` : ''}`
                        : null
                    }
                    value={c.koScoringFrom}
                    options={[
                      { value: '', label: te('koScoringNone') },
                      ...scoringChoices(c.drawType).map((v) => ({
                        value: v,
                        label: te(`koFrom_${v as 'KO'}`),
                      })),
                    ]}
                    onChange={patch('koScoringFrom')}
                  />
                )}
              </div>
              {c.koScoringFrom && (
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">{te(`koFrom_${c.koScoringFrom}`)}</h3>
                  <div className={gridClass}>
                    <Choice
                      label={te('bestOf')}
                      value={c.koBestOf}
                      options={numbers([1, 3])}
                      onChange={patch('koBestOf')}
                    />
                    <Choice
                      label={te('pointsToWin')}
                      value={c.koPointsToWin}
                      options={numbers([11, 15, 21])}
                      onChange={patch('koPointsToWin')}
                    />
                    <NumberInput
                      label={te('pointsCap')}
                      value={c.koPointsCap}
                      min={11}
                      max={40}
                      onChange={patch('koPointsCap')}
                    />
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">
                  {problem === 'entries'
                    ? t('needsEntries', { min: minimumEntries(rules) })
                    : problem === 'advance'
                      ? t('needsFewerAdvancing')
                      : t('matchCount', { count: mine.length })}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCategories((list) => list.filter((x) => x.key !== c.key))}
                >
                  {t('remove')}
                </Button>
              </div>
            </fieldset>
          );
        })}
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            setCategories((list) => [
              ...list,
              newCategory(Math.max(-1, ...list.map((c) => c.key)) + 1, 'HE'),
            ])
          }
        >
          {t('add')}
        </Button>
      </section>

      <section className={cardClass}>
        <h2 className="text-lg font-semibold">{t('perCategory')}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="border-b align-bottom">
                {(
                  [
                    'category',
                    'entries',
                    'before',
                    'knockout',
                    'total',
                    'play',
                    'lastEnds',
                  ] as const
                ).map((k, i) => (
                  <th
                    key={k}
                    scope="col"
                    className={`px-2 py-2 font-semibold ${i ? 'text-right' : 'text-left'}`}
                  >
                    {t(`columns.${k}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.category.key} className="border-b">
                  <th scope="row" className="px-2 py-2 text-left font-normal">
                    {nameOf(r.category)}
                  </th>
                  {[r.entries, r.before, r.knockout, r.total, hours(r.minutes), r.end].map(
                    (v, i) => (
                      <td key={i} className="px-2 py-2 text-right">
                        {v}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-primary font-bold">
                <th scope="row" className="px-2 py-2 text-left">
                  {t('columns.sum')}
                </th>
                {[
                  sum('entries'),
                  sum('before'),
                  sum('knockout'),
                  sum('total'),
                  hours(sum('minutes')),
                  latest(result.matches.map((m) => m.id)),
                ].map((v, i) => (
                  <td key={i} className="px-2 py-2 text-right">
                    {v}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {active.length > 0 && (
        <section className={cardClass}>
          <h2 className="text-lg font-semibold">{t('timeline')}</h2>
          <div className="overflow-x-auto">
            <div className="min-w-[40rem] space-y-1">
              {active.map((d) => (
                <div key={d.day} className="space-y-1">
                  <p className="flex justify-between text-xs text-muted-foreground">
                    <span>
                      {multiDay && `${dayLabel(d.date)} · `}
                      {clock(d.start)}
                    </span>
                    <span>{clock(shownUntil(d))}</span>
                  </p>
                  {result.courts.map((court) => (
                    <div key={court} className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
                      <span className="text-xs">{t('court', { number: court })}</span>
                      <div
                        className={`relative h-6 overflow-hidden rounded ${d.windows ? 'border border-dashed' : 'bg-muted'}`}
                      >
                        {d.windows
                          ?.filter((w) => w.court === String(court))
                          .map((w) => (
                            <span
                              key={w.start.getTime()}
                              className="absolute inset-y-0 bg-muted"
                              style={place(d, w.start, w.end)}
                            />
                          ))}
                        {result.slots
                          .filter(
                            (s) =>
                              s.court === String(court) && s.start >= d.start && s.start < d.end,
                          )
                          .map((s) => {
                            const m = matchOf.get(s.matchId)!;
                            const label = `${nameOf(planned.categories[m.category]!)}, ${clock(s.start)} – ${clock(s.end)}`;
                            return (
                              <span
                                key={s.matchId}
                                title={label}
                                className={`absolute inset-y-0.5 rounded-sm border ${m.knockout ? 'border-2 border-black' : 'border-background'}`}
                                style={{
                                  ...place(d, s.start, s.end),
                                  background: COLORS[m.category % COLORS.length],
                                }}
                              />
                            );
                          })}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
          <ul className="flex flex-wrap gap-4 text-xs">
            {rows.map((r) => (
              <li key={r.category.key} className="flex items-center gap-1.5">
                <span className="size-3 rounded-sm" style={{ background: r.color }} />
                {nameOf(r.category)}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">
            {t('knockoutOutline')}
            {active.some((d) => d.windows) && ` ${tp('notBooked')}`}
          </p>
        </section>
      )}

      <p className="text-sm text-muted-foreground">
        {t(loaded ? 'notCountedLoaded' : 'notCounted')}
      </p>
    </div>
  );
}
