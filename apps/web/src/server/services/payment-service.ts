/**
 * Online payment of entry fees (Phase 5, D51): one Order per checkout (a player's unpaid shares
 * in one tournament), paid with a Stripe PaymentIntent. The webhook is the source of truth;
 * `reconcileOrder` asks Stripe directly so the result page is right even before the webhook
 * arrives. Applying a payment is idempotent.
 */
import { Prisma, prisma, type OrderStatus, type PaymentMethod } from '@tourneasy/db';
import { checkoutSchema, formatEuro, manualPaymentSchema } from '@tourneasy/shared';
import type { AppLocale } from '@tourneasy/shared/i18n';
import { sendMailSafely } from '../email/mailer';
import { renderEmail } from '../email/templates';
import { writeAudit } from '../lib/audit';
import { AppError } from '../lib/errors';
import type { RequestMeta } from '../lib/request-meta';
import { appUrl } from '../lib/urls';
import { pageSize, parseInput } from '../lib/validation';
import {
  getGateway,
  type GatewayEvent,
  type GatewayIntent,
  type PaymentGateway,
} from '../payments/gateway';
import { amountsDue, HOLD_MINUTES } from '../payments/pricing';
import { applyFoodIntent } from './food-service';
import { assertAdmin, assertCan, assertCanManageTournament, assertOwner } from './permissions';
import { applyPackageIntent } from './pricing-service';
import { discounted, resolveCode } from './entry-discount-service';
import { refundsForCancelledRegistration, applyRefundUpdate } from './refund-service';
import { eventText, fullName } from './registration-service';
import type { Actor } from './session-service';

async function requireGateway(): Promise<PaymentGateway> {
  const gateway = await getGateway();
  if (!gateway) throw new AppError('paymentsUnavailable');
  return gateway;
}

async function nextOrderNumber(tx: Prisma.TransactionClient, now: Date) {
  const [row] = await tx.$queryRaw<{ n: bigint }[]>`SELECT nextval('order_number_seq') AS n`;
  return `${now.getUTCFullYear()}-${String(row!.n).padStart(6, '0')}`;
}

