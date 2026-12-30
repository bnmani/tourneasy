'use client';

import {
  NEW_VENUE,
  PARTNER_PAYMENT_MODES,
  PROVINCES,
  REFUND_POLICIES,
  TOURNAMENT_TYPES,
} from '@tourneasy/shared/schemas';
import type { AppLocale } from '@tourneasy/shared/i18n';
import { useTranslations } from 'next-intl';
import { useActionState, useState } from 'react';
import {
  FormError,
  FormSection,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from '@/components/forms/fields';
import { InfoTip } from '@/components/forms/info-tip';
import { initialFormState } from '@/components/forms/form-state';
import { bindAction } from '@/lib/bind-action';
import { saveTournamentAction } from '@/server/actions/admin-actions';

export type TournamentFormValues = {
  name: string;
  type: 'SELF' | 'THIRD_PARTY';
  venueId: string;
  startsOn: string;
  endsOn: string;
  dayStartTime: string;
  dayEndTime: string;
  matchMinutes: string;
  singleGameMinutes?: string;
  noShowMinutes?: string;
  restMinutes: string;
  registrationOpensAt: string;
  registrationClosesAt: string;
  withdrawalDeadline: string;
  maxParticipants: string;
  maxEventsPerPlayer: string;
  courtsAvailable: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  whatsappUrl: string;
  descriptionNl: string;
  descriptionEn: string;
  onlinePayment: 'on' | 'off';
  partnerPaymentMode: (typeof PARTNER_PAYMENT_MODES)[number];
  refundPolicy: (typeof REFUND_POLICIES)[number];
  refundPercent: string;
  /** Euro amounts ("15,00") for 1, 2, 3 … categories. */
  bundlePrices: string[];
};

export function TournamentForm({
  locale,
  tournamentId,
  values,
  venues,
  isAdmin,
}: {
  locale: AppLocale;
  tournamentId: string | null;
  values: Partial<TournamentFormValues>;
  venues: { id: string; name: string; city: string; numberOfCourts: number }[];
  isAdmin: boolean;
}) {
  const t = useTranslations('Admin.tournaments');
  const ta = useTranslations('Admin');
  const tt = useTranslations('TournamentTypes');
  const tv = useTranslations('Admin.venues');
  const tp = useTranslations('Provinces');
  const [state, action] = useActionState(
    bindAction(saveTournamentAction, locale, tournamentId),
    initialFormState,
  );
  // React resets the form after each submit: radio defaults follow the last submitted choice.
  const submittedType = state.values?.type as TournamentFormValues['type'] | undefined;
  const defaultType = submittedType ?? values.type ?? 'SELF';
  const [type, setType] = useState(defaultType);
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    setType(defaultType);
  }
  const submittedVenue = state.values?.venueId;
  const [venueId, setVenueId] = useState(
    (typeof submittedVenue === 'string' ? submittedVenue : values.venueId) ?? '',
  );
  const submittedMax = state.values?.maxEventsPerPlayer;
  const [maxEvents, setMaxEvents] = useState(
    Number((typeof submittedMax === 'string' ? submittedMax : values.maxEventsPerPlayer) ?? 3),
  );
  const tz = t('timezoneHint');

  return (
    <form action={action} className="space-y-6" noValidate>
      <FormError state={state} />

      <FormSection title={t('sectionBasics')}>
        <TextField
          name="name"
          label={t('name')}
          state={state}
          required
          defaultValue={values.name}
          maxLength={120}
        />
        {isAdmin ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('type')}</legend>
            <div className="flex flex-col gap-2 sm:flex-row">
              {TOURNAMENT_TYPES.map((value) => (
                <label
                  key={value}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-secondary"
                >
                  <input
                    type="radio"
                    name="type"
                    value={value}
                    defaultChecked={defaultType === value}
                    onChange={() => setType(value)}
                    className="size-4 accent-primary"
                  />
                  {tt(value)}
                </label>
              ))}
            </div>
          </fieldset>
        ) : (
          <input type="hidden" name="type" value={type} />
        )}
        {isAdmin && type === 'THIRD_PARTY' && !tournamentId && (
          <TextField
            name="organiserEmail"
            type="email"
            label={t('organiserEmail')}
            hint={t('organiserEmailHint')}
            state={state}
            required
            defaultValue={values.contactEmail}
          />
        )}
        <div
          onChange={(e) => {
            const target = e.target;
            if (target instanceof HTMLSelectElement && target.name === 'venueId')
              setVenueId(target.value);
          }}
        >
          <SelectField
            name="venueId"
            label={t('venue')}
            state={state}
            defaultValue={values.venueId}
            placeholder={t('noVenue')}
            options={[
              ...venues.map((v) => ({ value: v.id, label: `${v.name}, ${v.city}` })),
              ...(isAdmin ? [{ value: NEW_VENUE, label: t('newVenue') }] : []),
            ]}
          />
        </div>
        {isAdmin && venueId === NEW_VENUE && (
          <fieldset className="space-y-4 rounded-md border bg-secondary/40 p-4">
            <legend className="px-1 text-sm font-medium">{t('newVenueTitle')}</legend>
            <p className="text-sm text-muted-foreground">{t('newVenueHint')}</p>
            <TextField
              name="newVenue.name"
              label={tv('name')}
              state={state}
              required
              maxLength={120}
            />
            <div className="grid gap-4 sm:grid-cols-[1fr_minmax(8rem,auto)]">
              <TextField
                name="newVenue.street"
                label={tv('street')}
                state={state}
                required
                autoComplete="address-line1"
              />
              <TextField
                name="newVenue.houseNumber"
                label={tv('houseNumber')}
                state={state}
                required
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
              <TextField
                name="newVenue.postcode"
                label={tv('postcode')}
                state={state}
                required
                autoComplete="postal-code"
              />
              <TextField
                name="newVenue.city"
                label={tv('city')}
                state={state}
                required
                autoComplete="address-level2"
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                name="newVenue.province"
                label={tv('province')}
                state={state}
                required
                placeholder="—"
                options={PROVINCES.map((p) => ({ value: p, label: tp(p) }))}
              />
              <TextField
                name="newVenue.numberOfCourts"
                type="number"
                min={1}
                max={60}
                label={tv('numberOfCourts')}
                state={state}
                required
                inputMode="numeric"
              />
            </div>
          </fieldset>
        )}
      </FormSection>

      <FormSection title={t('sectionDates')}>
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField
            name="startsOn"
            type="date"
            label={t('startsOn')}
            state={state}
            required
            defaultValue={values.startsOn}
          />
          <TextField
            name="endsOn"
            type="date"
            label={t('endsOn')}
            state={state}
            required
            defaultValue={values.endsOn}
          />
          <TextField
            name="dayStartTime"
            type="time"
            label={t('dayStartTime')}
            hint={tz}
            state={state}
            defaultValue={values.dayStartTime}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField
            name="dayEndTime"
            type="time"
            label={t('dayEndTime')}
            hint={t('dayEndTimeHint')}
            state={state}
            defaultValue={values.dayEndTime}
          />
          <TextField
            name="matchMinutes"
            type="number"
            min={10}
            max={120}
            label={t('matchMinutes')}
            hint={t('matchMinutesHint')}
            state={state}
            defaultValue={values.matchMinutes ?? '30'}
            inputMode="numeric"
          />
          <TextField
            name="singleGameMinutes"
            type="number"
            min={5}
            max={120}
            label={t('singleGameMinutes')}
            hint={t('singleGameMinutesHint')}
            state={state}
            defaultValue={values.singleGameMinutes ?? '15'}
            inputMode="numeric"
          />
          <TextField
            name="restMinutes"
            type="number"
            min={0}
            max={180}
            label={t('restMinutes')}
            hint={t('restMinutesHint')}
            state={state}
            defaultValue={values.restMinutes ?? '20'}
            inputMode="numeric"
          />
          <TextField
            name="noShowMinutes"
            type="number"
            min={0}
            max={120}
            label={t('noShowMinutes')}
            hint={t('noShowMinutesHint')}
            state={state}
            defaultValue={values.noShowMinutes ?? '10'}
            inputMode="numeric"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField
            name="registrationOpensAt"
            type="datetime-local"
            label={t('registrationOpensAt')}
            hint={tz}
            state={state}
            required
            defaultValue={values.registrationOpensAt}
          />
          <TextField
            name="registrationClosesAt"
            type="datetime-local"
            label={t('registrationClosesAt')}
            hint={tz}
            state={state}
            required
            defaultValue={values.registrationClosesAt}
          />
          <TextField
            name="withdrawalDeadline"
            type="datetime-local"
            label={t('withdrawalDeadline')}
            hint={tz}
            state={state}
            required
            defaultValue={values.withdrawalDeadline}
          />
        </div>
      </FormSection>

      <FormSection title={t('sectionCapacity')}>
        {/* One label may wrap or carry an info icon: equal label rows keep the boxes level. */}
        <div className="grid gap-4 sm:grid-cols-3 sm:[&_[data-label-row]]:min-h-10 sm:[&_[data-label-row]]:items-end">
          <TextField
            name="maxParticipants"
            type="number"
            min={2}
            max={5000}
            label={t('maxParticipants')}
            state={state}
            defaultValue={values.maxParticipants}
            inputMode="numeric"
          />
          <div
            onChange={(e) => {
              if (e.target instanceof HTMLSelectElement) setMaxEvents(Number(e.target.value));
            }}
          >
            <SelectField
              name="maxEventsPerPlayer"
              label={t('maxEventsPerPlayer')}
              state={state}
              required
              defaultValue={values.maxEventsPerPlayer ?? '3'}
              options={['1', '2', '3', '4', '5'].map((n) => ({ value: n, label: n }))}
            />
          </div>
          <TextField
            name="courtsAvailable"
            type="number"
            min={1}
            max={60}
            label={t('courtsAvailable')}
            hint={t('courtsAvailableHint')}
            state={state}
            defaultValue={values.courtsAvailable}
            inputMode="numeric"
          />
        </div>
      </FormSection>

      <FormSection title={t('sectionPayment')}>
        <SelectField
          name="onlinePayment"
          label={t('onlinePayment')}
          hint={t('onlinePaymentHint')}
          state={state}
          required
          defaultValue={values.onlinePayment ?? 'on'}
          options={[
            { value: 'on', label: t('onlinePaymentOn') },
            { value: 'off', label: t('onlinePaymentOff') },
          ]}
        />
        <fieldset className="space-y-3" aria-describedby="bundle-hint">
          <legend className="relative flex items-center gap-1 text-sm font-medium">
            {t('bundleTitle')}
            <InfoTip id="bundle-hint" text={t('bundleHint')} />
          </legend>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            {Array.from({ length: maxEvents }, (_, i) => (
              <TextField
                key={i}
                name={`bundlePrices.${i}`}
                label={t('bundleTier', { count: i + 1 })}
                state={state}
                defaultValue={values.bundlePrices?.[i]}
              />
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-3">
          <SelectField
            name="partnerPaymentMode"
            label={t('partnerPaymentMode')}
            state={state}
            required
            defaultValue={values.partnerPaymentMode ?? 'EACH_PAYS_OWN_SHARE'}
            options={PARTNER_PAYMENT_MODES.map((m) => ({
              value: m,
              label: t(`partnerPayment${m}`),
            }))}
          />
          <SelectField
            name="refundPolicy"
            label={t('refundPolicy')}
            state={state}
            required
            defaultValue={values.refundPolicy ?? 'ADMIN_APPROVAL'}
            options={REFUND_POLICIES.map((p) => ({ value: p, label: t(`refund${p}`) }))}
          />
          <TextField
            name="refundPercent"
            type="number"
            min={0}
            max={100}
            label={t('refundPercent')}
            hint={t('refundPercentHint')}
            state={state}
            defaultValue={values.refundPercent ?? '100'}
            inputMode="numeric"
          />
        </div>
      </FormSection>

      <FormSection title={t('sectionContact')}>
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField
            name="contactName"
            label={t('contactName')}
            state={state}
            defaultValue={values.contactName}
          />
          <TextField
            name="contactEmail"
            type="email"
            label={t('contactEmail')}
            state={state}
            defaultValue={values.contactEmail}
          />
          <TextField
            name="contactPhone"
            type="tel"
            label={t('contactPhone')}
            state={state}
            defaultValue={values.contactPhone}
          />
        </div>
        <TextField
          name="whatsappUrl"
          type="url"
          label={t('whatsappUrl')}
          hint={t('whatsappHint')}
          state={state}
          defaultValue={values.whatsappUrl}
          maxLength={300}
        />
      </FormSection>

      <FormSection title={t('sectionDescription')}>
        <TextAreaField
          name="descriptionNl"
          label={t('descriptionNl')}
          state={state}
          defaultValue={values.descriptionNl}
          rows={5}
          maxLength={5000}
        />
        <TextAreaField
          name="descriptionEn"
          label={t('descriptionEn')}
          state={state}
          defaultValue={values.descriptionEn}
          rows={5}
          maxLength={5000}
        />
      </FormSection>

      <SubmitButton size="lg">{ta('save')}</SubmitButton>
    </form>
  );
}
