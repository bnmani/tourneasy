/**
 * The public contact form: each message is emailed to us with reply-to set to the sender.
 * Nothing is stored (no inbox in the portal).
 */
import { prisma } from '@tourneasy/db';
import { contactMessageSchema, type ContactMessage } from '@tourneasy/shared';
import { CONTACT_EMAIL, isTestSite } from '@/lib/site';
import { sendMail } from '../email/mailer';
import { escapeHtml } from '../email/templates';
import { enforce, LIMITS } from '../lib/rate-limit';
import type { RequestMeta } from '../lib/request-meta';
import { parseInput } from '../lib/validation';
import type { Actor } from './session-service';

const TOPICS: Record<ContactMessage['topic'], string> = {
  organising: 'Organising a tournament',
  entry: 'My entry or payment',
  refund: 'A refund',
  account: 'My account',
  other: 'Something else',
};
const TIMES: Record<ContactMessage['bestTime'], string> = {
  any: 'Any time',
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
};

/** What a signed-in visitor doesn't have to type again. */
export async function contactPrefill(actor: Actor) {
  const user = await prisma.user.findUnique({
    where: { id: actor.userId },
    select: { name: true, email: true, playerProfile: { select: { phone: true } } },
  });
  return user && { name: user.name, email: user.email, phone: user.playerProfile?.phone };
}

export async function sendContactMessage(input: unknown, actor: Actor | null, meta: RequestMeta) {
  const data = parseInput(contactMessageSchema, input);
  await enforce(`contact:ip:${meta.ip ?? 'unknown'}`, LIMITS.contactPerIp);
  await enforce('contact:all', LIMITS.contactGlobal);

  const details = [
    `Name: ${data.name}`,
    `Phone: ${data.phone}`,
    `Email: ${data.email}`,
    `Asking about: ${TOPICS[data.topic]}`,
    `Best time to call: ${TIMES[data.bestTime]}`,
    `Language: ${data.locale === 'nl' ? 'Dutch' : 'English'}`,
    `Signed in: ${actor ? 'yes' : 'no'}`,
  ].join('\n');
  const text = `${details}\n\n${data.message}`;
  // Not held while sending is paused, and a failure reaches the visitor: nothing else keeps it.
  await sendMail(
    {
      to: CONTACT_EMAIL,
      replyTo: data.email,
      subject: `${isTestSite() ? '[Test] ' : ''}Contact form: ${TOPICS[data.topic]} (${data.name.replace(/\s+/g, ' ')})`,
      text,
      html: `<p style="font-family:Arial,sans-serif;line-height:1.5;white-space:pre-wrap">${escapeHtml(text)}</p>`,
    },
    { always: true },
  );
  return data;
}
