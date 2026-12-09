import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { Footnote, Section, SectionTitle, ValueRow } from '@/components/grouped';
import { useDish } from '@/data/dish-provider';
import { colors, radius, spacing, type } from '@/theme';

/** Close the sheet first: connecting can take a while (a week of history), and
 * the Today screen already shows progress. */
function close(then: () => Promise<void>) {
  if (router.canGoBack()) router.back();
  void then();
}

/** Seconds of stored history, the way a person would say it. */
function historyLength(seconds: number) {
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)} hours`;
  return `${(seconds / 86400).toFixed(1)} days`;
}

export default function Connect() {
  const dish = useDish();
  const [host, setHost] = useState(dish.host ?? '');

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.md, paddingTop: spacing.lg, paddingBottom: 60 }} style={{ backgroundColor: colors.background }}>
      <Text style={[type.title, { marginHorizontal: spacing.xs }]}>Dish</Text>
      <SectionTitle>Address</SectionTitle>
      <View style={{ backgroundColor: colors.surface, borderRadius: radius.md, borderCurve: 'continuous', paddingHorizontal: spacing.md }}>
        <TextInput
          value={host}
          onChangeText={setHost}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="192.168.100.1:9201"
          placeholderTextColor="#8E8E93"
          accessibilityLabel="Dish address"
          style={{ fontSize: 17, paddingVertical: 12, fontVariant: ['tabular-nums'] }}
          onSubmitEditing={() => close(() => dish.setHost(host))}
        />
      </View>
      <Footnote>A real dish is at 192.168.100.1:9201. For the demo, use the address the simulator prints on your laptop.</Footnote>
      <Pressable
        disabled={!host.trim()}
        onPress={() => close(() => dish.setHost(host))}
        style={({ pressed }) => ({ marginTop: 20, height: 50, borderRadius: 14, borderCurve: 'continuous', backgroundColor: host.trim() ? colors.tint : '#C7C7CC', opacity: pressed ? 0.8 : 1, alignItems: 'center', justifyContent: 'center' })}>
        <Text style={{ color: '#fff', fontSize: 17, fontWeight: '600' }}>Connect</Text>
      </Pressable>

      {dish.host && (
        <>
          <SectionTitle>This dish</SectionTitle>
          <Section>
            <ValueRow label="ID" value={dish.deviceId ?? 'Unknown'} />
            <ValueRow label="Kind" value={dish.isSimulator ? 'Simulator' : 'Starlink dish'} />
            <ValueRow label="History on this phone" value={historyLength(dish.samples)} />
          </Section>
          <Pressable accessibilityRole="button" onPress={() => close(() => dish.reset())} style={({ pressed }) => ({ marginTop: 12, alignSelf: 'center', padding: 12, opacity: pressed ? 0.5 : 1 })}>
            <Text style={{ color: colors.danger, fontSize: 17 }}>Erase history on this phone</Text>
          </Pressable>

          {dish.traffic.length > 0 && (
            <>
              <SectionTitle>Recent requests</SectionTitle>
              <View style={{ backgroundColor: '#1C1C1E', borderRadius: radius.md, borderCurve: 'continuous', padding: 14, gap: 6 }}>
                {dish.traffic.slice(0, 10).map((t, i) => (
                  <Text key={i} numberOfLines={1} style={{ fontFamily: 'Menlo', fontSize: 11.5, color: t.ok ? '#E5E5EA' : '#FF453A' }}>
                    {new Date(t.at).toLocaleTimeString('en-GB')} {t.method} {t.ok ? `${(t.responseBytes / 1024).toFixed(t.responseBytes > 10240 ? 0 : 1)} KB` : t.error} {t.ms} ms
                  </Text>
                ))}
              </View>
              <Footnote>SpaceX.API.Device.Device/Handle over gRPC-web, decoded on the phone.</Footnote>
            </>
          )}

        </>
      )}
    </ScrollView>
  );
}