const shareSelect = {
  id: true,
  role: true,
  active: true,
  paymentStatus: true,
  playerId: true,
  player: { select: { firstName: true, lastNamePrefix: true, lastName: true, userId: true } },
  registration: {
    select: {
      id: true,
      status: true,
      holdExpiresAt: true,
      event: {
        select: {
          id: true,
          discipline: true,
          name: true,
          feeCents: true,
          ageCategory: { select: { code: true, name: true } },
          levelClass: { select: { code: true } },
          tournament: {
            select: {
              id: true,
              name: true,
              partnerPaymentMode: true,
              endsOn: true,
              onlinePayment: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.RegistrationParticipantSelect;
type ShareRow = Prisma.RegistrationParticipantGetPayload<{ select: typeof shareSelect }>;

// ── Checkout ───────────────────────────────────────────────────────────────────────

export async function createCheckout(actor: Actor, input: unknown, now = new Date()) {
  const gateway = await requireGateway();
  const { participantIds, code } = parseInput(checkoutSchema, input);
  const me = await prisma.playerProfile.findFirst({
    where: { userId: actor.userId, deletedAt: null },
    select: { id: true, user: { select: { email: true, locale: true } } },
  });
  if (!me) throw new AppError('noPlayerProfile');
  const shares = await prisma.registrationParticipant.findMany({
    where: { id: { in: [...new Set(participantIds)] } },
    select: shareSelect,
  });
  const payable = (s: ShareRow) =>
    s.playerId === me.id &&
    s.active &&
    s.paymentStatus === 'UNPAID' &&
    (s.registration.status === 'PENDING' || s.registration.status === 'CONFIRMED') &&
    s.registration.event.feeCents > 0;
  if (shares.length !== new Set(participantIds).size || !shares.every(payable))
    throw new AppError('validation', { fields: { participantIds: 'invalid' } });
  const tournamentIds = new Set(shares.map((s) => s.registration.event.tournament.id));
  if (tournamentIds.size !== 1)
    throw new AppError('validation', { fields: { participantIds: 'invalid' } });
  const tournament = shares[0]!.registration.event.tournament;
  if (!tournament.onlinePayment) throw new AppError('paymentsUnavailable');

  // Re-opening the payment window reuses the open order for the same shares.
  const open = await prisma.order.findFirst({
    where: {
      userId: actor.userId,
      tournamentId: tournament.id,
      status: 'PENDING',
      expiresAt: { gt: now },
      items: { every: { participantId: { in: participantIds } } },
    },
    select: {
      id: true,
      orderNumber: true,
      totalCents: true,
      items: { select: { participantId: true } },
      payments: {
        where: { status: { in: ['REQUIRES_PAYMENT', 'PROCESSING'] } },
        select: { stripePaymentIntentId: true },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
  // A code changes the amount: then a new order instead of the open one.
  if (
    !code &&
    open &&
    open.items.length === shares.length &&
    open.payments[0]?.stripePaymentIntentId
  ) {
    const intent = await gateway.retrieveIntent(open.payments[0].stripePaymentIntentId);
    if (intent.status === 'requires_payment' && intent.clientSecret) {
      return {
        orderId: open.id,
        orderNumber: open.orderNumber,
        amountCents: open.totalCents,
        clientSecret: intent.clientSecret,
        publishableKey: gateway.publishableKey,
      };
    }
  }

  // Amounts include the multi-category discount (D52), then a discount code (D111).
  const due = await amountsDue(me.id, tournament.id);
  const discount = code ? await resolveCode(code, tournament.id, me.id, now) : null;
  const full = shares.map((s) => due.get(s.id) ?? s.registration.event.feeCents);
  const lines = shares.map((s, i) => ({
    participantId: s.id,
    registrationId: s.registration.id,
    amountCents: discount ? discounted(full[i]!, discount.percent) : full[i]!,
    description: `${eventText(s.registration.event, actor.locale)} · ${fullName(s.player)}`,
  }));
  const total = lines.reduce((n, l) => n + l.amountCents, 0);
  const discountCents = full.reduce((n, a) => n + a, 0) - total;
  if (total === 0 && discount) {
    // A 100% code: paid with nothing to pay, the discount kept for the accounts.
    await prisma.$transaction(async (tx) => {
      await tx.order.create({
        data: {
          orderNumber: await nextOrderNumber(tx, now),
          userId: actor.userId,
          tournamentId: tournament.id,
          status: 'PAID',
          paidAt: now,
          subtotalCents: 0,
          totalCents: 0,
          discountCents,
          discountCodeId: discount.id,
          expiresAt: now,
          idempotencyKey: crypto.randomUUID(),
          items: { create: lines },
        },
      });
      for (const l of lines) {
        await tx.registrationParticipant.update({
          where: { id: l.participantId },
          data: { paymentStatus: 'PAID' },
        });
        await tx.registration.updateMany({
          where: { id: l.registrationId, status: 'PENDING' },
          data: { status: 'CONFIRMED', confirmedAt: now, holdExpiresAt: null },
        });
      }
    });
    return {
      orderId: null,
      orderNumber: null,
      amountCents: 0,
      clientSecret: null,
      publishableKey: gateway.publishableKey,
    };
  }
  if (total === 0) {
    // Fully covered by the discount: nothing to pay online.
    await settleWithoutPayment(lines, now);
    return {
      orderId: null,
      orderNumber: null,
      amountCents: 0,
      clientSecret: null,
      publishableKey: gateway.publishableKey,
    };
  }
  // The order lives as long as the shortest hold among its entries (at least the hold time).
  const holds = shares
    .map((s) => s.registration.holdExpiresAt?.getTime())
    .filter((t): t is number => typeof t === 'number');
  const expiresAt = new Date(
    holds.length ? Math.min(...holds) : now.getTime() + HOLD_MINUTES * 60_000,
  );

  const order = await prisma.$transaction(async (tx) => {
    const created = await tx.order.create({
      data: {
        orderNumber: await nextOrderNumber(tx, now),
        userId: actor.userId,
        tournamentId: tournament.id,
        subtotalCents: total,
        totalCents: total,
        discountCents,
        discountCodeId: discount?.id ?? null,
        expiresAt,
        idempotencyKey: crypto.randomUUID(),
        items: { create: lines },
      },
    });
    return created;
  });
  const intent = await gateway.createIntent({
    amountCents: total,
    description: `Tourneasy ${order.orderNumber} · ${tournament.name}`,
    metadata: { orderId: order.id, orderNumber: order.orderNumber },
    idempotencyKey: `order-${order.id}`,
    receiptEmail: me.user?.email,
  });
  await prisma.payment.create({
    data: { orderId: order.id, stripePaymentIntentId: intent.id, amountCents: total },
  });
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    amountCents: total,
    clientSecret: intent.clientSecret!,
    publishableKey: gateway.publishableKey,
  };
}

/** Shares that cost nothing after the discount are confirmed without a payment. */
async function settleWithoutPayment(
  lines: { participantId: string; registrationId: string }[],
  now: Date,
) {
  await prisma.$transaction(async (tx) => {
    for (const l of lines) {
      await tx.registrationParticipant.update({
        where: { id: l.participantId },
        data: { paymentStatus: 'WAIVED' },
      });
      await tx.registration.updateMany({
        where: { id: l.registrationId, status: 'PENDING' },
        data: { status: 'CONFIRMED', confirmedAt: now, holdExpiresAt: null },
      });
    }
  });
}

/** Sum of what is still owed, per player and tournament so discounts are applied. */
async function outstandingTotal(shares: ShareRow[]) {
  const groups = new Map<string, { playerId: string; tournamentId: string; ids: string[] }>();
  for (const s of shares) {
    const key = `${s.playerId}:${s.registration.event.tournament.id}`;
    const g = groups.get(key) ?? {
      playerId: s.playerId,
      tournamentId: s.registration.event.tournament.id,
      ids: [],
    };
    g.ids.push(s.id);
    groups.set(key, g);
  }
  let total = 0;
  for (const g of groups.values()) {
    const due = await amountsDue(g.playerId, g.tournamentId);
    for (const id of g.ids) total += due.get(id) ?? 0;
  }
  return total;
}

/** Unpaid shares per player and tournament, with what each still owes (D111). */
async function outstandingByPlayer(shares: ShareRow[]) {
  const groups = new Map<
    string,
    { key: string; playerId: string; tournament: { id: string; name: string }; shares: ShareRow[] }
  >();
  for (const s of shares) {
    const t = s.registration.event.tournament;
    const key = `${t.id}:${s.playerId}`;
    const g = groups.get(key) ?? { key, playerId: s.playerId, tournament: t, shares: [] };
    g.shares.push(s);
    groups.set(key, g);
  }
  const rows = [];
  for (const g of groups.values()) {
    const due = await amountsDue(g.playerId, g.tournament.id);
    rows.push({
      key: g.key,
      player: g.shares[0]!.player,
      tournament: { id: g.tournament.id, name: g.tournament.name },
      lines: g.shares.map((s) => ({
        participantId: s.id,
        event: s.registration.event,
        amountCents: due.get(s.id) ?? s.registration.event.feeCents,
      })),
    });
  }
  return rows
    .map((r) => ({ ...r, dueCents: r.lines.reduce((n, l) => n + l.amountCents, 0) }))
    .sort((a, b) => fullName(a.player).localeCompare(fullName(b.player)));
}

// ── Applying payment results ───────────────────────────────────────────────────────

const METHOD: Record<string, PaymentMethod> = {
  IDEAL: 'IDEAL',
  CARD: 'CARD',
  BANCONTACT: 'BANCONTACT',
  OTHER: 'OTHER',
};

/** Brings our records in line with a PaymentIntent. Safe to call any number of times. */
export async function applyIntent(intent: GatewayIntent, now = new Date()) {
  const payment = await prisma.payment.findUnique({
    where: { stripePaymentIntentId: intent.id },
    select: { id: true, status: true, orderId: true, order: { select: { status: true } } },
  });
  if (!payment) return null;
  if (intent.status === 'processing' && payment.status === 'REQUIRES_PAYMENT') {
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'PROCESSING' } });
    return 'PROCESSING';
  }
  if (intent.status === 'failed' || intent.status === 'canceled') {
    if (payment.status !== 'SUCCEEDED') {
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: intent.status === 'failed' ? 'FAILED' : 'CANCELED',
          failureReason: intent.lastError,
        },
      });
    }
    return 'FAILED';
  }
  if (intent.status !== 'succeeded' || payment.status === 'SUCCEEDED') return payment.status;

  const lateRegistrations: string[] = [];
  await prisma.$transaction(async (tx) => {
    // Lock the payment row so a webhook and a reconcile can't both book the payment.
    await tx.$queryRaw`SELECT id FROM "Payment" WHERE id = ${payment.id}::uuid FOR UPDATE`;
    const fresh = await tx.payment.findUniqueOrThrow({
      where: { id: payment.id },
      select: { status: true },
    });
    if (fresh.status === 'SUCCEEDED') return;
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 'SUCCEEDED',
        method: intent.method ? METHOD[intent.method] : null,
        succeededAt: now,
      },
    });
    await tx.order.update({
      where: { id: payment.orderId },
      data: { status: 'PAID', paidAt: now },
    });
    const items = await tx.orderItem.findMany({
      where: { orderId: payment.orderId },
      select: {
        participantId: true,
        registrationId: true,
        registration: {
          select: {
            status: true,
            event: {
              select: { discipline: true, tournament: { select: { partnerPaymentMode: true } } },
            },
          },
        },
        participant: { select: { role: true } },
      },
    });
    for (const item of items) {
      await tx.registrationParticipant.update({
        where: { id: item.participantId },
        data: { paymentStatus: 'PAID' },
      });
      const reg = item.registration;
      if (reg.status === 'PENDING') {
        await tx.registration.update({
          where: { id: item.registrationId },
          data: { status: 'CONFIRMED', confirmedAt: now, holdExpiresAt: null },
        });
      } else if (reg.status === 'CANCELLED') {
        // Paid after the hold lapsed: the place is gone, so the money goes back.
        lateRegistrations.push(item.registrationId);
      }
      // The entrant paid for both: the partner's share is covered.
      if (
        item.participant.role === 'PRIMARY' &&
        reg.event.tournament.partnerPaymentMode === 'INITIATOR_PAYS_ALL'
      ) {
        await tx.registrationParticipant.updateMany({
          where: { registrationId: item.registrationId, role: 'PARTNER', paymentStatus: 'UNPAID' },
          data: { paymentStatus: 'PAID_BY_PARTNER' },
        });
      }
    }
    await writeAudit(tx, {
      actorId: null,
      action: 'payment.succeeded',
      entityType: 'Order',
      entityId: payment.orderId,
      after: { amountCents: intent.amountCents, method: intent.method },
    });
  });
  for (const registrationId of lateRegistrations) {
    await refundsForCancelledRegistration(registrationId, 'full', null);
  }
  await sendReceipt(payment.orderId);
  return 'SUCCEEDED';
}

/** Asks the gateway for the current state of an order's payment and applies it. */
export async function reconcileOrder(orderId: string, actor: Actor) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      userId: true,
      status: true,
      orderNumber: true,
      totalCents: true,
      tournament: { select: { name: true, slug: true } },
      payments: {
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { stripePaymentIntentId: true },
      },
    },
  });
  // Only the buyer sees their order (and can make us ask Stripe about it).
  if (!order || order.userId !== actor.userId) throw new AppError('notFound');
  const gateway = await getGateway();
  const intentId = order.payments[0]?.stripePaymentIntentId;
  if (gateway && intentId && order.status === 'PENDING') {
    await applyIntent(await gateway.retrieveIntent(intentId));
  }
  const fresh = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      status: true,
      payments: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true } },
    },
  });
  return {
    orderNumber: order.orderNumber,
    totalCents: order.totalCents,
    tournament: order.tournament,
    status: fresh.status as OrderStatus,
    paymentStatus: fresh.payments[0]?.status ?? null,
  };
}

