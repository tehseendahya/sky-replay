import { router } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';

import type { Cause, Classified } from '~engine/analysis/classify';
import { blockedPatches, busiestWindow, byDay, byHourOfDay, totalsByCause } from '~engine/analysis/report';
import { LinkRow, Section, SectionTitle } from '@/components/grouped';
import { SkyMap } from '@/components/sky-map';
import { useDish } from '@/data/dish-provider';
import { duration } from '@/data/format';
import { causeColor, colors, radius, spacing, type } from '@/theme';

const STACK: Cause[] = ['sky', 'restart', 'network', 'wifi', 'unknown'];

function Bars({ drops, now }: { drops: Classified[]; now: number }) {
  const days = byDay(drops, 7, now);
  const secs = (d: (typeof days)[number], c: Cause) => drops.filter((x) => x.cause === c && x.startMs >= d.dayStart && x.startMs < d.dayStart + 86400e3).reduce((a, x) => a + x.durS, 0);
  const max = Math.max(60, ...days.map((d) => d.seconds));
  const H = 96;
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12, height: H, borderBottomWidth: 0.5, borderBottomColor: colors.separator }}>
        {days.map((d) => (
          <View
            key={d.dayStart}
            accessible
            accessibilityLabel={`${new Date(d.dayStart).toLocaleDateString('en-US', { weekday: 'long' })}: ${duration(d.seconds)} offline`}
            style={{ flex: 1, height: H, justifyContent: 'flex-end', gap: 1 }}>
            {STACK.map((c) => {
              const h = (secs(d, c) / max) * (H - 4);
              return h > 0 ? <View key={c} style={{ height: Math.max(2, h), backgroundColor: causeColor[c] }} /> : null;
            }).reverse()}
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 12, marginTop: 6 }}>
        {days.map((d) => (
          <Text key={d.dayStart} style={[type.caption, { flex: 1, textAlign: 'center' }]}>
            {new Date(d.dayStart).toLocaleDateString('en-US', { weekday: 'narrow' })}
          </Text>
        ))}
      </View>
    </View>
  );
}

