import { router, Stack } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { humanCause, type Cause, type Classified } from '~engine/analysis/classify';
import { blockedPatches, CAUSE_LABEL, totalsByCause } from '~engine/analysis/report';
import { CauseDot, LinkRow, Section, SectionTitle } from '@/components/grouped';
import { useDish } from '@/data/dish-provider';
import { capWord, clock, duration, minutesPhrase, times } from '@/data/format';
import { causeColor, colors, radius, spacing, type } from '@/theme';

function headline(drops: Classified[], direction?: string) {
  if (!drops.length) return 'No dropouts today. Your connection has been steady.';
  const total = drops.reduce((a, d) => a + d.durS, 0);
  const t = totalsByCause(drops);
  const first = `You lost connection ${times(drops.length)}, ${minutesPhrase(total)} in total.`;
  const top = (Object.entries(t) as [Cause, { count: number }][]).sort((a, b) => b[1].count - a[1].count)[0];
  if (drops.length === 1) return `${first.replace(' in total', '')} ${CAUSE_LABEL[drops[0].cause]} was the cause.`;
  const n = top[1].count;
  const word = n === drops.length ? 'All' : capWord(n);
  switch (top[0]) {
    case 'sky':
      return `${first} ${word} of those came from ${direction ? `one blocked patch of sky to the ${direction}` : 'blocked sky'}.`;
    case 'network':
      return `${first} ${word} of those were on Starlink's side, not yours.`;
    case 'wifi':
      return `${first} ${word} of those were your Wi-Fi, not Starlink.`;
    case 'restart':
      return `${first} ${word} of those were the dish restarting.`;
    default:
      return first;
  }
}

function DayStrip({ drops, from, to }: { drops: Classified[]; from: number; to: number }) {
  const span = to - from;
  const causes = [...new Set(drops.map((d) => d.cause))];
  return (
    <View style={{ backgroundColor: colors.surface, borderRadius: radius.md, borderCurve: 'continuous', padding: spacing.md, paddingBottom: 12, gap: spacing.sm }}>
      <View
        style={{ height: 36 }}
        accessible
        accessibilityLabel={`Timeline of today with ${drops.length} dropouts`}>
        <View style={{ position: 'absolute', left: 0, right: 0, top: 17, height: 2, backgroundColor: colors.fill }} />
        {[0, 0.25, 0.5, 0.75].map((f) => (
          <View key={f} style={{ position: 'absolute', top: 12, width: 1, height: 12, backgroundColor: '#C7C7CC', left: `${(((from + f * 86400e3 - from) / span) * 100).toFixed(2)}%` }} />
        ))}
        {drops.map((d) => (
          <View
            key={d.id}
            style={{
              position: 'absolute', top: 4, height: 28, borderRadius: 2,
              left: `${(((d.startMs - from) / span) * 100).toFixed(3)}%`,
              width: Math.max(3, ((d.endMs - d.startMs) / span) * 340),
              backgroundColor: causeColor[d.cause],
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {['12 AM', '6 AM', 'Noon', '6 PM', 'Now'].map((l, i) => (
          <Text key={l} style={[type.caption, { fontVariant: ['tabular-nums'], opacity: i === 4 || from + i * 0.25 * 86400e3 < to ? 1 : 0 }]}>{l}</Text>
        ))}
      </View>
      {causes.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4, paddingTop: 6 }}>
          {causes.map((c) => (
            <View key={c} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <CauseDot color={causeColor[c]} size={8} />
              <Text style={{ fontSize: 13, color: colors.tertiaryLabel }}>{CAUSE_LABEL[c]}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

/** While the dish is reporting an outage: what it says, live. */
function HappeningNow() {
  const { live } = useDish();
  const pulse = useSharedValue(1);
  const on = !!live?.outage;
  useEffect(() => {
    if (on) pulse.set(withRepeat(withTiming(0.25, { duration: 600 }), -1, true));
    else {
      cancelAnimation(pulse);
      pulse.set(1);
    }
  }, [on, pulse]);
  const dotStyle = useAnimatedStyle(() => ({ opacity: pulse.get() }));
  if (!live?.outage) return null;
  const secs = Math.max(0, Math.round(((live.atMs ?? live.outage.startMs) - live.outage.startMs) / 1000));
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14,
        backgroundColor: colors.surface, borderRadius: radius.md, borderCurve: 'continuous',
        boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
      }}>
      <Animated.View style={[{ width: 12, height: 12, borderRadius: 6, backgroundColor: colors.danger }, dotStyle]} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 16, fontWeight: '600' }}>
          Offline now. Dish reports: {humanCause(live.outage.cause).toLowerCase()}
        </Text>
        <Text style={{ fontSize: 14, color: colors.secondaryLabel, fontVariant: ['tabular-nums'] }}>
          {`${secs} s so far. The full story when it’s back.`}
        </Text>
      </View>
    </View>
  );
}

function JustLabelled() {
  const { justLabelled: d, dismissJustLabelled } = useDish();
  if (!d) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Opens the dropout"
      onPress={() => {
        dismissJustLabelled();
        router.push({ pathname: '/drop/[id]', params: { id: d.id } });
      }}
      style={({ pressed }) => ({
        marginTop: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14,
        backgroundColor: pressed ? colors.fill : colors.surface, borderRadius: radius.md, borderCurve: 'continuous',
        boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
      })}>
      <CauseDot color={causeColor[d.cause]} size={12} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 16, fontWeight: '600' }}>Dropout just now: {CAUSE_LABEL[d.cause].replace(/^(?!Starlink)[A-Z]/, (c) => c.toLowerCase())}</Text>
        <Text style={{ fontSize: 14, color: colors.secondaryLabel }}>{duration(d.durS)} at {clock(d.startMs, true)}. Tap to see why.</Text>
      </View>
      <Pressable accessibilityLabel="Dismiss" hitSlop={12} onPress={dismissJustLabelled}>
        <SymbolView name="xmark" size={13} tintColor={colors.secondaryLabel} weight="semibold" />
      </Pressable>
    </Pressable>
  );
}

function Status() {
  const { phase, backfill, live, bootStartMs, host } = useDish();
  if (phase === 'needs-host') return null;
  let text: string;
  let dot: string = colors.success;
  if (phase === 'starting') text = `Connecting to ${host}…`;
  else if (phase === 'backfilling') text = `Reading a week of history from the dish… ${Math.round(backfill * 100)}%`;
  else if (phase === 'unreachable' || !live?.reachable) {
    text = "Can't reach the dish from this phone";
    dot = colors.danger;
  } else {
    text = `Cabin dish, ${live.dropRate > 0.5 ? 'offline right now' : `online${bootStartMs ? ` since ${clock(bootStartMs)}` : ''}, ${Math.round(live.latencyMs)} ms`}`;
    if (live.dropRate > 0.5) dot = '#FF9500';
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: spacing.xs }}>
      {phase === 'starting' || phase === 'backfilling' ? <ActivityIndicator size="small" /> : <CauseDot color={dot} size={8} />}
      <Text style={type.subhead}>{text}</Text>
    </View>
  );
}

