import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CourtHoursEstimator } from '@/components/admin/court-hours-estimator';
import { PageHeader } from '@/components/admin/ui';
import { firstParam, pageLocale, type SearchParams } from '@/lib/page';
import { getActor, isPortalUser, requirePortal } from '@/server/auth/web';
import { isAppError } from '@/server/lib/errors';
import { getCourtPlan } from '@/server/services/court-plan-service';
import { managedTournaments } from '@/server/services/tournament-service';

type Props = { params: Promise<{ locale: string }>; searchParams: SearchParams };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = await pageLocale(params);
  if (!isPortalUser(await getActor())) return { robots: { index: false } };
  const t = await getTranslations({ locale, namespace: 'Admin.courtHours' });
  return { title: t('title'), robots: { index: false } };
}

export default async function CourtHoursPage({ params, searchParams }: Props) {
  const locale = await pageLocale(params);
  const actor = await requirePortal(locale);
  const id = firstParam((await searchParams).tournament);
  const [t, tournaments, loaded] = await Promise.all([
    getTranslations('Admin.courtHours'),
    managedTournaments(actor),
    // Someone else's tournament, or none with this id: the empty estimate.
    id && /^[0-9a-f-]{36}$/i.test(id)
      ? getCourtPlan(actor, id, locale).catch((e) => {
          if (isAppError(e) && e.code === 'notFound') return null;
          throw e;
        })
      : null,
  ]);
  return (
    <>
      <PageHeader title={t('title')} />
      <p className="text-muted-foreground">{t('intro')}</p>
      <CourtHoursEstimator
        key={loaded?.id ?? 'empty'}
        tournaments={tournaments.map(({ id: value, name }) => ({ id: value, name }))}
        loaded={loaded}
      />
    </>
  );
}
