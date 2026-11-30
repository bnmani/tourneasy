import { useState } from 'react';
import { Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';

import { Button, Hint } from '@/components/ui';
import { formatCents } from '@/lib/entries';
import type { FoodOrder, FoodTournament, MyFood } from '@/lib/food';
import { dateLocaleTag, useLocale, useT } from '@/lib/i18n';
import { font, useColors } from '@/theme';

type Group = { slug: string; name: string; open: FoodTournament | null; orders: FoodOrder[] };

/** Tournaments where I can order come first, then tournaments with past orders. */
function groups(food: MyFood): Group[] {
  const bySlug = new Map<string, Group>();
  for (const t of food.tournaments) {
    bySlug.set(t.slug, { slug: t.slug, name: t.name, open: t, orders: [] });
  }
  for (const o of food.orders) {
    const g = bySlug.get(o.tournament.slug) ?? {
      slug: o.tournament.slug,
      name: o.tournament.name,
      open: null,
      orders: [],
    };
    g.orders.push(o);
    bySlug.set(g.slug, g);
  }
  return [...bySlug.values()];
}

/**
 * Profile › Food: order food for a tournament I entered, and my orders as cards. A card shows
 * the order number and total; tapping it opens the summary and the pickup QR. After the deadline
 * only the cards stay.
 */
export function FoodTab({
  food,
  failed,
  onRefresh,
}: {
  food: MyFood | null;
  failed: boolean;
  onRefresh: () => Promise<void>;
}) {
  const colors = useColors();
  const t = useT();
  const { locale } = useLocale();
  const dateTag = dateLocaleTag(locale);
  const [refreshing, setRefreshing] = useState(false);
  // The first order still to collect starts open, so its QR is one tap away at most.
  const [openIds, setOpenIds] = useState<Set<string>>(() => {
    const first = food?.orders.find((o) => !o.collectedAt);
    return new Set(first ? [first.id] : []);
  });

  async function refresh() {
    setRefreshing(true);
    await onRefresh();
    setRefreshing(false);
  }

  function toggle(id: string) {
    setOpenIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const when = (iso: string) =>
    new Date(iso).toLocaleString(dateTag, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      {failed ? (
        <Text style={{ color: colors.destructive }}>
          {t('Your food orders could not be loaded. Pull down to try again.')}
        </Text>
      ) : null}
      {!food && !failed ? <Hint>{t('Loading…')}</Hint> : null}

      {food
        ? groups(food).map((g) => {
            const toCollect = g.orders.some((o) => !o.collectedAt);
            return (
              <View key={g.slug} style={styles.group}>
                <Text style={[styles.groupTitle, { color: colors.fg }]}>{g.name}</Text>

                {g.open ? (
                  <View style={styles.orderBlock}>
                    <View style={[styles.deadline, { borderColor: colors.border }]}>
                      <View style={styles.dot} />
                      <Text style={[styles.deadlineText, { color: colors.fg }]}>
                        {t('Order by {date}', { date: when(g.open.orderBy) })}
                      </Text>
                    </View>
                    <Button
                      title={g.orders.length > 0 ? t('Order more food') : t('Order food')}
                      onPress={() =>
                        router.push({ pathname: '/food/[slug]', params: { slug: g.slug } })
                      }
                    />
                  </View>
                ) : toCollect ? (
                  <Text
                    style={[styles.closed, { color: colors.muted, borderColor: colors.border }]}
                  >
                    {t(
                      'Ordering is closed. Show the QR code at the food desk to collect your order.',
                    )}
                  </Text>
                ) : null}

                {g.orders.map((o) => (
                  <OrderCard
                    key={o.id}
                    order={o}
                    open={openIds.has(o.id)}
                    onToggle={() => toggle(o.id)}
                    when={when}
                  />
                ))}
              </View>
            );
          })
        : null}
    </ScrollView>
  );
}

function OrderCard({
  order,
  open,
  onToggle,
  when,
}: {
  order: FoodOrder;
  open: boolean;
  onToggle: () => void;
  when: (iso: string) => string;
}) {
  const colors = useColors();
  const t = useT();
  const { locale } = useLocale();
  const collected = !!order.collectedAt;
  const total = formatCents(order.totalCents, locale);
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.card, borderColor: colors.border, boxShadow: colors.liftSmall },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={t('Order {number}, {total}', { number: order.orderNumber, total })}
        onPress={onToggle}
        style={styles.head}
      >
        <Text style={[styles.number, { color: colors.fg }]}>{order.orderNumber}</Text>
        {collected ? (
          <Text style={[styles.tag, { color: colors.muted, borderColor: colors.border }]}>
            {t('Collected')}
          </Text>
        ) : (
          <Text
            style={[
              styles.tag,
              // Same colour as the live badge: something to act on now.
              { backgroundColor: colors.live, borderColor: colors.live, color: colors.liveFg },
            ]}
          >
            {t('To collect')}
          </Text>
        )}
        <Text style={[styles.amount, { color: colors.fg }]}>{total}</Text>
        <View style={open ? styles.chevronOpen : undefined}>
          <SymbolView
            name={{ ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }}
            tintColor={colors.muted}
            size={18}
          />
        </View>
      </Pressable>

      {open ? (
        <View style={[styles.body, { borderTopColor: colors.border }]}>
          {order.lines.map((l, i) => (
            <View key={`${l.name}-${i}`} style={styles.line}>
              <Text style={[styles.lineName, { color: colors.muted }]}>
                {l.name} × {l.quantity}
              </Text>
              <Text style={[styles.lineAmount, { color: colors.fg }]}>
                {formatCents(l.unitPriceCents * l.quantity, locale)}
              </Text>
            </View>
          ))}
          <View style={styles.line}>
            <Text style={[styles.lineName, { color: colors.muted }]}>
              {order.payAtPickup ? t('To pay at pickup') : t('Paid')}
            </Text>
            <Text style={[styles.lineAmount, { color: colors.fg }]}>
              {order.payAtPickup ? total : when(order.paidAt ?? order.createdAt)}
            </Text>
          </View>

          {collected ? (
            <Text style={[styles.collectedNote, { color: colors.muted }]}>
              {t('Collected {date}', { date: when(order.collectedAt!) })}
            </Text>
          ) : (
            <>
              {order.qrPng ? (
                <View style={styles.qrBox}>
                  <Image
                    source={{ uri: order.qrPng }}
                    style={styles.qr}
                    accessibilityLabel={t('Pickup QR code for order {number}', {
                      number: order.orderNumber,
                    })}
                  />
                </View>
              ) : null}
              <Text style={[styles.pickup, { color: colors.muted }]}>
                {order.tournament.pickupInfo
                  ? t('Collect at: {place}', { place: order.tournament.pickupInfo })
                  : t('Show this QR code at the food desk.')}
              </Text>
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 22, paddingBottom: 32 },
  group: { gap: 12 },
  groupTitle: { fontSize: 18, fontFamily: font.semibold },
  orderBlock: { gap: 12 },
  deadline: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#d64533' },
  deadlineText: { fontSize: 13, fontFamily: font.medium },
  closed: {
    fontSize: 13,
    lineHeight: 19,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 12,
    padding: 12,
  },
  card: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  head: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  number: { fontSize: 15, fontFamily: font.semibold, letterSpacing: 0.5 },
  tag: {
    fontSize: 11,
    fontFamily: font.semibold,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  amount: {
    marginLeft: 'auto',
    fontSize: 15,
    fontFamily: font.semibold,
    fontVariant: ['tabular-nums'],
  },
  chevronOpen: { transform: [{ rotate: '180deg' }] },
  body: {
    borderTopWidth: StyleSheet.hairlineWidth * 2,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 16,
    gap: 10,
  },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  lineName: { flex: 1, fontSize: 14 },
  lineAmount: { fontSize: 14, fontVariant: ['tabular-nums'] },
  qrBox: {
    alignSelf: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 12,
    padding: 10,
    marginTop: 4,
  },
  qr: { width: 200, height: 200 },
  pickup: { fontSize: 13, textAlign: 'center' },
  collectedNote: { fontSize: 13, textAlign: 'center', paddingVertical: 4 },
});
