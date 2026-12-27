'use client';

import { courtPlanProblem, type CourtDefaults, type CourtPlan } from '@tourneasy/shared/rules';
import { formatTime, utcToAmsterdamLocal } from '@tourneasy/shared';
import type { AppLocale } from '@tourneasy/shared/i18n';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import type { OutsideMatch } from '@/server/services/court-plan-service';
import { saveCourtPlanAction, type CourtPlanResult } from '@/server/actions/admin-actions';
import { CourtPlanEditor, CourtPlanSummary, type PlanDay } from './court-plan-editor';

/** "Sat 13 Mar" for the days of a tournament. */
export function usePlanDays(dates: string[]): PlanDay[] {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(locale === 'nl' ? 'nl-NL' : 'en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  return dates.map((date) => ({ date, label: format.format(new Date(`${date}T00:00:00Z`)) }));
}

/**
 * Saves the bookings. Shows first what changes and which planned matches fall outside the new
 * bookings or break the new order of play; nothing is stored before the organiser confirms. Without `preview` that step is
 * only there when planned matches are affected.
 */
export function SaveCourtPlan({
  tournamentId,
  plan,
  stored,
  days,
  defaults,
  maxCourts,
  label,
  preview = false,
}: {
  tournamentId: string;
  plan: CourtPlan;
  stored: CourtPlan;
  days: PlanDay[];
  defaults: CourtDefaults;
  maxCourts: number;
  label: string;
  preview?: boolean;
}) {
  const t = useTranslations('Admin.courtPlan');
  const te = useTranslations('Errors');
  const locale = useLocale() as AppLocale;
  const [pending, startTransition] = useTransition();
  const [answer, setAnswer] = useState<{ plan: CourtPlan; result: CourtPlanResult } | null>(null);
  // An answer about other bookings than the ones on screen no longer counts.
  const result = answer?.plan === plan ? answer.result : null;
  const problem = courtPlanProblem(
    plan,
    days.map((d) => d.date),
    defaults,
    maxCourts,
  );
  const send = (confirm: boolean) =>
    startTransition(async () => {
      let next = await saveCourtPlanAction(locale, tournamentId, plan, confirm);
      if (!preview && !confirm && next.ok && !next.outside.length && !next.outOfOrder.length)
        next = await saveCourtPlanAction(locale, tournamentId, plan, true);
      setAnswer({ plan, result: next });
    });
  const errorText = (error: string) =>
    t.has(`problems.${error}` as 'problems.courtTwice')
      ? t(`problems.${error}` as 'problems.courtTwice', { max: maxCourts })
      : te.has(error as 'unexpected')
        ? te(error as 'unexpected')
        : te('unexpected');

  const matchList = (matches: OutsideMatch[]) => (
    <ul className="max-h-48 list-disc overflow-y-auto pl-5">
      {matches.map((m) => {
        const date = utcToAmsterdamLocal(new Date(m.startsAt)).slice(0, 10);
        return (
          <li key={m.number}>
            {t('outsideLine', {
              number: m.number,
              event: m.event,
              court: m.court,
              day: days.find((d) => d.date === date)?.label ?? date,
              time: formatTime(new Date(m.startsAt), locale),
            })}
            {m.problem && ` – ${t(`orderProblems.${m.problem}`)}`}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="space-y-3" aria-live="polite">
      {result?.ok && !result.saved ? (
        <div className="space-y-3 rounded-md border border-primary p-4">
          <h3 className="font-semibold">{t('previewTitle')}</h3>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <p className="text-sm font-medium">{t('now')}</p>
              <CourtPlanSummary plan={stored} days={days} defaults={defaults} />
            </div>
            <div>
              <p className="text-sm font-medium">{t('new')}</p>
              <CourtPlanSummary plan={plan} days={days} defaults={defaults} />
            </div>
          </div>
          {result.outside.length > 0 && (
            <div className="space-y-1 text-sm">
              <p className="font-medium text-destructive">
                {t('outside', { count: result.outside.length })}
              </p>
              {matchList(result.outside)}
            </div>
          )}
          {result.outOfOrder.length > 0 && (
            <div className="space-y-1 text-sm">
              <p className="font-medium text-destructive">
                {t('outOfOrder', { count: result.outOfOrder.length })}
              </p>
              {matchList(result.outOfOrder)}
            </div>
          )}
          {!result.outside.length && !result.outOfOrder.length && (
            <p className="text-sm">{t('noneOutside')}</p>
          )}
          <p className="text-sm text-muted-foreground">{t('notMoved')}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={pending} onClick={() => send(true)}>
              {t('confirm')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setAnswer(null)}
            >
              {t('cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" disabled={pending || !!problem} onClick={() => send(false)}>
          {label}
        </Button>
      )}
      {result?.ok && result.saved && (
        <p role="status" className="text-sm font-medium">
          {t('saved')}
        </p>
      )}
      {result && !result.ok && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {errorText(result.error)}
        </p>
      )}
    </div>
  );
}

/** The bookings of one tournament, on its settings page. */
export function CourtBookingForm({
  setup,
}: {
  setup: {
    id: string;
    dates: string[];
    defaults: CourtDefaults;
    maxCourts: number;
    plan: CourtPlan;
    categories: { id: string; name: string }[];
  };
}) {
  const t = useTranslations('Admin.courtPlan');
  const [plan, setPlan] = useState(setup.plan);
  const days = usePlanDays(setup.dates);
  return (
    <div className="space-y-4">
      <CourtPlanEditor
        plan={plan}
        onChange={setPlan}
        days={days}
        defaults={setup.defaults}
        maxCourts={setup.maxCourts}
        categories={setup.categories}
      />
      <SaveCourtPlan
        tournamentId={setup.id}
        plan={plan}
        stored={setup.plan}
        days={days}
        defaults={setup.defaults}
        maxCourts={setup.maxCourts}
        label={t('save')}
      />
    </div>
  );
}
