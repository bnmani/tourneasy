import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';

import { Body, Button, Card, Heading, Hint, Screen, TextLink } from '@/components/ui';
import { ApiError } from '@/lib/api';
import { formatCents } from '@/lib/entries';
import { ALLERGEN_LABELS, fetchFoodMenu, orderFood, type FoodMenu } from '@/lib/food';
import { dateLocaleTag, useLocale, useT } from '@/lib/i18n';
import { font, useColors } from '@/theme';

type Step = 'menu' | 'check';

/**
 * Order food for one tournament: pick items on the menu, check the order, then pay with
 * Stripe's payment sheet. The order then shows in Profile under Food with its pickup QR.
 */
export default function FoodOrderScreen() {
  const colors = useColors();
  const t = useT();
  const { locale } = useLocale();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const [menu, setMenu] = useState<FoodMenu | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [step, setStep] = useState<Step>('menu');
  const [busy, setBusy] = useState(false);

  // Bumped to load the menu again, e.g. after "sold out" or a passed deadline.
  const [reload, setReload] = useState(0);
  const load = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    fetchFoodMenu(slug)
      .then((next) => {
        if (!alive) return;
        setMenu(next);
        setLoadError(false);
      })
      .catch(() => {
        if (alive) setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [slug, reload]);

  const items = useMemo(() => (menu?.offered ? menu.items : []), [menu]);
  const chosen = useMemo(
    () =>
      items.filter((i) => (counts[i.id] ?? 0) > 0).map((i) => ({ item: i, qty: counts[i.id]! })),
    [items, counts],
  );
  const totalCents = chosen.reduce((n, c) => n + c.item.priceCents * c.qty, 0);
  const total = formatCents(totalCents, locale);

  function change(id: string, delta: number, left: number | null) {
    setCounts((current) => {
      const next = Math.max(0, (current[id] ?? 0) + delta);
      const capped = left === null ? Math.min(next, 50) : Math.min(next, left);
      return { ...current, [id]: capped };
    });
  }

  async function pay() {
    setBusy(true);
    try {
      const outcome = await orderFood(
        slug,
        chosen.map((c) => ({ itemId: c.item.id, quantity: c.qty })),
      );
      if (outcome === 'canceled') return;
      const message = {
        paid: t('Your order is paid. Show the QR code at the food desk to collect it.'),
        placed: t('Your order is placed. Pay at the food desk when you collect it.'),
        processing: t(
          'Your payment is being processed. Your order shows under Food once it is paid.',
        ),
      }[outcome];
      Alert.alert(t('Order placed'), message, [{ text: t('OK'), onPress: () => router.back() }]);
    } catch (error) {
      Alert.alert(
        t('Not ordered'),
        error instanceof ApiError || error instanceof Error
          ? error.message
          : t('Something went wrong. Try again.'),
      );
      // Stock or the deadline may have changed: load the menu again.
      load();
      setStep('menu');
    } finally {
      setBusy(false);
    }
  }

  const deadline =
    menu?.offered && menu.orderBy
      ? new Date(menu.orderBy).toLocaleString(dateLocaleTag(locale), {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        })
      : null;

  const unavailable = !menu
    ? null
    : !menu.offered
      ? t('This tournament has no food ordering.')
      : !menu.open
        ? t('Ordering food is closed for this tournament.')
        : !menu.canOrder
          ? t('Only players entered in this tournament can order food.')
          : null;

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <TextLink
          title={step === 'check' ? t('Change order') : t('Back')}
          onPress={() => (step === 'check' ? setStep('menu') : router.back())}
        />
        <Heading>{step === 'check' ? t('Check your order') : t('Order food')}</Heading>
        {menu?.offered ? <Body>{menu.tournament.name}</Body> : null}
        {loadError ? (
          <Text style={{ color: colors.destructive }}>
            {t('The menu could not be loaded. Try again in a moment.')}
          </Text>
        ) : null}
        {!menu && !loadError ? <Hint>{t('Loading…')}</Hint> : null}
        {unavailable ? <Body>{unavailable}</Body> : null}

        {menu?.offered && !unavailable && step === 'menu' ? (
          <>
            {deadline ? (
              <View style={[styles.deadline, { borderColor: colors.border }]}>
                <View style={styles.dot} />
                <Text style={[styles.deadlineText, { color: colors.fg }]}>
                  {t('Order by {date}', { date: deadline })}
                </Text>
              </View>
            ) : null}
            {items.length === 0 ? <Hint>{t('The menu is empty for now.')}</Hint> : null}
            {items.map((item) => {
              const qty = counts[item.id] ?? 0;
              const soldOut = item.left === 0;
              const allergens = item.noAllergens
                ? t('No allergens')
                : item.allergens.map((a) => t(ALLERGEN_LABELS[a] ?? a)).join(', ');
              return (
                <Card key={item.id}>
                  <View style={[styles.item, soldOut && styles.soldOut]}>
                    <View style={styles.itemText}>
                      <Text style={[styles.itemName, { color: colors.fg }]}>{item.name}</Text>
                      <Text style={[styles.price, { color: colors.muted }]}>
                        {formatCents(item.priceCents, locale)}
                        {soldOut
                          ? ` · ${t('Sold out')}`
                          : item.left !== null
                            ? ` · ${t('{left} left', { left: item.left })}`
                            : ''}
                      </Text>
                      {item.description ? <Hint>{item.description}</Hint> : null}
                      {allergens ? (
                        <Text style={[styles.allergens, { color: colors.muted }]}>
                          {t('Allergens: {list}', { list: allergens })}
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.stepper}>
                      <StepButton
                        label={t('Fewer {name}', { name: item.name })}
                        text="−"
                        disabled={qty === 0}
                        onPress={() => change(item.id, -1, item.left)}
                      />
                      <Text style={[styles.qty, { color: colors.fg }]}>{qty}</Text>
                      <StepButton
                        label={t('More {name}', { name: item.name })}
                        text="+"
                        disabled={soldOut || (item.left !== null && qty >= item.left)}
                        onPress={() => change(item.id, 1, item.left)}
                      />
                    </View>
                  </View>
                </Card>
              );
            })}
            <Text style={[styles.note, { color: colors.muted }]}>
              {t(
                'Allergies? Check the allergens per item, and ask at the counter if you’re unsure.',
              )}
            </Text>
          </>
        ) : null}

        {menu?.offered && !unavailable && step === 'check' ? (
          <>
            <Card>
              <View style={styles.summary}>
                {chosen.map((c) => (
                  <View key={c.item.id} style={styles.line}>
                    <Text style={[styles.lineName, { color: colors.muted }]}>
                      {c.item.name} × {c.qty}
                    </Text>
                    <Text style={[styles.lineAmount, { color: colors.fg }]}>
                      {formatCents(c.item.priceCents * c.qty, locale)}
                    </Text>
                  </View>
                ))}
                <View style={[styles.line, styles.totalLine, { borderTopColor: colors.border }]}>
                  <Text style={[styles.total, { color: colors.fg }]}>{t('Total')}</Text>
                  <Text style={[styles.total, { color: colors.fg }]}>{total}</Text>
                </View>
              </View>
            </Card>
            <Hint>
              {menu.pickupInfo
                ? t('Collect at: {place}. Your QR code appears under Food after payment.', {
                    place: menu.pickupInfo,
                  })
                : t('Collect at the food desk. Your QR code appears under Food after payment.')}
            </Hint>
          </>
        ) : null}
      </ScrollView>

      {menu?.offered && !unavailable ? (
        <View style={[styles.footer, { borderTopColor: colors.border }]}>
          {step === 'menu' ? (
            <>
              <View style={styles.line}>
                <Text style={[styles.total, { color: colors.fg }]}>{t('Total')}</Text>
                <Text style={[styles.total, { color: colors.fg }]}>{total}</Text>
              </View>
              <Button
                title={t('Check order')}
                disabled={chosen.length === 0}
                onPress={() => setStep('check')}
              />
            </>
          ) : (
            <Button
              title={busy ? t('Please wait…') : t('Pay {amount}', { amount: total })}
              disabled={busy || chosen.length === 0}
              onPress={() => void pay()}
            />
          )}
        </View>
      ) : null}
    </Screen>
  );
}

function StepButton({
  label,
  text,
  disabled,
  onPress,
}: {
  label: string;
  text: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      style={[styles.step, { borderColor: colors.inputBorder }, disabled && styles.stepDisabled]}
    >
      <Text style={[styles.stepText, { color: colors.fg }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 14, paddingBottom: 32 },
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
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  soldOut: { opacity: 0.5 },
  itemText: { flex: 1, gap: 3 },
  itemName: { fontSize: 16, fontFamily: font.semibold },
  price: { fontSize: 14, fontVariant: ['tabular-nums'] },
  allergens: { fontSize: 12 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  step: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDisabled: { opacity: 0.35 },
  stepText: { fontSize: 20, lineHeight: 22 },
  qty: { minWidth: 18, textAlign: 'center', fontSize: 16, fontFamily: font.semibold },
  note: { fontSize: 13, lineHeight: 19 },
  summary: { padding: 16, gap: 10 },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  lineName: { flex: 1, fontSize: 15 },
  lineAmount: { fontSize: 15, fontVariant: ['tabular-nums'] },
  totalLine: { borderTopWidth: StyleSheet.hairlineWidth * 2, paddingTop: 10 },
  total: { fontSize: 17, fontFamily: font.semibold, fontVariant: ['tabular-nums'] },
  footer: {
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth * 2,
  },
});
