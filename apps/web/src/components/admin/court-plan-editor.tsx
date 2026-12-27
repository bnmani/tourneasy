'use client';

import {
  BREAK_MODES,
  blockMinutes,
  courtPlanProblem,
  dayBlocks,
  firstCourts,
  LEAGUES_FIRST,
  toClock,
  toMinutes,
  type BreakMode,
  type CourtBlock,
  type CourtDefaults,
  type CourtPlan,
  type DayBreak,
} from '@tourneasy/shared/rules';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Choice, inputClass, Labelled, NumberInput } from './plan-fields';

export type PlanDay = { date: string; label: string };

/** 1, 2, 3, 6 → "1–3, 6". */
export function courtRanges(courts: number[]) {
  const out: [number, number][] = [];
  for (const c of courts) {
    const last = out[out.length - 1];
    if (last && c === last[1] + 1) last[1] = c;
    else out.push([c, c]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}

export const roundHours = (minutes: number) => Math.round(minutes / 6) / 10;

/** The bookings, breaks and order of play in words, per day. */
export function CourtPlanSummary({
  plan,
  days,
  defaults,
}: {
  plan: CourtPlan;
  days: PlanDay[];
  defaults: CourtDefaults;
}) {
  const t = useTranslations('Admin.courtPlan');
  const th = useTranslations('Admin.courtHours');
  return (
    <ul className="space-y-1 text-sm">
      {days.map((d) => {
        const blocks = dayBlocks(plan, d.date, defaults);
        const pause = plan.breaks.find((b) => b.date === d.date);
        return (
          <li key={d.date}>
            <span className="font-medium">{d.label}:</span>{' '}
            {blocks.length
              ? blocks
                  .map((b) =>
                    t('blockLine', {
                      from: b.from,
                      to: b.to,
                      count: b.courts.length,
                      courts: courtRanges(b.courts),
                    }),
                  )
                  .join('; ')
              : t('nothingBooked')}
            {blocks.length > 0 && (
              <span className="whitespace-nowrap text-muted-foreground">
                {' '}
                ({th('hours', { hours: roundHours(blockMinutes(blocks)) })})
              </span>
            )}
            {pause && blocks.length > 0 && (
              <span className="block text-muted-foreground">
                {t(`breakLine.${pause.mode}`, {
                  minutes: pause.minutes,
                  from: pause.from,
                  until: pause.until,
                })}
              </span>
            )}
          </li>
        );
      })}
      {plan.leaguesFirst !== 'OFF' && <li>{t(`leaguesFirst.${plan.leaguesFirst}`)}</li>}
    </ul>
  );
}

/** Court bookings per day and time block, breaks, and whether all leagues come first. */
export function CourtPlanEditor({
  plan,
  onChange,
  days,
  defaults,
  maxCourts,
  categories,
}: {
  plan: CourtPlan;
  onChange: (plan: CourtPlan) => void;
  days: PlanDay[];
  defaults: CourtDefaults;
  maxCourts: number;
  categories: { id: string; name: string }[];
}) {
  const t = useTranslations('Admin.courtPlan');
  const th = useTranslations('Admin.courtHours');
  const dates = days.map((d) => d.date);
  const problem = courtPlanProblem(plan, dates, defaults, maxCourts);
  const hours = (blocks: CourtBlock[]) => th('hours', { hours: roundHours(blockMinutes(blocks)) });

  const setBlock = (index: number, patch: Partial<CourtBlock>) =>
    onChange({
      ...plan,
      blocks: plan.blocks.map((b, i) => (i === index ? { ...b, ...patch } : b)),
    });
  const addBlock = (date: string) => {
    const last = plan.blocks.filter((b) => b.date === date).at(-1);
    const end = toMinutes(defaults.to);
    // The next booking starts where the previous one ended.
    const from = last ? toMinutes(last.to) : toMinutes(defaults.from);
    const to = last ? Math.max(Math.min(from + 180, end), from + 60) : end;
    onChange({
      ...plan,
      blocks: [
        ...plan.blocks,
        {
          date,
          from: toClock(from),
          to: toClock(to),
          courts: last?.courts ?? firstCourts(Math.min(maxCourts, defaults.courts.length || 1)),
        },
      ],
    });
  };
  const setBreak = (date: string, patch: Partial<DayBreak> | null) => {
    const others = plan.breaks.filter((b) => b.date !== date);
    const now = plan.breaks.find((b) => b.date === date) ?? {
      date,
      mode: 'ALL' as BreakMode,
      minutes: 30,
      from: '12:00',
      until: '14:00',
    };
    onChange({ ...plan, breaks: patch ? [...others, { ...now, ...patch }] : others });
  };
  const copyToOthers = (date: string) => {
    const mine = plan.blocks.filter((b) => b.date === date);
    const pause = plan.breaks.find((b) => b.date === date);
    onChange({
      ...plan,
      blocks: dates.flatMap((d) => mine.map((b) => ({ ...b, date: d }))),
      breaks: pause ? dates.map((d) => ({ ...pause, date: d })) : [],
    });
  };
  const message = (text: string) => (
    <p role="alert" className="text-sm font-medium text-destructive">
      {text}
    </p>
  );

  return (
    <div className="space-y-4">
      {days.map((day) => {
        const blocks = plan.blocks
          .map((b, index) => ({ ...b, index }))
          .filter((b) => b.date === day.date);
        const pause = plan.breaks.find((b) => b.date === day.date);
        const mine = problem?.date === day.date ? problem : null;
        return (
          <fieldset key={day.date} className="min-w-0 space-y-3 rounded-md border p-4">
            <legend className="px-1 font-semibold">
              {day.label}
              {blocks.length > 0 && ` · ${t('booked', { hours: hours(blocks) })}`}
            </legend>
            {blocks.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {plan.blocks.length
                  ? t('nothingBooked')
                  : t('defaults', {
                      count: defaults.courts.length,
                      from: defaults.from,
                      to: defaults.to,
                    })}
              </p>
            )}
            {blocks.map((b, i) => (
              <div key={b.index} className="space-y-2 border-b pb-3">
                <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
                  <Labelled label={t('from')}>
                    <input
                      type="time"
                      className={inputClass}
                      value={b.from}
                      onChange={(e) => setBlock(b.index, { from: e.target.value })}
                    />
                  </Labelled>
                  <Labelled label={t('until')}>
                    <input
                      type="time"
                      className={inputClass}
                      value={b.to}
                      onChange={(e) => setBlock(b.index, { to: e.target.value })}
                    />
                  </Labelled>
                  <NumberInput
                    label={t('courts')}
                    value={b.courts.length ? String(b.courts.length) : ''}
                    min={1}
                    max={maxCourts}
                    onChange={(v) =>
                      setBlock(b.index, {
                        courts: firstCourts(
                          Math.min(maxCourts, Math.max(0, Math.round(Number(v) || 0))),
                        ),
                      })
                    }
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11"
                    aria-label={t('removeBlock', { number: i + 1, day: day.label })}
                    onClick={() =>
                      onChange({
                        ...plan,
                        blocks: plan.blocks.filter((_, index) => index !== b.index),
                      })
                    }
                  >
                    {t('remove')}
                  </Button>
                </div>
                <details className="text-sm">
                  <summary className="cursor-pointer">
                    {t('whichCourts', { courts: courtRanges(b.courts) || '–' })}
                  </summary>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                    {firstCourts(maxCourts).map((c) => (
                      <label key={c} className="flex min-w-12 items-center gap-1.5 py-1">
                        <input
                          type="checkbox"
                          checked={b.courts.includes(c)}
                          onChange={(e) =>
                            setBlock(b.index, {
                              courts: e.target.checked
                                ? [...b.courts, c].sort((x, y) => x - y)
                                : b.courts.filter((x) => x !== c),
                            })
                          }
                        />
                        {c}
                      </label>
                    ))}
                  </div>
                </details>
                {mine?.block === b.index &&
                  message(t(`problems.${mine.error}`, { max: maxCourts }))}
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => addBlock(day.date)}>
                {t('add')}
              </Button>
              {days.length > 1 && (blocks.length > 0 || pause) && (
                <Button type="button" variant="outline" onClick={() => copyToOthers(day.date)}>
                  {t('copy')}
                </Button>
              )}
            </div>
            <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Choice
                label={t('break')}
                value={pause?.mode ?? ''}
                options={[
                  { value: '', label: t('breakModes.NONE') },
                  ...BREAK_MODES.map((m) => ({ value: m, label: t(`breakModes.${m}`) })),
                ]}
                onChange={(v) => setBreak(day.date, v ? { mode: v as BreakMode } : null)}
              />
              {pause && (
                <NumberInput
                  label={t('breakMinutes')}
                  value={pause.minutes ? String(pause.minutes) : ''}
                  min={5}
                  max={240}
                  onChange={(v) =>
                    setBreak(day.date, { minutes: Math.max(0, Math.round(Number(v) || 0)) })
                  }
                />
              )}
              {pause && pause.mode !== 'BEFORE_KNOCKOUT' && (
                <Labelled label={t(pause.mode === 'PLAYER' ? 'windowFrom' : 'breakFrom')}>
                  <input
                    type="time"
                    className={inputClass}
                    value={pause.from}
                    onChange={(e) => setBreak(day.date, { from: e.target.value })}
                  />
                </Labelled>
              )}
              {pause?.mode === 'PLAYER' && (
                <Labelled label={t('windowUntil')}>
                  <input
                    type="time"
                    className={inputClass}
                    value={pause.until}
                    onChange={(e) => setBreak(day.date, { until: e.target.value })}
                  />
                </Labelled>
              )}
            </div>
            {pause && (
              <p className="text-sm text-muted-foreground">{t(`breakHelp.${pause.mode}`)}</p>
            )}
            {mine &&
              mine.block === undefined &&
              message(t(`problems.${mine.error}`, { max: maxCourts }))}
          </fieldset>
        );
      })}
      {plan.blocks.length > 0 && days.length > 1 && (
        <p aria-live="polite" className="text-sm font-semibold">
          {t('total', { hours: hours(plan.blocks.filter((b) => dates.includes(b.date))) })}
        </p>
      )}

      <div className="space-y-3">
        <div className="max-w-xl">
          <Choice
            label={t('order')}
            value={plan.leaguesFirst}
            options={LEAGUES_FIRST.filter(
              (v) => v !== 'DAY' || days.length > 1 || plan.leaguesFirst === 'DAY',
            ).map((v) => ({ value: v, label: t(`leaguesFirst.${v}`) }))}
            onChange={(v) => onChange({ ...plan, leaguesFirst: v as CourtPlan['leaguesFirst'] })}
          />
        </div>
        {plan.leaguesFirst === 'DAY' && (
          <>
            <p className="text-sm text-muted-foreground">{t('eventDaysHelp')}</p>
            <div className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {categories.map((c) => (
                <Choice
                  key={c.id}
                  label={c.name}
                  value={plan.eventDays[c.id] ?? ''}
                  options={[
                    { value: '', label: t('anyDay') },
                    ...days.map((d) => ({ value: d.date, label: d.label })),
                  ]}
                  onChange={(v) => {
                    const eventDays = { ...plan.eventDays, [c.id]: v };
                    if (!v) delete eventDays[c.id];
                    onChange({ ...plan, eventDays });
                  }}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
