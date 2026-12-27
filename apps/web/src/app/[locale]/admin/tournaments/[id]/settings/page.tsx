import { Trash2 } from 'lucide-react';
import { utcToAmsterdamLocal } from '@tourneasy/shared/rules';
import { centsToEuroInput, type LocalizedText } from '@tourneasy/shared';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { CourtBookingForm } from '@/components/admin/court-plan-save';
import { OrganiserForm } from '@/components/admin/organiser-form';
import { QuickButton, QuickForm } from '@/components/desk/quick-buttons';
import { TournamentForm } from '@/components/admin/tournament-form';
import { Badge, PageHeader, StatusNotice } from '@/components/admin/ui';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { firstParam, pageLocale, type SearchParams } from '@/lib/page';
import {
  removeOrganiserAction,
  setOrganiserRightsAction,
  removeTournamentLogoAction,
  removeSponsorAction,
  moveSponsorAction,
  addSponsorAction,
  uploadTournamentLogoAction,
} from '@/server/actions/admin-actions';
import { requirePortal } from '@/server/auth/web';
import { isAppError } from '@/server/lib/errors';
import { getCourtPlan } from '@/server/services/court-plan-service';
import { tournamentLogo } from '@/server/services/logo-service';
import { MAX_SPONSORS, tournamentSponsors } from '@/server/services/sponsor-service';
import { getTournament } from '@/server/services/tournament-service';
import { venueOptions } from '@/server/services/venue-service';

type Props = { params: Promise<{ locale: string; id: string }>; searchParams: SearchParams };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = await pageLocale(params);
  const t = await getTranslations({ locale, namespace: 'Admin.tournaments' });
  return { title: t('settingsLink'), robots: { index: false } };
}

