import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CourtHoursEstimator } from '@/components/admin/court-hours-estimator';
import { PageHeader } from '@/components/admin/ui';
import { pageLocale, type LocaleParams } from '@/lib/page';
import { getActor, isPortalUser, requirePortal } from '@/server/auth/web';

export async function generateMetadata({ params }: LocaleParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  if (!isPortalUser(await getActor())) return { robots: { index: false } };
  const t = await getTranslations({ locale, namespace: 'Admin.courtHours' });
  return { title: t('title'), robots: { index: false } };
}

export default async function CourtHoursPage({ params }: LocaleParams) {
  const locale = await pageLocale(params);
  await requirePortal(locale);
  const t = await getTranslations('Admin.courtHours');
  return (
    <>
      <PageHeader title={t('title')} />
      <p className="text-muted-foreground">{t('intro')}</p>
      <CourtHoursEstimator />
    </>
  );
}