/** Stripe webhook: verified, recorded once (StripeEvent) and applied. */
export async function handleWebhook(rawBody: string, signature: string) {
  const gateway = await requireGateway();
  let event: GatewayEvent;
  try {
    event = gateway.parseWebhook(rawBody, signature);
  } catch (error) {
    // Usually the webhook secret belongs to another endpoint or mode (test vs live).
    console.warn('[payments] webhook refused: signature check failed', {
      reason: error instanceof Error ? error.message.slice(0, 160) : 'error',
    });
    throw new AppError('validation', { fields: { signature: 'invalid' } });
  }
  const seen = await prisma.stripeEvent.findUnique({ where: { id: event.id } });
  if (seen?.processedAt) return { duplicate: true };
  if (!seen) {
    await prisma.stripeEvent.create({
      data: { id: event.id, type: event.type, payload: event.raw as Prisma.InputJsonValue },
    });
  }
  try {
    if (event.intent && event.type.startsWith('payment_intent.')) {
      // Entry orders first; otherwise a package purchase or a food order (D87).
      const handled = await applyIntent(event.intent);
      if (handled === null && !(await applyPackageIntent(event.intent)))
        await applyFoodIntent(event.intent);
    }
    if (event.refund?.id && event.type.startsWith('refund.'))
      await applyRefundUpdate(event.refund.id, event.refund.status);
    await prisma.stripeEvent.update({
      where: { id: event.id },
      data: { processedAt: new Date(), error: null },
    });
  } catch (error) {
    await prisma.stripeEvent.update({
      where: { id: event.id },
      data: { error: error instanceof Error ? error.message.slice(0, 500) : 'error' },
    });
    throw error;
  }
  return { duplicate: false };
}