/** A tournament's settings: details, logo and organisers; the overview keeps the progress. */
export default async function TournamentSettingsPage({ params, searchParams }: Props) {
  const locale = await pageLocale(params);
  const { id } = await params;
  const actor = await requirePortal(locale);
  const tournament = await getTournament(actor, id).catch((e) => {
    if (isAppError(e) && e.code === 'notFound') return null;
    throw e;
  });
  if (!tournament) notFound();
  const query = await searchParams;
  const status = firstParam(query.status);
  const t = await getTranslations('Admin');
  const isAdmin = actor.roles.includes('ADMIN');
  const logo = await tournamentLogo(tournament.id);
  const sponsors = await tournamentSponsors(tournament.id);
  const {
    id: planId,
    dates,
    defaults,
    maxCourts,
    plan,
    categories,
  } = await getCourtPlan(actor, tournament.id, locale);
  const description = (tournament.description ?? null) as LocalizedText | null;

  return (
    <>
      <PageHeader
        title={t('tournaments.settingsTitle', { tournament: tournament.name })}
        intro={t('tournaments.settingsIntro')}
      />
      <StatusNotice status={status} />

      <section
        id="logo"
        aria-labelledby="logo-title"
        className="space-y-3 rounded-lg border bg-card p-4 sm:p-6"
      >
        <h2 id="logo-title" className="text-lg font-semibold">
          {t('tournaments.logoTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('tournaments.logoIntro')}</p>
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- served by our own endpoint
          <img
            src={logo.url}
            alt={t('tournaments.logoAlt', { tournament: tournament.name })}
            width={Math.round((logo.width / logo.height) * 64)}
            height={64}
            className="h-16 w-auto max-w-full rounded border bg-white object-contain p-1"
          />
        ) : (
          <p className="text-sm">{t('tournaments.logoNone')}</p>
        )}
        <form
          action={uploadTournamentLogoAction.bind(null, locale, tournament.id)}
          className="flex flex-wrap items-end gap-3"
        >
          <label className="text-sm">
            <span className="block font-medium">{t('tournaments.logoFile')}</span>
            <input
              type="file"
              name="logo"
              accept="image/png,image/jpeg"
              required
              aria-describedby="logo-hint"
              className="mt-1 block text-sm file:mr-3 file:rounded-md file:border file:bg-secondary file:px-3 file:py-2 file:text-sm"
            />
          </label>
          <Button type="submit" variant="outline">
            {logo ? t('tournaments.logoReplace') : t('tournaments.logoUpload')}
          </Button>
        </form>
        <p id="logo-hint" className="text-sm text-muted-foreground">
          {t('tournaments.logoHint')}
        </p>
        {logo && (
          <form action={removeTournamentLogoAction.bind(null, locale, tournament.id)}>
            <Button type="submit" size="sm" variant="ghost" className="text-destructive">
              {t('tournaments.logoRemove')}
            </Button>
          </form>
        )}
      </section>

      <section
        id="sponsors"
        aria-labelledby="sponsors-title"
        className="scroll-mt-24 space-y-4 rounded-lg border bg-card p-4 sm:p-6"
      >
        <div>
          <h2 id="sponsors-title" className="text-lg font-semibold">
            {t('tournaments.sponsors')}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t('tournaments.sponsorsIntro', { max: MAX_SPONSORS })}
          </p>
        </div>
        {sponsors.length > 0 && (
          <ul className="divide-y border-y">
            {sponsors.map((s, i) => (
              <li key={s.id} className="flex items-center gap-3 py-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- served by our own endpoint */}
                <img
                  src={s.logoUrl}
                  alt=""
                  className="h-10 w-16 shrink-0 rounded border bg-white object-contain p-1"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{s.name}</p>
                  {s.url && <p className="truncate text-xs text-muted-foreground">{s.url}</p>}
                </div>
                {(['up', 'down'] as const).map((direction) => (
                  <QuickButton
                    key={direction}
                    size="sm"
                    variant="ghost"
                    disabled={direction === 'up' ? i === 0 : i === sponsors.length - 1}
                    action={moveSponsorAction.bind(null, tournament.id, s.id, direction)}
                    aria-label={t(
                      direction === 'up' ? 'tournaments.sponsorUp' : 'tournaments.sponsorDown',
                      { name: s.name },
                    )}
                  >
                    {direction === 'up' ? '↑' : '↓'}
                  </QuickButton>
                ))}
                <QuickButton
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  action={removeSponsorAction.bind(null, tournament.id, s.id)}
                  aria-label={t('tournaments.sponsorRemove', { name: s.name })}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </QuickButton>
              </li>
            ))}
          </ul>
        )}
        {sponsors.length < MAX_SPONSORS && (
          <QuickForm
            action={addSponsorAction.bind(null, tournament.id)}
            className="flex flex-wrap items-end gap-3"
          >
            <label className="text-sm">
              <span className="block font-medium">{t('tournaments.sponsorName')}</span>
              <input
                name="name"
                required
                maxLength={80}
                className="mt-1 block h-11 rounded-md border border-input bg-background px-3"
              />
            </label>
            <label className="text-sm">
              <span className="block font-medium">{t('tournaments.sponsorWebsite')}</span>
              <input
                name="url"
                inputMode="url"
                maxLength={300}
                placeholder="https://"
                className="mt-1 block h-11 rounded-md border border-input bg-background px-3"
              />
            </label>
            <label className="text-sm">
              <span className="block font-medium">{t('tournaments.sponsorLogo')}</span>
              <input
                type="file"
                name="logo"
                accept="image/png,image/jpeg"
                required
                className="mt-1 block text-sm file:mr-3 file:rounded-md file:border file:bg-secondary file:px-3 file:py-2 file:text-sm"
              />
            </label>
            <Button type="submit">{t('tournaments.sponsorAdd')}</Button>
          </QuickForm>
        )}
      </section>

      <section id="organisers" className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <div>
          <h2 className="text-lg font-semibold">{t('tournaments.organisers')}</h2>
          <p className="text-sm text-muted-foreground">{t('tournaments.organisersIntro')}</p>
        </div>
        {tournament.organisers.length === 0 && tournament.organiserInvites.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('tournaments.noOrganisers')}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {tournament.organisers.map((o) => (
              <li key={o.id} className="space-y-3 p-3">
                <div className="flex items-center justify-between gap-3">
                  <span>
                    {o.user.name}{' '}
                    <span className="text-sm text-muted-foreground">({o.user.email})</span>
                  </span>
                  {isAdmin && (
                    <form action={removeOrganiserAction.bind(null, locale, tournament.id)}>
                      <input type="hidden" name="userId" value={o.user.id} />
                      <Button type="submit" size="sm" variant="ghost">
                        {t('tournaments.removeOrganiser')}
                      </Button>
                    </form>
                  )}
                </div>
                {isAdmin && (
                  <form
                    action={setOrganiserRightsAction.bind(null, locale, tournament.id)}
                    className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm"
                  >
                    <input type="hidden" name="userId" value={o.user.id} />
                    {(
                      [
                        ['canManageEntries', o.canManageEntries, 'rightEntries'],
                        ['canManageDraws', o.canManageDraws, 'rightDraws'],
                        ['canEnterResults', o.canEnterResults, 'rightResults'],
                        ['canRefund', o.canRefund, 'rightRefund'],
                      ] as const
                    ).map(([name, checked, label]) => (
                      <label key={name} className="flex items-center gap-2">
                        <input type="checkbox" name={name} defaultChecked={checked} />
                        {t(`tournaments.${label}`)}
                      </label>
                    ))}
                    <Button type="submit" size="sm" variant="outline">
                      {t('tournaments.rightsSave')}
                    </Button>
                  </form>
                )}
              </li>
            ))}
            {tournament.organiserInvites.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 p-3">
                <span>
                  {i.email} <Badge tone="muted">{t('tournaments.pendingInvite')}</Badge>
                </span>
                {isAdmin && (
                  <form action={removeOrganiserAction.bind(null, locale, tournament.id)}>
                    <input type="hidden" name="inviteId" value={i.id} />
                    <Button type="submit" size="sm" variant="ghost">
                      {t('tournaments.removeOrganiser')}
                    </Button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        {isAdmin && <OrganiserForm locale={locale} tournamentId={tournament.id} />}
      </section>

      <section
        id="bookings"
        aria-labelledby="bookings-title"
        className="scroll-mt-24 space-y-4 rounded-lg border bg-card p-4 sm:p-6"
      >
        <div className="space-y-1">
          <h2 id="bookings-title" className="text-lg font-semibold">
            {t('courtPlan.title')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('courtPlan.intro')}</p>
          <p className="text-sm">
            <Link
              href={`/admin/court-hours?tournament=${tournament.id}`}
              className="underline underline-offset-4"
            >
              {t('courtPlan.checkInCourtHours')}
            </Link>
          </p>
        </div>
        <CourtBookingForm
          key={JSON.stringify([dates, defaults])}
          setup={{
            id: planId,
            dates,
            defaults,
            maxCourts,
            plan,
            categories: categories.map(({ id: eventId, name }) => ({ id: eventId, name })),
          }}
        />
      </section>

      <h2 id="edit" className="pt-2 text-lg font-semibold">
        {t('tournaments.details')}
      </h2>
      <TournamentForm
        locale={locale}
        tournamentId={tournament.id}
        isAdmin={isAdmin}
        venues={await venueOptions()}
        values={{
          name: tournament.name,
          type: tournament.type,
          venueId: tournament.venueId ?? '',
          startsOn: tournament.startsOn.toISOString().slice(0, 10),
          endsOn: tournament.endsOn.toISOString().slice(0, 10),
          dayStartTime: tournament.dayStartTime ?? '',
          dayEndTime: tournament.dayEndTime ?? '',
          matchMinutes: tournament.matchMinutes.toString(),
          singleGameMinutes: tournament.singleGameMinutes.toString(),
          noShowMinutes: tournament.noShowMinutes.toString(),
          restMinutes: tournament.restMinutes.toString(),
          registrationOpensAt: utcToAmsterdamLocal(tournament.registrationOpensAt),
          registrationClosesAt: utcToAmsterdamLocal(tournament.registrationClosesAt),
          withdrawalDeadline: utcToAmsterdamLocal(tournament.withdrawalDeadline),
          maxParticipants: tournament.maxParticipants?.toString() ?? '',
          maxEventsPerPlayer: tournament.maxEventsPerPlayer.toString(),
          courtsAvailable: tournament.courtsAvailable?.toString() ?? '',
          contactName: tournament.contactName ?? '',
          contactEmail: tournament.contactEmail ?? '',
          contactPhone: tournament.contactPhone ?? '',
          whatsappUrl: tournament.whatsappUrl ?? '',
          descriptionNl: description?.nl ?? '',
          descriptionEn: description?.en ?? '',
          onlinePayment: tournament.onlinePayment ? 'on' : 'off',
          partnerPaymentMode:
            tournament.partnerPaymentMode === 'INITIATOR_PAYS_ALL'
              ? 'INITIATOR_PAYS_ALL'
              : 'EACH_PAYS_OWN_SHARE',
          refundPolicy: tournament.refundPolicy,
          refundPercent: tournament.refundPercent.toString(),
          bundlePrices: tournament.bundlePricesCents.map(centsToEuroInput),
        }}
      />
    </>
  );
}
