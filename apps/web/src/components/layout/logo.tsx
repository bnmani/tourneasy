import { cn } from '@/lib/utils';
import { TestBadge } from './test-site';

/**
 * The Tourneasy mark: the blue ribbon "W" with the shuttlecock, on a navy tile so its colours
 * read the same on every theme and on the dark footer band.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-lg bg-[#0e1a2e] px-2.5 py-1.5',
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/images/logo-mark.png?v=2" alt="" className="h-12 w-auto md:h-[72px]" />
    </span>
  );
}

/** Full logo: mark, name and tagline. The tagline is part of the brand, so it isn't translated. */
export function Logo({
  className,
  compact = false,
  taglineFrom,
}: {
  className?: string;
  compact?: boolean;
  /** Hide the tagline on very narrow screens (the header on small phones). */
  taglineFrom?: 'sm';
}) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      <LogoMark />
      <span className="leading-none">
        <span className="block font-heading text-2xl font-bold tracking-tight md:text-[39px]">
          Tourneasy
          <TestBadge />
        </span>
        {!compact && (
          <span
            className={cn(
              'mt-1 block text-[0.6rem] font-semibold tracking-[0.2em] whitespace-nowrap uppercase opacity-75 md:text-[12px]',
              taglineFrom === 'sm' && 'max-[420px]:hidden',
            )}
          >
            Tournament made easy
          </span>
        )}
      </span>
    </span>
  );
}
