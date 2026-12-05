'use client';

import {
  categoryProblem,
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
  SELECTABLE_DRAW_TYPES,
  KNOCKOUT_SIZE_OPTIONS,
  MATCHES_PER_ENTRY_OPTIONS,
} from '@tourneasy/shared/schemas';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useId, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';

const inputClass =
  'block h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base shadow-sm placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:text-sm';
const cardClass = 'min-w-0 space-y-4 rounded-lg border bg-card p-4 sm:p-6';
const gridClass = 'grid items-end gap-4 sm:grid-cols-2 xl:grid-cols-4';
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

const toRules = (c: Category): EstimateCategory => ({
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
  if (drawType === 'ROUND_ROBIN' || drawType === 'SWISS') return [];
  return ['QF', 'SF', 'F'];
}

const clock = (d: Date) =>
  `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;

function Labelled({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <Labelled label={label}>
      <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Labelled>
  );
}

function NumberInput({
  label,
  value,
  min,
  max,
  placeholder,
  strong,
  onChange,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  placeholder?: string;
  strong?: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <Labelled label={label}>
      <input
        type="number"
        inputMode="numeric"
        className={`${inputClass} ${strong ? 'border-2 border-primary font-bold' : ''}`}
        value={value}
        min={min}
        max={max}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </Labelled>
  );
}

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

export function CourtHoursEstimator() {
  const t = useTranslations('Admin.courtHours');
  const te = useTranslations('Admin.events');
  const td = useTranslations('Disciplines');
  const tdt = useTranslations('DrawTypes');
  const tdh = useTranslations('DrawTypeHelp');
  const [settings, setSettings] = useState({
    courts: '6',
    days: '1',
    dayStartTime: '09:00',
    dayEndTime: '22:00',
    matchMinutes: '30',
    singleGameMinutes: '15',
    restMinutes: '20',
    margin: '10',
  });
  const [categories, setCategories] = useState(() =>
    (['HD', 'DD', 'GD'] as const).map((d, i) => newCategory(i, d)),
  );
  const input = useMemo(
    () => ({
      settings: {
        courts: clamp(settings.courts, 1, 60),
        days: clamp(settings.days, 1, 7),
        dayStartTime: settings.dayStartTime || '09:00',
        dayEndTime: settings.dayEndTime || '22:00',
        matchMinutes: clamp(settings.matchMinutes, 10, 120),
        singleGameMinutes: clamp(settings.singleGameMinutes, 5, 120),
        restMinutes: clamp(settings.restMinutes, 0, 180),
        margin: clamp(settings.margin, 0, 100),
      },
      categories,
    }),
    [settings, categories],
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
  const hours = (minutes: number) => t('hours', { hours: Math.round(minutes / 6) / 10 });
  const numbers = (list: readonly number[]) =>
    list.map((n) => ({ value: String(n), label: String(n) }));

  const { courts } = planned.settings;
  const multiDay = planned.settings.days > 1;
  const active = result.used.filter((d) => d.play > 0);
  const fits = !result.tooMany && result.unscheduled.length === 0;
  const book = result.used.reduce((n, d) => n + d.book, 0);
  const span = result.used.reduce((n, d) => n + d.play, 0);
  const playMinutes = result.matches.reduce((n, m) => n + m.minutes, 0);
  const placedMinutes = result.slots.reduce(
    (n, s) => n + (s.end.getTime() - s.start.getTime()) / 60_000,
    0,
  );
  const bookedUntil = (d: (typeof active)[number]) => new Date(d.start.getTime() + d.book * 60_000);
  const slotOf = new Map(result.slots.map((s) => [s.matchId, s]));
  const matchOf = new Map(result.matches.map((m) => [m.id, m]));
  const when = (d: Date) =>
    multiDay ? `${t('day', { day: d.getUTCDate() })}, ${clock(d)}` : clock(d);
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
      ? `${t('doesNotFit', {
          count: result.unscheduled.length,
          total: result.matches.length,
          days: planned.settings.days,
          courts,
        })} ${result.courtsNeeded ? t('courtsNeeded', { courts: result.courtsNeeded }) : t('addTime')}`
      : active.some((d) => bookedUntil(d) > d.end)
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
                `${multiDay ? `${t('day', { day: d.day + 1 })}: ` : ''}${clock(d.start)} – ${clock(bookedUntil(d))}`,
            )
            .join(' · ')
        : '',
    },
    {
      label: t('courtHours'),
      value: fits ? hours(book * courts) : '–',
      note: fits ? `${courts} × ${hours(book)}` : '',
    },
    {
      label: t('matches'),
      value: String(result.matches.length),
      note: t('ofPlay', { hours: hours(playMinutes) }),
    },
    {
      label: t('inUse'),
      value: span ? `${Math.round((placedMinutes / (span * courts)) * 100)}%` : '–',
      note: t('inUseNote'),
    },
  ];

  return (
    <div className="space-y-6">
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

      <section className={cardClass}>
        <h2 className="text-lg font-semibold">{t('setup')}</h2>
        <div className={gridClass}>
          <NumberInput
            label={t('courts')}
            value={settings.courts}
            min={1}
            max={60}
            onChange={set('courts')}
          />
          <NumberInput
            label={t('days')}
            value={settings.days}
            min={1}
            max={7}
            onChange={set('days')}
          />
          {(['dayStartTime', 'dayEndTime'] as const).map((k) => (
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
                  options={SELECTABLE_DRAW_TYPES.map((d) => ({ value: d, label: tdt(d) }))}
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
                      {multiDay && `${t('day', { day: d.day + 1 })} · `}
                      {clock(d.start)}
                    </span>
                    <span>{clock(bookedUntil(d))}</span>
                  </p>
                  {Array.from({ length: courts }, (_, court) => (
                    <div key={court} className="grid grid-cols-[4.5rem_1fr] items-center gap-2">
                      <span className="text-xs">{t('court', { number: court + 1 })}</span>
                      <div className="relative h-6 rounded bg-muted">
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
                                  left: `${((s.start.getTime() - d.start.getTime()) / (d.book * 60_000)) * 100}%`,
                                  width: `${((s.end.getTime() - s.start.getTime()) / (d.book * 60_000)) * 100}%`,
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
          <p className="text-sm text-muted-foreground">{t('knockoutOutline')}</p>
        </section>
      )}

      <p className="text-sm text-muted-foreground">{t('notCounted')}</p>
    </div>
  );
}
