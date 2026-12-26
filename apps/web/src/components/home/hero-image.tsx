/**
 * Hero picture: a mixed-doubles pair jump-smashing, in neon line art (D50). A transparent PNG
 * with a thin dark outline, so it sits directly on every theme's hero colour. Decorative.
 */
export function HeroImage() {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static decorative file; no optimiser needed
    <img
      src="/images/hero-mixed-doubles.png"
      alt=""
      aria-hidden="true"
      width={1024}
      height={1024}
      decoding="async"
      fetchPriority="high"
      className="pointer-events-none absolute top-[48%] right-[-3%] h-[128%] w-auto max-w-none -translate-y-1/2 select-none max-md:right-1/2 max-md:h-[100%] max-md:translate-x-1/2 max-md:opacity-50"
    />
  );
}