async function sendReceipt(orderId: string) {
  const order = await prisma.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      orderNumber: true,
      totalCents: true,
      paidAt: true,
      tournament: { select: { name: true } },
      user: { select: { email: true, name: true, locale: true } },
      items: { select: { description: true, amountCents: true } },
      payments: { where: { status: 'SUCCEEDED' }, take: 1, select: { method: true } },
    },
  });
  const locale = order.user.locale as AppLocale;
  await sendMailSafely(
    await renderEmail(order.user.email, locale, {
      kind: 'paymentReceipt',
      name: order.user.name.split(' ')[0] ?? order.user.name,
      tournament: order.tournament.name,
      orderNumber: order.orderNumber,
      lines: order.items.map((i) => `${i.description}: ${formatEuro(i.amountCents, locale)}`),
      total: formatEuro(order.totalCents, locale),
      method: order.payments[0]?.method ?? 'OTHER',
      url: appUrl(locale, '/account?tab=upcoming'),
    }),
  );
}

// ── Desk payments (organisers) ─────────────────────────────────────────────────────

/** Records a share as paid at the desk (cash, bank transfer): an order with a MANUAL payment. */
export async function markShareAsPaid(
  actor: Actor,
  input: unknown,
  meta: RequestMeta,
  now = new Date(),
) {
  const { participantId, code } = parseInput(manualPaymentSchema, input);
  const share = await prisma.registrationParticipant.findUnique({
    where: { id: participantId },
    select: shareSelect,
  });
  if (!share) throw new AppError('notFound');
  const tournament = share.registration.event.tournament;
  await assertCan(actor, tournament.id, 'entries');
  if (share.paymentStatus !== 'UNPAID' || !share.active) throw new AppError('statusTransition');
  const full =
    (await amountsDue(share.playerId, tournament.id)).get(share.id) ??
    share.registration.event.feeCents;
  // A discount code given at the desk (D111).
  const discount = code ? await resolveCode(code, tournament.id, share.playerId, now) : null;
  const amount = discount ? discounted(full, discount.percent) : full;
  const payer = share.player.userId ?? actor.userId;
  await prisma.$transaction(async (tx) => {
    const order = await tx.order.create({
      data: {
        orderNumber: await nextOrderNumber(tx, now),
        userId: payer,
        tournamentId: tournament.id,
        status: 'PAID',
        paidAt: now,
        subtotalCents: amount,
        totalCents: amount,
        discountCents: full - amount,
        discountCodeId: discount?.id ?? null,
        expiresAt: now,
        idempotencyKey: crypto.randomUUID(),
        items: {
          create: {
            participantId: share.id,
            registrationId: share.registration.id,
            amountCents: amount,
            description: `${eventText(share.registration.event, 'nl')} · ${fullName(share.player)}`,
          },
        },
      },
    });
    await tx.payment.create({
      data: {
        orderId: order.id,
        amountCents: amount,
        status: 'SUCCEEDED',
        method: 'MANUAL',
        succeededAt: now,
        recordedById: actor.userId,
      },
    });
    await tx.registrationParticipant.update({
      where: { id: share.id },
      data: { paymentStatus: 'PAID' },
    });
    if (share.registration.status === 'PENDING') {
      await tx.registration.update({
        where: { id: share.registration.id },
        data: { status: 'CONFIRMED', confirmedAt: now, holdExpiresAt: null },
      });
    }
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'payment.manual',
      entityType: 'Order',
      entityId: order.id,
      after: {
        participantId: share.id,
        amountCents: amount,
        ...(discount ? { discountCents: full - amount, code } : {}),
      },
      meta,
    });
  });
}

// ── Waived fees (owner, D111) ──────────────────────────────────────────────────────

