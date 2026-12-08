'use server';

import type { AppLocale } from '@tourneasy/shared/i18n';
import type { FormState } from '@/components/forms/form-state';
import { currentRequestMeta, getActor } from '../auth/web';
import { sendContactMessage } from '../services/contact-service';
import { formToObject, toFormState } from './form-utils';

export async function sendContactAction(
  locale: AppLocale,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const data = formToObject(formData);
  // Hidden field people never see: whoever fills it is a bot, and is told it worked.
  if (data.website) return { ok: true };
  try {
    const sent = await sendContactMessage(
      { ...data, locale },
      await getActor(),
      await currentRequestMeta(),
    );
    return { ok: true, values: { name: sent.name, phone: sent.phone } };
  } catch (error) {
    return toFormState(error, formData);
  }
}
