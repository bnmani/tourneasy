import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui';
import { useT } from '@/lib/i18n';
import { font, useColors } from '@/theme';

export type MenuItem = { label: string; onPress: () => void; destructive?: boolean };

/** Bottom sheet for secondary actions, used from Home and Profile so those screens stay clean. */
export function MenuSheet({
  visible,
  onClose,
  title,
  items,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  items: MenuItem[];
}) {
  const colors = useColors();
  const t = useT();
  // Keep the last button above the Android navigation bar and the iPhone home indicator.
  const insets = useSafeAreaInsets();
  return (
    <Modal
      transparent
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <Pressable
        style={[styles.scrim, { backgroundColor: colors.scrim }]}
        onPress={onClose}
        accessibilityLabel={t('Close menu')}
      />
      <View
        accessibilityRole="menu"
        style={[
          styles.sheet,
          { backgroundColor: colors.card, paddingBottom: Math.max(28, insets.bottom + 12) },
        ]}
      >
        <View style={[styles.handle, { backgroundColor: colors.border }]} />
        <Text style={[styles.title, { color: colors.muted }]}>{title}</Text>
        {items.map((item) => (
          <Pressable
            key={item.label}
            accessibilityRole="menuitem"
            onPress={() => {
              onClose();
              item.onPress();
            }}
            style={[styles.item, { borderBottomColor: colors.border }]}
          >
            <Text
              style={[
                styles.itemText,
                {
                  color: item.destructive ? colors.destructive : colors.fg,
                  fontFamily: item.destructive ? font.semibold : font.regular,
                },
              ]}
            >
              {t(item.label)}
            </Text>
            {item.destructive ? null : (
              <Text style={[styles.chevron, { color: colors.muted }]}>›</Text>
            )}
          </Pressable>
        ))}
        <View style={styles.close}>
          <Button title={t('Close')} variant="secondary" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1 },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  handle: { width: 40, height: 5, borderRadius: 3, alignSelf: 'center', marginBottom: 8 },
  title: { fontSize: 13, paddingVertical: 6, paddingHorizontal: 4 },
  item: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth * 2,
  },
  itemText: { fontSize: 16 },
  chevron: { fontSize: 22 },
  close: { marginTop: 12 },
});
