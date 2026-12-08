import { prisma } from '@tourneasy/db';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { outbox } from '@/server/email/mailer';
import { meta, resetDatabase } from '@/test/db';
import { sendContactMessage } from './contact-service';

const input = {
  name: 'Anne de Vries',
  phone: '06 12 34 56 78',
  email: 'Anne@Example.test',
  topic: 'refund',
  message: 'Where is my <refund>?',
  locale: 'en',
};

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

describe('contact form', () => {
  it('emails us with all details and reply-to the sender', async () => {
    await sendContactMessage(input, null, meta);
    const mail = outbox.at(-1)!;
    expect(mail.to).toBe('info@tourneasy.com');
    expect(mail.replyTo).toBe('anne@example.test');
    expect(mail.subject).toBe('Contact form: A refund (Anne de Vries)');
    expect(mail.text).toContain('Phone: +31612345678');
    expect(mail.text).toContain('Best time to call: Any time');
    expect(mail.html).toContain('&lt;refund&gt;');
  });

  it('needs a phone number and sends nothing without it', async () => {
    await expect(sendContactMessage({ ...input, phone: '' }, null, meta)).rejects.toMatchObject({
      code: 'validation',
      details: { fields: { phone: 'required' } },
    });
    expect(outbox).toHaveLength(0);
  });

  it('stops one visitor after five messages an hour', async () => {
    for (let i = 0; i < 5; i += 1) await sendContactMessage(input, null, meta);
    await expect(sendContactMessage(input, null, meta)).rejects.toMatchObject({
      code: 'rateLimited',
    });
    expect(outbox).toHaveLength(5);
  });
});
