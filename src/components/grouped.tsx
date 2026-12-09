import { Children, isValidElement, type ReactNode } from 'react';
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { colors, radius, spacing, type } from '@/theme';

/** A white, rounded group of rows (iOS inset grouped list). */
export function Section({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const items = Children.toArray(children).filter(isValidElement);
  return (
    <View style={[{ backgroundColor: colors.surface, borderRadius: radius.md, borderCurve: 'continuous', overflow: 'hidden' }, style]}>
      {items.map((child, i) => (
        <View key={i}>
          {child}
          {i < items.length - 1 && <View style={{ height: 0.5, backgroundColor: colors.separator, marginLeft: spacing.md }} />}
        </View>
      ))}
    </View>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={[type.section, { marginTop: 28, marginBottom: spacing.sm, marginHorizontal: spacing.xs }]}>{children}</Text>;
}

export function Footnote({ children }: { children: ReactNode }) {
  return <Text style={[type.footnote, { marginTop: spacing.sm, marginHorizontal: spacing.md }]}>{children}</Text>;
}

export function CauseDot({ color, size = 10 }: { color: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

/** A key/value row, as in the evidence list. */
export function ValueRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 12, paddingHorizontal: spacing.md }}>
      <Text style={{ fontSize: 16 }}>{label}</Text>
      <Text selectable style={{ fontSize: 16, color: colors.secondaryLabel, textAlign: 'right', flexShrink: 1, fontVariant: ['tabular-nums'] }}>{value}</Text>
    </View>
  );
}

/** A tappable row with a leading dot, two lines of text, a trailing value and a chevron. */
export function LinkRow({ dot, title, subtitle, value, onPress }: { dot?: string; title: string; subtitle?: string; value?: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ backgroundColor: pressed ? colors.fill : colors.surface })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: spacing.md, paddingRight: spacing.md, minHeight: 60, paddingVertical: 10 }}>
        {dot && <CauseDot color={dot} />}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 17, fontVariant: ['tabular-nums'] }}>{title}</Text>
          {subtitle ? <Text style={{ fontSize: 15, color: colors.secondaryLabel }}>{subtitle}</Text> : null}
        </View>
        {value ? <Text style={{ fontSize: 17, color: colors.secondaryLabel, fontVariant: ['tabular-nums'] }}>{value}</Text> : null}
        {onPress && <SymbolView name="chevron.right" size={13} tintColor="#C4C4C7" weight="semibold" />}
      </View>
    </Pressable>
  );
}
