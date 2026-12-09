import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Pressable, ScrollView, Share, Text, TextInput, View } from 'react-native';

import type { Cause } from '~engine/analysis/classify';
import { supportMessage, totalsByCause } from '~engine/analysis/report';
import { CauseDot, Footnote, Section, SectionTitle } from '@/components/grouped';
import { useDish } from '@/data/dish-provider';
import { duration } from '@/data/format';
import { causeColor, colors, radius, spacing, type } from '@/theme';

const ROWS: { cause: Cause; label: string }[] = [
  { cause: 'sky', label: 'Blocked sky' },
  { cause: 'restart', label: 'Dish restarts' },
  { cause: 'network', label: 'Starlink network' },
  { cause: 'wifi', label: 'Your Wi-Fi' },
];

export default function Report() {
  const { drops, store, deviceId, samples, lastSyncMs } = useDish();
  const now = lastSyncMs ?? 0;
  const week = drops.filter((d) => d.startMs >= now - 7 * 86400e3);
  const t = totalsByCause(week);
  const generated = store ? supportMessage(week, store, { days: 7, deviceId, now }) : '';
  const [edited, setEdited] = useState<string | null>(null);
  const message = edited ?? generated;

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.md, paddingTop: spacing.xs, paddingBottom: 120 }}>
      <Text style={[type.subhead, { marginHorizontal: spacing.xs, marginBottom: spacing.md }]}>Last 7 days</Text>
      <Section>
        {ROWS.map((r) => (
          <View key={r.cause} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: spacing.md, paddingRight: spacing.md, paddingVertical: 12 }}>
            <CauseDot color={causeColor[r.cause]} />
            <Text style={{ flex: 1, fontSize: 17 }}>{r.label}</Text>
            <Text style={{ fontSize: 17, color: colors.secondaryLabel, fontVariant: ['tabular-nums'] }}>
              {t[r.cause].count ? `${t[r.cause].count}, ${duration(t[r.cause].seconds)}` : 'None'}
            </Text>
          </View>
        ))}
      </Section>
      <Footnote>Built from {samples.toLocaleString('en-US')} one-second readings your dish recorded this week.</Footnote>

      <SectionTitle>Message for Starlink support</SectionTitle>
      <View style={{ backgroundColor: colors.surface, borderRadius: radius.md, borderCurve: 'continuous', paddingHorizontal: spacing.md, paddingVertical: 12 }}>
        <TextInput
          multiline
          scrollEnabled={false}
          value={message}
          onChangeText={setEdited}
          accessibilityLabel="Message for Starlink support"
          style={{ fontSize: 16, lineHeight: 23, color: '#1C1C1E', padding: 0 }}
        />
      </View>
      <Footnote>Drafted from your dish data. Edit anything before you send it.</Footnote>

      <Pressable
        accessibilityRole="button"
        onPress={async () => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          await Share.share({ message });
        }}
        style={({ pressed }) => ({ marginTop: 20, height: 50, borderRadius: 14, borderCurve: 'continuous', backgroundColor: colors.tint, opacity: pressed ? 0.8 : 1, alignItems: 'center', justifyContent: 'center' })}>
        <Text style={{ color: '#fff', fontSize: 17, fontWeight: '600' }}>Send to Support</Text>
      </Pressable>
      {edited !== null && (
        <Pressable onPress={() => setEdited(null)} style={{ alignSelf: 'center', padding: 12 }}>
          <Text style={{ color: colors.tint, fontSize: 15 }}>Use the drafted message</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}
