/** The public contact form. Error messages are translation keys under `Errors`. */
import { z } from 'zod';
import { locales } from '../i18n';
import { emailSchema, personNameSchema, phoneSchema } from './auth';

export const CONTACT_TOPICS = ['organising', 'entry', 'refund', 'account', 'other'] as const;
export const CONTACT_TIMES = ['any', 'morning', 'afternoon', 'evening'] as const;
export const CONTACT_MESSAGE_MAX = 3000;

export const contactMessageSchema = z.object({
  name: personNameSchema(100),
  phone: phoneSchema,
  email: emailSchema,
  topic: z.enum(CONTACT_TOPICS, { error: 'required' }),
  bestTime: z.enum(CONTACT_TIMES).default('any'),
  message: z
    .string({ error: 'required' })
    .trim()
    .min(1, 'required')
    .max(CONTACT_MESSAGE_MAX, 'tooLong'),
  locale: z.enum(locales),
});
export type ContactMessage = z.infer<typeof contactMessageSchema>;