/** The owner waives an unpaid share's fee, e.g. for a volunteer who plays; the amount is kept. */
export async function waiveShare(
  actor: Actor,
  input: unknown,
  meta: RequestMeta,
  now = new Date(),
) {
  assertOwner(actor);
  const { participantId } = parseInput(manualPaymentSchema, input);
  const share = await prisma.registrationParticipant.findUnique({
    where: { id: participantId },
    select: shareSelect,
  });
  if (!share) throw new AppError('notFound');
  if (share.paymentStatus !== 'UNPAID' || !share.active) throw new AppError('statusTransition');
  const tournament = share.registration.event.tournament;
  const amount =
    (await amountsDue(share.playerId, tournament.id)).get(share.id) ??
    share.registration.event.feeCents;
  await prisma.$transaction(async (tx) => {
    const changed = await tx.registrationParticipant.updateMany({
      where: { id: share.id, paymentStatus: 'UNPAID' },
      data: {
        paymentStatus: 'WAIVED',
        waivedCents: amount,
        waivedAt: now,
        waivedById: actor.userId,
      },
    });
    if (changed.count !== 1) throw new AppError('statusTransition');
    if (share.registration.status === 'PENDING')
      await tx.registration.update({
        where: { id: share.registration.id },
        data: { status: 'CONFIRMED', confirmedAt: now, holdExpiresAt: null },
      });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'payment.waived',
      entityType: 'RegistrationParticipant',
      entityId: share.id,
      after: { amountCents: amount, tournamentId: tournament.id },
      meta,
    });
  });
}

/** Undoes an owner's waiver: the share is unpaid again (the entry stays confirmed). */
export async function undoWaiveShare(actor: Actor, input: unknown, meta: RequestMeta) {
  assertOwner(actor);
  const { participantId } = parseInput(manualPaymentSchema, input);
  const share = await prisma.registrationParticipant.findUnique({
    where: { id: participantId },
    select: { id: true, paymentStatus: true, waivedById: true, waivedCents: true },
  });
  if (!share || share.paymentStatus !== 'WAIVED' || !share.waivedById)
    throw new AppError('statusTransition');
  await prisma.$transaction(async (tx) => {
    await tx.registrationParticipant.update({
      where: { id: share.id },
      data: { paymentStatus: 'UNPAID', waivedCents: 0, waivedAt: null, waivedById: null },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'payment.unwaived',
      entityType: 'RegistrationParticipant',
      entityId: share.id,
      before: { amountCents: share.waivedCents },
      meta,
    });
  });
}

/** An order item paid at the desk and still standing: what "Undo" can take back (D96). */
const deskPaidItem = {
  order: {
    status: 'PAID',
    payments: { some: { method: 'MANUAL', status: 'SUCCEEDED' } },
  },
} satisfies Prisma.OrderItemWhereInput;

/**
 * Undoes a desk payment recorded by mistake (D96): the MANUAL payment and its order are
 * cancelled and the share is unpaid again. Only while nothing of it was refunded; money that
 * really changed hands goes back through a refund instead.
 */
export async function undoDeskPayment(actor: Actor, input: unknown, meta: RequestMeta) {
  const { participantId } = parseInput(manualPaymentSchema, input);
  const share = await prisma.registrationParticipant.findUnique({
    where: { id: participantId },
    select: {
      id: true,
      paymentStatus: true,
      registration: { select: { event: { select: { tournamentId: true } } } },
    },
  });
  if (!share) throw new AppError('notFound');
  await assertCan(actor, share.registration.event.tournamentId, 'entries');
  const item = await prisma.orderItem.findFirst({
    where: { participantId: share.id, refundedCents: 0, ...deskPaidItem },
    orderBy: { order: { createdAt: 'desc' } },
    select: {
      order: { select: { id: true, orderNumber: true, payments: { select: { id: true } } } },
    },
  });
  if (share.paymentStatus !== 'PAID' || !item) throw new AppError('statusTransition');
  await prisma.$transaction(async (tx) => {
    const cancelled = await tx.order.updateMany({
      where: { id: item.order.id, status: 'PAID' },
      data: { status: 'CANCELLED' },
    });
    if (cancelled.count !== 1) throw new AppError('statusTransition');
    await tx.payment.updateMany({
      where: { orderId: item.order.id, method: 'MANUAL', status: 'SUCCEEDED' },
      data: { status: 'CANCELED' },
    });
    await tx.registrationParticipant.update({
      where: { id: share.id },
      data: { paymentStatus: 'UNPAID' },
    });
    await writeAudit(tx, {
      actorId: actor.userId,
      action: 'payment.manual.undo',
      entityType: 'Order',
      entityId: item.order.id,
      after: { participantId: share.id, orderNumber: item.order.orderNumber },
      meta,
    });
  });
}

/** The match desk's undo (D96): every desk payment of this player in the tournament. */
export async function undoDeskPaymentsForPlayer(
  actor: Actor,
  tournamentId: string,
  playerId: string,
  meta: RequestMeta,
) {
  await assertCan(actor, tournamentId, 'entries');
  const shares = await prisma.registrationParticipant.findMany({
    where: {
      playerId,
      paymentStatus: 'PAID',
      registration: { event: { tournamentId } },
      orderItems: { some: { refundedCents: 0, ...deskPaidItem } },
    },
    select: { id: true },
  });
  if (shares.length === 0) throw new AppError('statusTransition');
  for (const s of shares) await undoDeskPayment(actor, { participantId: s.id }, meta);
  return shares.length;
}

// ── Admin overview ─────────────────────────────────────────────────────────────────

const eventLabelSelect = {
  discipline: true,
  name: true,
  ageCategory: { select: { code: true, name: true } },
  levelClass: { select: { code: true } },
} satisfies Prisma.TournamentEventSelect;

const payerPlayerSelect = {
  id: true,
  firstName: true,
  lastNamePrefix: true,
  lastName: true,
  memberNumber: true,
  userId: true,
  contactEmail: true,
  user: { select: { email: true } },
} satisfies Prisma.PlayerProfileSelect;

/** A refund line names the player and the event, in the reader's language (D109). */
const refundItemSelect = {
  description: true,
  amountCents: true,
  participant: { select: { player: { select: payerPlayerSelect } } },
  registration: { select: { event: { select: eventLabelSelect } } },
} satisfies Prisma.OrderItemSelect;