function HourChart({ drops, cause }: { drops: Classified[]; cause: Cause }) {
  const hours = byHourOfDay(drops).map((h) => h[cause]);
  const max = Math.max(1, ...hours);
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 56 }}>
        {hours.map((n, i) => (
          <View key={i} style={{ flex: 1, height: Math.max(2, (n / max) * 56), borderRadius: 1.5, backgroundColor: n ? causeColor[cause] : colors.fill }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
        {['12 AM', '6 AM', 'Noon', '6 PM', '12 AM'].map((l, i) => (
          <Text key={i} style={type.caption}>{l}</Text>
        ))}
      </View>
    </View>
  );
}

const card = { backgroundColor: colors.surface, borderRadius: radius.md, borderCurve: 'continuous' as const, padding: spacing.md, gap: 12 };

export default function Patterns() {
  const { drops, store, lastSyncMs } = useDish();
  const now = lastSyncMs ?? 0;
  const week = drops.filter((d) => d.startMs >= now - 7 * 86400e3);
  const t = totalsByCause(week);
  const totalS = week.reduce((a, d) => a + d.durS, 0);
  const patches = store ? blockedPatches(store) : [];
  const blockedPct = patches.reduce((a, p) => a + p.fractionOfSky, 0) * 100;
  const net = week.filter((d) => d.cause === 'network');
  const busy = busiestWindow(net, 'network');

  const fixes = (
    [
      t.sky.seconds && { cause: 'sky' as Cause, title: patches[0] ? `Clear the ${patches[0].direction} patch` : 'Clear the blocked sky', body: 'Trim what is in the way, or move the dish where it can see past it.' },
      t.restart.seconds && { cause: 'restart' as Cause, title: 'Restarts', body: `The dish restarted ${t.restart.count} time${t.restart.count > 1 ? 's' : ''}, usually for software updates.` },
      t.network.seconds && { cause: 'network' as Cause, title: 'Ask Starlink about network gaps', body: `${t.network.count} gap${t.network.count > 1 ? 's' : ''} with no satellite assigned. Use the Report tab.` },
      t.wifi.seconds && { cause: 'wifi' as Cause, title: 'Fix your Wi-Fi', body: 'Your phone lost the router while the dish was fine. Move closer or restart the router.' },
    ].filter(Boolean) as { cause: Cause; title: string; body: string }[]
  ).sort((a, b) => t[b.cause].seconds - t[a.cause].seconds);

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: spacing.md, paddingTop: spacing.xs, paddingBottom: 120 }}>
      <Text style={[type.subhead, { marginHorizontal: spacing.xs }]}>
        {new Date(now - 6 * 86400e3).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} to {new Date(now).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
      </Text>

      <View style={[card, { marginTop: 18 }]}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Text style={{ fontSize: 17, fontWeight: '600' }}>Time offline</Text>
          <Text style={[type.subhead, { fontVariant: ['tabular-nums'] }]}>{duration(totalS)}, {week.length} dropouts</Text>
        </View>
        <Bars drops={week} now={now} />
      </View>

      {patches.length > 0 && store && (
        <>
          <SectionTitle>Your blocked sky</SectionTitle>
          <View style={[card, { flexDirection: 'row', alignItems: 'center', gap: spacing.md }]}>
            <SkyMap compact map={{ snr: store.obstructionSnr, n: store.obstructionN, maxTheta: store.obstructionMaxTheta }} size={120} label={`Sky map: ${blockedPct.toFixed(1)}% blocked, mostly to the ${patches[0].direction}`} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{blockedPct.toFixed(1)}% blocked</Text>
              <Text style={type.subhead}>Mostly to the {patches[0].direction}, up to {patches[0].elMax}° above the horizon. It caused {t.sky.count} of {week.length} dropouts.</Text>
            </View>
          </View>
        </>
      )}

      {net.length >= 2 && (
        <>
          <SectionTitle>Network gaps by time of day</SectionTitle>
          <View style={card}>
            <HourChart drops={net} cause="network" />
            <Text style={type.subhead}>
              {busy && busy.share >= 0.5 ? `${Math.round(busy.share * 100)}% happened ${busy.label}, when your area is busiest.` : 'Spread across the day, with no clear busy hour.'}
            </Text>
          </View>
        </>
      )}

      {fixes.length > 0 && (
        <>
          <SectionTitle>What would help most</SectionTitle>
          <Section>
            {fixes.map((f) => (
              <View key={f.cause} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, paddingLeft: spacing.md, paddingRight: spacing.md }}>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={{ fontSize: 17 }}>{f.title}</Text>
                  <Text style={[type.subhead, { lineHeight: 20 }]}>{f.body}</Text>
                </View>
                <Text accessibilityLabel={`${Math.round((t[f.cause].seconds / totalS) * 100)} percent of time offline`} style={{ fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                  {Math.round((t[f.cause].seconds / totalS) * 100)}%
                </Text>
              </View>
            ))}
          </Section>
          <Text style={[type.footnote, { marginTop: spacing.sm, marginHorizontal: spacing.md }]}>Share of this week’s time offline each fix would remove.</Text>
        </>
      )}

      {week.length > 0 && (
        <>
          <SectionTitle>Longest this week</SectionTitle>
          <Section>
            {[...week].sort((a, b) => b.durS - a.durS).slice(0, 3).map((d) => (
              <LinkRow
                key={d.id}
                dot={causeColor[d.cause]}
                title={new Date(d.startMs).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
                value={duration(d.durS)}
                onPress={() => router.push({ pathname: '/drop/[id]', params: { id: d.id } })}
              />
            ))}
          </Section>
        </>
      )}
    </ScrollView>
  );
}
