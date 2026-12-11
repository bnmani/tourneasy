import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ContactForm } from '@/components/public/contact-form';
import { pageLocale, type LocaleParams } from '@/lib/page';
import { pageMetadata } from '@/lib/seo';
import { getActor } from '@/server/auth/web';
import { contactPrefill } from '@/server/services/contact-service';

export async function generateMetadata({ params }: LocaleParams): Promise<Metadata> {
  const locale = await pageLocale(params);
  const t = await getTranslations({ locale, namespace: 'Contact' });
  return pageMetadata({ locale, path: '/contact', title: t('title'), description: t('intro') });
}

export default async function ContactPage({ params }: LocaleParams) {
  const locale = await pageLocale(params);
  const actor = await getActor();
  const prefill = actor ? await contactPrefill(actor) : null;

  return (
    <div className="mx-auto max-w-xl px-4 py-10 sm:py-14">
      <ContactForm locale={locale} prefill={prefill} />
    </div>
  );
}
