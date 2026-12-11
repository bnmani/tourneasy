import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { PageHero } from '@/components/public/ui';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { pageLocale, type LocaleParams } from '@/lib/page';
import { pageMetadata } from '@/lib/seo';
import { pricingEnabled } from '@/server/services/pricing-service';

export async function generateMetadata({ params }: LocaleParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  const t = await getTranslations({ locale, namespace: 'Organisers' });
  return pageMetadata({
    locale,
    path: '/organisers',
    title: t('metaTitle'),
    description: t('metaDescription'),
  });
}

/** What Tourneasy does for someone running a tournament: the page for organisers to land on. */
export default async function OrganisersPage({ params }: LocaleParams) {
  await pageLocale(params);
  const t = await getTranslations('Organisers');
  const pricing = await pricingEnabled();

  return (
    <>
      <PageHero title={t('title')} intro={t('intro')} />
      <div className="mx-auto max-w-3xl space-y-10 px-4 py-10 sm:py-14">
        {(['entries', 'draws', 'schedule', 'day'] as const).map((key) => (
          <section key={key}>
            <h2 className="text-2xl font-semibold">{t(`${key}Title`)}</h2>
            <p className="mt-3 text-muted-foreground">{t(`${key}Text`)}</p>
          </section>
        ))}
        <section>
          <h2 className="text-2xl font-semibold">{t('startTitle')}</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-muted-foreground">
            <li>{t('step1')}</li>
            <li>{t('step2')}</li>
            <li>{t('step3')}</li>
          </ol>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Button asChild size="lg">
              <Link href="/contact">{t('contact')}</Link>
            </Button>
            {pricing && (
              <Button asChild size="lg" variant="outline">
                <Link href="/pricing">{t('pricing')}</Link>
              </Button>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