export default function Today() {
  const { drops, store, phase, lastSyncMs } = useDish();
  const now = lastSyncMs ?? 0;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const today = drops.filter((d) => d.startMs >= midnight);
  const patch = store ? blockedPatches(store)[0] : undefined;

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable accessibilityLabel="Dish settings" onPress={() => router.push('/connect')} hitSlop={10}>
              <SymbolView name="antenna.radiowaves.left.and.right" size={22} tintColor={colors.tint} />
            </Pressable>
          ),
        }}
      />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: spacing.md, paddingTop: spacing.xs, paddingBottom: 120 }}>
        <Status />
        {phase === 'needs-host' ? (
          <View style={{ marginTop: spacing.lg, gap: spacing.md }}>
            <Text style={type.headline}>Connect to your dish to see why your connection drops.</Text>
            <Pressable onPress={() => router.push('/connect')} style={({ pressed }) => ({ height: 50, borderRadius: 14, backgroundColor: colors.tint, opacity: pressed ? 0.8 : 1, alignItems: 'center', justifyContent: 'center' })}>
              <Text style={{ color: '#fff', fontSize: 17, fontWeight: '600' }}>Connect</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <HappeningNow />
            <JustLabelled />
            {phase !== 'backfilling' && phase !== 'starting' && (
              <Text selectable style={[type.headline, { marginTop: 20, marginHorizontal: spacing.xs }]}>{headline(today, patch?.direction)}</Text>
            )}
            <View style={{ marginTop: 20 }}>
              <DayStrip drops={today} from={midnight} to={now} />
            </View>
            {today.length > 0 && (
              <>
                <SectionTitle>Dropouts</SectionTitle>
                <Section>
                  {today.map((d) => (
                    <LinkRow
                      key={d.id}
                      dot={causeColor[d.cause]}
                      title={clock(d.startMs)}
                      subtitle={d.confidence < 0.6 ? `${CAUSE_LABEL[d.cause]}, probably` : CAUSE_LABEL[d.cause]}
                      value={duration(d.durS)}
                      onPress={() => router.push({ pathname: '/drop/[id]', params: { id: d.id } })}
                    />
                  ))}
                </Section>
              </>
            )}
          </>
        )}
      </ScrollView>
    </>
  );
}