const overviewOrderSelect = {
  id: true,
  orderNumber: true,
  status: true,
  createdAt: true,
  paidAt: true,
  userId: true,
  discountCents: true,
  user: { select: { name: true, email: true } },
  tournament: { select: { id: true, name: true } },
  payments: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { method: true, status: true },
  },
  items: {
    select: {
      id: true,
      amountCents: true,
      refundedCents: true,
      // Refunds not finished yet (waiting for approval or for the bank, D134).
      refunds: {
        where: { status: { in: ['REQUESTED', 'APPROVED', 'PENDING'] } },
        select: { amountCents: true },
      },
      participant: { select: { player: { select: payerPlayerSelect } } },
      registration: { select: { event: { select: eventLabelSelect } } },
    },
  },
} satisfies Prisma.OrderSelect;

type OverviewOrder = {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  createdAt: Date;
  paidAt: Date | null;
  userId: string;
  discountCents: number;
  user: { name: string; email: string };
  tournament: { id: string; name: string };
  payments: { method: PaymentMethod | null; status: string }[];
  items: {
    id: string;
    amountCents: number;
    refundedCents: number;
    refunds: { amountCents: number }[];
    participant: {
      player: Prisma.PlayerProfileGetPayload<{ select: typeof payerPlayerSelect }>;
    };
    registration: {
      event: Prisma.TournamentEventGetPayload<{ select: typeof eventLabelSelect }>;
    };
  }[];
};

const MONEY_IN: OrderStatus[] = ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'];

/**
 * Orders regrouped per player per tournament (D109): the player the shares belong to (not
 * who clicked Paid at the desk), every event with its order, and the totals.
 */
function groupByPlayer(orders: OverviewOrder[]) {
  const groups = new Map<
    string,
    {
      key: string;
      player: OverviewOrder['items'][number]['participant']['player'];
      email: string | null;
      tournament: { id: string; name: string };
      recordedBy: Set<string>;
      paidCents: number;
      pendingCents: number;
      /** Cancelled or expired (e.g. a desk payment undone): not money in. */
      voidCents: number;
      refundedCents: number;
      /** Refunds on their way: waiting for approval or for the bank. */
      pendingRefundCents: number;
      discountCents: number;
      orderIds: Set<string>;
      latest: Date;
      statuses: Set<OrderStatus>;
      lines: {
        id: string;
        orderNumber: string;
        at: Date;
        status: OrderStatus;
        method: PaymentMethod | null;
        event: OverviewOrder['items'][number]['registration']['event'];
        amountCents: number;
        refundedCents: number;
      }[];
    }
  >();
  for (const o of orders)
    for (const i of o.items) {
      const player = i.participant.player;
      const key = `${o.tournament.id}:${player.id}`;
      const at = o.paidAt ?? o.createdAt;
      const g = groups.get(key) ?? {
        key,
        player,
        email: player.user?.email ?? player.contactEmail,
        tournament: o.tournament,
        recordedBy: new Set<string>(),
        paidCents: 0,
        pendingCents: 0,
        voidCents: 0,
        refundedCents: 0,
        pendingRefundCents: 0,
        discountCents: 0,
        orderIds: new Set<string>(),
        latest: at,
        statuses: new Set<OrderStatus>(),
        lines: [],
      };
      if (o.userId !== player.userId) g.recordedBy.add(o.user.name);
      if (MONEY_IN.includes(o.status)) g.paidCents += i.amountCents;
      else if (o.status === 'PENDING') g.pendingCents += i.amountCents;
      else g.voidCents += i.amountCents;
      g.refundedCents += i.refundedCents;
      g.pendingRefundCents += i.refunds.reduce((n, r) => n + r.amountCents, 0);
      // A code's discount is per order: counted once.
      if (!g.orderIds.has(o.id) && MONEY_IN.includes(o.status)) g.discountCents += o.discountCents;
      g.orderIds.add(o.id);
      if (at > g.latest) g.latest = at;
      g.statuses.add(o.status);
      g.lines.push({
        id: i.id,
        orderNumber: o.orderNumber,
        at,
        status: o.status,
        method: o.payments[0]?.method ?? null,
        event: i.registration.event,
        amountCents: i.amountCents,
        refundedCents: i.refundedCents,
      });
      groups.set(key, g);
    }
  return [...groups.values()]
    .sort((a, b) => b.latest.getTime() - a.latest.getTime())
    .map(({ recordedBy, statuses, orderIds, ...g }) => ({
      ...g,
      orderCount: orderIds.size,
      recordedBy: [...recordedBy],
      status: (g.paidCents > 0 && g.refundedCents >= g.paidCents
        ? 'REFUNDED'
        : g.refundedCents > 0
          ? 'PARTIALLY_REFUNDED'
          : g.paidCents > 0
            ? 'PAID'
            : [...statuses][0]!) as OrderStatus,
      methods: [...new Set(g.lines.map((l) => l.method).filter((m): m is PaymentMethod => !!m))],
      lines: g.lines.sort((a, b) => a.at.getTime() - b.at.getTime()),
    }));
}

/** Which box was clicked (D111): only the players it counts. */
export const PAYMENT_VIEWS = ['paid', 'refunded', 'waived', 'outstanding'] as const;
export type PaymentView = (typeof PAYMENT_VIEWS)[number];

export type PaymentFilters = {
  tournamentId?: string;
  status?: OrderStatus;
  page?: number;
  /** 25, 50, 75 or 100 (D111). */
  perPage?: number;
  view?: PaymentView;
};

