import type { CSSProperties } from 'react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { pricingEnabled } from '@/server/services/pricing-service';
import { Logo } from './logo';

// On the dark band the logo tile takes the band's own colour, so the mark sits on it without a box.
const invertedMark = { '--logo-bg': 'var(--hero)' } as CSSProperties;

export async function SiteFooter() {
  const t = await getTranslations('Footer');
  // Only while the owner has switched pricing on (D87).
  const pricing = await pricingEnabled();

  return (
    <footer className="bg-hero text-sm text-hero-muted">
      <div className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-8 lg:flex-row lg:items-center lg:justify-between">
        <div className="shrink-0 text-hero-foreground" style={invertedMark}>
          {/* The logo carries the tagline, "Tournament made easy". */}
          <Logo />
        </div>
        <ul className="flex flex-wrap gap-4">
          <li>
            <Link href="/organisers" className="underline-offset-4 hover:underline">
              {t('organisers')}
            </Link>
          </li>
          {pricing && (
            <li>
              <Link href="/pricing" className="underline-offset-4 hover:underline">
                {t('pricing')}
              </Link>
            </li>
          )}
          <li>
            <Link href="/help" className="underline-offset-4 hover:underline">
              {t('help')}
            </Link>
          </li>
          <li>
            <Link href="/privacy" className="underline-offset-4 hover:underline">
              {t('privacy')}
            </Link>
          </li>
          <li>
            <Link href="/terms" className="underline-offset-4 hover:underline">
              {t('terms')}
            </Link>
          </li>
          <li>
            <Link href="/contact" className="underline-offset-4 hover:underline">
              {t('contact')}
            </Link>
          </li>
        </ul>
        {/* Year passed as a string so it isn't formatted as "2.026" in Dutch. */}
        <p>{t('copyright', { year: String(new Date().getFullYear()) })}</p>
      </div>
    </footer>
  );
}
