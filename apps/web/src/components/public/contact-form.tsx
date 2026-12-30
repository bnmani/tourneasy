'use client';

import { CONTACT_MESSAGE_MAX, CONTACT_TIMES, CONTACT_TOPICS } from '@tourneasy/shared';
import type { AppLocale } from '@tourneasy/shared/i18n';
import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import {
  FormError,
  PhoneField,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from '@/components/forms/fields';
import { initialFormState } from '@/components/forms/form-state';
import { Link } from '@/i18n/navigation';
import { bindAction } from '@/lib/bind-action';
import { CONTACT_EMAIL } from '@/lib/site';
import { sendContactAction } from '@/server/actions/contact-actions';

export function ContactForm({
  locale,
  prefill,
}: {
  locale: AppLocale;
  prefill: { name: string; email: string; phone?: string | null } | null;
}) {
  const t = useTranslations('Contact');
  const [state, action] = useActionState(bindAction(sendContactAction, locale), initialFormState);
  const heading = 'font-heading text-3xl font-bold tracking-tight sm:text-4xl';

  if (state.ok) {
    return (
      <div role="status" className="space-y-4">
        <h1 className={heading}>{t('thanks', { name: String(state.values?.name ?? '') })}</h1>
        <p>{t('received', { phone: String(state.values?.phone ?? '') })}</p>
        <p className="rounded-md border border-brand bg-card px-4 py-3 font-medium">{t('spam')}</p>
      </div>
    );
  }

  const chosenTime = state.values?.bestTime ?? 'any';
  return (
    <>
      <h1 className={heading}>{t('title')}</h1>
      <p className="mt-3 text-muted-foreground">{t('intro')}</p>
      <form action={action} className="mt-6 space-y-4 rounded-lg border bg-card p-4 sm:p-6">
        <FormError state={state} />
        <TextField
          name="name"
          label={t('name')}
          state={state}
          required
          maxLength={100}
          autoComplete="name"
          defaultValue={prefill?.name}
        />
        <div className="space-y-1.5">
          <PhoneField
            key={String(state.values?.phone ?? '')}
            name="phone"
            label={t('phone')}
            state={state}
            required
            defaultValue={prefill?.phone}
          />
          <p className="text-sm text-muted-foreground">{t('phoneNote')}</p>
        </div>
        <TextField
          name="email"
          type="email"
          label={t('email')}
          state={state}
          required
          maxLength={254}
          autoComplete="email"
          defaultValue={prefill?.email}
        />
        <SelectField
          name="topic"
          label={t('topic')}
          state={state}
          required
          placeholder={t('choose')}
          options={CONTACT_TOPICS.map((v) => ({ value: v, label: t(`topics.${v}`) }))}
        />
        <fieldset key={String(chosenTime)}>
          <legend className="text-sm font-medium">{t('bestTime')}</legend>
          <div className="mt-1 flex flex-wrap gap-x-5">
            {CONTACT_TIMES.map((v) => (
              <label key={v} className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="bestTime"
                  value={v}
                  defaultChecked={v === chosenTime}
                  className="size-5 accent-primary"
                />
                {t(`times.${v}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <TextAreaField
          name="message"
          label={t('message')}
          state={state}
          required
          rows={5}
          maxLength={CONTACT_MESSAGE_MAX}
          placeholder={t('placeholder')}
        />
        {/* Spam trap: people never see or reach it. */}
        <div aria-hidden="true" className="hidden">
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </div>
        <p className="text-sm text-muted-foreground">
          {t.rich('privacy', {
            link: (chunks) => (
              <Link href="/privacy" className="underline underline-offset-4">
                {chunks}
              </Link>
            ),
          })}
        </p>
        <SubmitButton pendingLabel={t('sending')}>{t('send')}</SubmitButton>
      </form>
      <p className="mt-6 text-sm text-muted-foreground">
        {t('preferEmail')}{' '}
        <a href={`mailto:${CONTACT_EMAIL}`} className="underline underline-offset-4">
          {CONTACT_EMAIL}
        </a>
      </p>
    </>
  );
}