export async function paymentsOverview(actor: Actor, filters: PaymentFilters = {}) {
  // One tournament: its organisers too (D75); all tournaments: admins only.
  if (filters.tournamentId) await assertCanManageTournament(actor, filters.tournamentId);
  else assertAdmin(actor);
  const page = Math.max(1, filters.page ?? 1);
  const size = pageSize(filters.perPage);
  const where: Prisma.OrderWhereInput = {
    ...(filters.tournamentId ? { tournamentId: filters.tournamentId } : {}),
    ...(filters.status ? { status: filters.status } : { status: { not: 'EXPIRED' } }),
  };
  const tournamentWhere = filters.tournamentId ? { tournamentId: filters.tournamentId } : {};
  const [
    orderRows,
    paid,
    refunded,
    outstanding,
    refundRequests,
    foodByStatus,
    inProgress,
    foodAtPickup,
  ] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 5000,
      select: overviewOrderSelect,
    }),
    prisma.payment.aggregate({
      where: { status: 'SUCCEEDED', order: tournamentWhere },
      _sum: { amountCents: true },
    }),
    prisma.refund.aggregate({
      where: { status: 'SUCCEEDED', payment: { order: tournamentWhere } },
      _sum: { amountCents: true },
    }),
    prisma.registrationParticipant.findMany({
      where: {
        active: true,
        paymentStatus: 'UNPAID',
        registration: {
          status: { in: ['PENDING', 'CONFIRMED'] },
          event: {
            feeCents: { gt: 0 },
            ...(filters.tournamentId ? { tournamentId: filters.tournamentId } : {}),
          },
        },
      },
      select: shareSelect,
    }),
    prisma.refund.findMany({
      where: { status: 'REQUESTED', payment: { order: tournamentWhere } },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        amountCents: true,
        reason: true,
        createdAt: true,
        payment: {
          select: {
            method: true,
            order: {
              select: {
                orderNumber: true,
                user: { select: { name: true, email: true } },
                tournament: { select: { name: true } },
              },
            },
          },
        },
        orderItem: { select: refundItemSelect },
      },
    }),
    // Food money counts in the tournament's totals too (D133).
    prisma.foodOrder.groupBy({
      by: ['status'],
      where: tournamentWhere,
      _sum: { totalCents: true },
    }),
    // Approved refunds the bank has not finished yet (D134).
    prisma.refund.findMany({
      where: { status: { in: ['APPROVED', 'PENDING'] }, payment: { order: tournamentWhere } },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        amountCents: true,
        status: true,
        reason: true,
        processedAt: true,
        payment: {
          select: {
            order: {
              select: {
                orderNumber: true,
                user: { select: { name: true } },
                tournament: { select: { name: true } },
              },
            },
          },
        },
        orderItem: { select: refundItemSelect },
      },
    }),
    // Food to pay at pickup: orders with no online payment started. An online checkout
    // that was never finished is not money owed (D136).
    prisma.foodOrder.aggregate({
      where: { ...tournamentWhere, status: 'PENDING', stripePaymentIntentId: null },
      _sum: { totalCents: true },
    }),
  ]);
  const foodSum = (status: string) =>
    foodByStatus.find((f) => f.status === status)?._sum.totalCents ?? 0;
  // Paid food orders, and refunded ones (they were paid online first); at-pickup orders that
  // are not paid yet are shown apart.
  const foodPaidCents = foodSum('PAID') + foodSum('REFUNDED');
  const foodRefundedCents = foodSum('REFUNDED');
  const feesPaidCents = paid._sum.amountCents ?? 0;
  const feesRefundedCents = refunded._sum.amountCents ?? 0;
  const [discounts, waivedShares] = await Promise.all([
    prisma.order.aggregate({
      where: { ...tournamentWhere, status: { in: MONEY_IN }, discountCents: { gt: 0 } },
      _sum: { discountCents: true },
    }),
    prisma.registrationParticipant.findMany({
      where: {
        waivedCents: { gt: 0 },
        paymentStatus: 'WAIVED',
        ...(filters.tournamentId
          ? { registration: { event: { tournamentId: filters.tournamentId } } }
          : {}),
      },
      orderBy: { waivedAt: 'desc' },
      select: {
        id: true,
        waivedCents: true,
        waivedAt: true,
        waivedById: true,
        player: { select: payerPlayerSelect },
        registration: {
          select: {
            event: {
              select: { ...eventLabelSelect, tournament: { select: { id: true, name: true } } },
            },
          },
        },
      },
    }),
  ]);
  const waivers = await prisma.user.findMany({
    // A waiver without a recorded person (copied or imported data) must not break the page.
    where: {
      id: {
        in: [...new Set(waivedShares.map((w) => w.waivedById).filter((id): id is string => !!id))],
      },
    },
    select: { id: true, name: true },
  });
  const waiverName = new Map(waivers.map((u) => [u.id, u.name]));
  // One row per player per tournament: what they paid in total, per event below (D109).
  // A clicked box narrows it to the players that box counts (D111).
  const all = groupByPlayer(orderRows);
  const groups =
    filters.view === 'paid'
      ? all.filter((g) => g.paidCents > g.refundedCents)
      : filters.view === 'refunded'
        ? all.filter((g) => g.refundedCents > 0 || g.pendingRefundCents > 0)
        : filters.view === 'waived'
          ? all.filter((g) => g.discountCents > 0)
          : filters.view === 'outstanding'
            ? []
            : all;
  const total = groups.length;
  return {
    players: groups.slice((page - 1) * size, page * size),
    total,
    page,
    perPage: size,
    view: filters.view ?? null,
    pages: Math.max(1, Math.ceil(total / size)),
    totals: {
      // Entry fees and food together: the tournament's money in and out (D133).
      paidCents: feesPaidCents + foodPaidCents,
      refundedCents: feesRefundedCents + foodRefundedCents,
      // Refunds box: returned plus approved and on their way (D137).
      refundsCents:
        feesRefundedCents + foodRefundedCents + inProgress.reduce((n, r) => n + r.amountCents, 0),
      netCents:
        feesPaidCents +
        foodPaidCents -
        feesRefundedCents -
        foodRefundedCents -
        inProgress.reduce((n, r) => n + r.amountCents, 0),
      feesPaidCents,
      feesRefundedCents,
      foodPaidCents,
      foodRefundedCents,
      foodPendingCents: foodAtPickup._sum.totalCents ?? 0,
      refundsInProgressCents: inProgress.reduce((n, r) => n + r.amountCents, 0),
      waivedCents:
        (discounts._sum.discountCents ?? 0) + waivedShares.reduce((n, w) => n + w.waivedCents, 0),
      outstandingCents: await outstandingTotal(outstanding),
      outstandingShares: outstanding.length,
    },
    // The owner's waivers, for the Waived box (D111).
    waivedShares: waivedShares.map((w) => ({
      ...w,
      waivedBy: (w.waivedById && waiverName.get(w.waivedById)) || null,
    })),
    // Who still has to pay, per player, for the Outstanding box (D111).
    outstandingPlayers:
      filters.view === 'outstanding' ? await outstandingByPlayer(outstanding) : [],
    refundRequests,
    // Approved and sent, waiting for the bank to finish (D134).
    refundsInProgress: inProgress,
    // Declined requests, newest first: a decline made by mistake can be reopened (D99).
    declinedRefunds: await prisma.refund.findMany({
      where: { status: 'REJECTED', payment: { order: tournamentWhere } },
      orderBy: { processedAt: 'desc' },
      take: 20,
      select: {
        id: true,
        amountCents: true,
        processedAt: true,
        payment: {
          select: {
            order: {
              select: {
                orderNumber: true,
                user: { select: { name: true } },
                tournament: { select: { name: true } },
              },
            },
          },
        },
        orderItem: { select: refundItemSelect },
      },
    }),
  };
}

/** Paid and refunded money as a table for the Excel export: one row per player (D109). */
export async function exportPayments(
  actor: Actor,
  filters: PaymentFilters,
  locale: AppLocale = 'nl',
) {
  if (filters.tournamentId) await assertCanManageTournament(actor, filters.tournamentId);
  // All tournaments' money in one file: owners only (D80).
  else assertOwner(actor);
  const orders = await prisma.order.findMany({
    where: {
      ...(filters.tournamentId ? { tournamentId: filters.tournamentId } : {}),
      status: filters.status ?? { in: MONEY_IN },
    },
    orderBy: { createdAt: 'asc' },
    take: 20_000,
    select: overviewOrderSelect,
  });
  const header = [
    'tournament',
    'player',
    'memberNumber',
    'email',
    'recordedBy',
    'categories',
    'paid',
    'refunded',
    'method',
    'orders',
    'lastPaidAt',
    'status',
    'refundPending',
  ];
  const rows = groupByPlayer(orders)
    .reverse()
    .map((g) => [
      g.tournament.name,
      fullName(g.player),
      g.player.memberNumber,
      g.email ?? '',
      g.recordedBy.join(', '),
      g.lines
        .map((l) => `${eventText(l.event, locale)} ${(l.amountCents / 100).toFixed(2)}`)
        .join('; '),
      g.paidCents / 100,
      g.refundedCents / 100,
      g.methods.join(', '),
      [...new Set(g.lines.map((l) => l.orderNumber))].join(', '),
      g.latest.toISOString().slice(0, 16).replace('T', ' '),
      g.status,
      g.pendingRefundCents / 100,
    ]);
  // Food orders as rows of their own, so the sheet is the tournament's whole money (D134).
  const foodOrders = await prisma.foodOrder.findMany({
    where: {
      ...(filters.tournamentId ? { tournamentId: filters.tournamentId } : {}),
      status: { in: ['PAID', 'REFUNDED'] },
    },
    orderBy: { createdAt: 'asc' },
    take: 20_000,
    select: {
      orderNumber: true,
      status: true,
      totalCents: true,
      paidAt: true,
      createdAt: true,
      guestName: true,
      stripePaymentIntentId: true,
      tournament: { select: { name: true } },
      user: { select: { name: true, email: true } },
      lines: { select: { name: true, quantity: true } },
    },
  });
  const food = foodOrders.map((o) => [
    o.tournament.name,
    o.guestName ?? o.user.name,
    '',
    o.guestName ? '' : o.user.email,
    '',
    `${locale === 'nl' ? 'Eten' : 'Food'}: ${o.lines.map((l) => `${l.quantity}× ${l.name}`).join('; ')}`,
    o.totalCents / 100,
    o.status === 'REFUNDED' ? o.totalCents / 100 : 0,
    o.stripePaymentIntentId ? 'ONLINE' : 'DESK',
    o.orderNumber,
    (o.paidAt ?? o.createdAt).toISOString().slice(0, 16).replace('T', ' '),
    `FOOD ${o.status}`,
    0,
  ]);
  return { header, rows: [...rows, ...food] };
}

/** Tournaments with an entry fee, for the payments filter. */
export async function paymentTournamentOptions(actor: Actor) {
  assertAdmin(actor);
  return prisma.tournament.findMany({
    where: { deletedAt: null, events: { some: { feeCents: { gt: 0 }, deletedAt: null } } },
    orderBy: { startsOn: 'desc' },
    take: 200,
    select: { id: true, name: true },
  });
}
