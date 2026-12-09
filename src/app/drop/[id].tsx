import * as Haptics from 'expo-haptics';
import { Stack, useLocalSearchParams, useNavigation } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { isBlocked } from '~engine/analysis/classify';
import { CAUSE_LABEL } from '~engine/analysis/report';
import { Section, ValueRow } from '@/components/grouped';
import { SkyDome } from '@/components/sky-dome';
import { SkyMap, type Track } from '@/components/sky-map';
import { useDish } from '@/data/dish-provider';
import { clock, dayLabel, duration, explain } from '@/data/format';
import { sky, visibleAt } from '@/data/sky';
import { causeColor, colors, radius, spacing, type } from '@/theme';

/** Replay this much before and after the dropout: enough to see the satellite approach and leave. */
const PAD_MS = 25_000;

function sureness(c: number) {
  if (c >= 0.9) return 'Very sure';
  if (c >= 0.7) return 'Fairly sure';
  if (c >= 0.5) return 'Best guess';
  return 'Not enough evidence';
}

function Scrubber({
  progress,
  from,
  to,
  highlight,
}: {
  progress: ReturnType<typeof useSharedValue<number>>;
  from: number;
  to: number;
  highlight: [number, number];
}) {
  const [width, setWidth] = useState(1);
  const [playing, setPlaying] = useState(false);
  const knob = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.get() * width - 12 }],
  }));
  const pan = Gesture.Pan()
    .minDistance(0)
    .onBegin((e) => {
      cancelAnimation(progress);
      progress.set(Math.min(1, Math.max(0, e.x / width)));
    })
    .onUpdate((e) => {
      progress.set(Math.min(1, Math.max(0, e.x / width)));
    })
    .onEnd(() => runOnJS(setPlaying)(false));

  const play = () => {
    void Haptics.selectionAsync();
    if (progress.get() >= 0.99) progress.set(0);
    setPlaying(true);
    progress.set(
      withTiming(
        1,
        { duration: (1 - progress.get()) * 8000, easing: Easing.linear },
        (done) => {
          if (done) runOnJS(setPlaying)(false);
        },
      ),
    );
  };
  const span = to - from;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        alignSelf: 'stretch',
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Pause replay' : 'Replay this dropout'}
        onPress={() => {
          if (playing) {
            cancelAnimation(progress);
            setPlaying(false);
          } else play();
        }}
        style={{
          width: 36,
          height: 36,
          borderRadius: 18,
          backgroundColor: colors.tintSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <SymbolView
          name={playing ? 'pause.fill' : 'play.fill'}
          size={14}
          tintColor={colors.tint}
        />
      </Pressable>
      <View style={{ flex: 1, gap: 6 }}>
        <GestureDetector gesture={pan}>
          <View
            accessibilityRole="adjustable"
            accessibilityLabel="Replay position"
            onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
            style={{ height: 28, justifyContent: 'center' }}
          >
            <View
              style={{
                height: 4,
                borderRadius: 2,
                backgroundColor: colors.fill,
              }}
            >
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  borderRadius: 2,
                  left: `${((highlight[0] - from) / span) * 100}%`,
                  width: `${((highlight[1] - highlight[0]) / span) * 100}%`,
                  backgroundColor: causeColor.sky,
                }}
              />
            </View>
            <Animated.View
              style={[
                {
                  position: 'absolute',
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  backgroundColor: '#fff',
                  boxShadow: '0 1px 4px rgba(0,0,0,0.22)',
                },
                knob,
              ]}
            />
          </View>
        </GestureDetector>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={[type.caption, { fontVariant: ['tabular-nums'] }]}>
            {clock(from, true)}
          </Text>
          <Text style={[type.caption, { fontVariant: ['tabular-nums'] }]}>
            {clock(to, true)}
          </Text>
        </View>
      </View>
    </View>
  );
}

export default function DropDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { dropById, store, drops } = useDish();
  const d = dropById(id);
  const { width } = useWindowDimensions();
  // A Skia canvas created mid-push stays blank until something redraws it, so
  // draw the map once the screen has finished sliding in.
  const navigation = useNavigation();
  const [mapReady, setMapReady] = useState(false);
  useEffect(() => {
    const show = () => setMapReady(true);
    const fallback = setTimeout(show, 700);
    const unsubscribe = navigation.addListener('transitionEnd' as never, show);
    return () => {
      clearTimeout(fallback);
      unsubscribe();
    };
  }, [navigation]);
  const size = Math.min(320, width - 32 - 28 - 36);
  const progress = useSharedValue(
    (PAD_MS * 0.8) / (2 * PAD_MS + (d ? d.endMs - d.startMs : 0)),
  );

  const from = d ? d.startMs - PAD_MS : 0;
  const to = d ? d.endMs + PAD_MS : 0;
  const sat = d?.blockedSats.slice().sort((a, b) => b.el - a.el)[0];

  const [view, setView] = useState<'3d' | 'top'>('3d');

  const replay = useMemo(() => {
    if (!d || !sat || !store) return null;
    const steps = 120;
    const times = Array.from({ length: steps + 1 }, (_, i) => new Date(from + ((to - from) * i) / steps));
    const path = (id: number) => {
      const pts = [];
      for (const t of times) {
        const p = sky().position(id, t);
        if (!p) return null;
        pts.push(p);
      }
      return pts;
    };
    const pts = path(sat.id);
    if (!pts) return null;
    const blocked = pts.map((p) => p.el > 0 && isBlocked(store, p.az, p.el));
    const others = visibleAt(d.startMs)
      .filter((o) => o.id !== sat.id)
      .slice(0, 14)
      .map((o) => path(o.id))
      .filter((o): o is NonNullable<typeof o> => !!o);
    const atStart = pts[Math.round(((d.startMs - from) / (to - from)) * steps)];
    // The connection over time: on this satellite, dropped, then handed to the
    // highest satellite in clear sky when the dropout ended.
    const endStep = Math.min(steps, Math.round(((d.endMs - from) / (to - from)) * steps));
    let nextIndex = -1;
    others.forEach((o, i) => {
      const p = o[endStep];
      if (p.el >= 25 && !isBlocked(store, p.az, p.el) && (nextIndex < 0 || p.el > others[nextIndex][endStep].el)) nextIndex = i;
    });
    const link = times.map((t) => (t.getTime() < d.startMs ? 0 : t.getTime() < d.endMs ? 1 : nextIndex >= 0 ? 2 : 0));
    return { pts, blocked, others, link, nextIndex, focusAz: atStart?.az ?? sat.az };
  }, [d, sat, store, from, to]);
  const moving = replay?.pts;
  const tracks: Track[] = moving ? [{ points: moving, color: '#000000', width: 2 }] : [];

  if (!d || !store) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          padding: spacing.lg,
        }}
      >
        <Text style={type.subhead}>
          This dropout is no longer in the last 7 days.
        </Text>
      </View>
    );
  }

  const midnight = new Date(d.startMs).setHours(0, 0, 0, 0);
  const sameDay = drops.filter(
    (x) =>
      x.cause === d.cause &&
      x.startMs >= midnight &&
      x.startMs < midnight + 86400e3,
  );
  const evidence = [...d.evidence];
  if (d.cause === 'sky' && sameDay.length > 1)
    evidence.push({
      label: `Same patch ${dayLabel(d.startMs).toLowerCase()}`,
      value: `${sameDay.length} dropouts, ${duration(sameDay.reduce((a, x) => a + x.durS, 0))}`,
    });
  evidence.push({ label: 'How sure', value: sureness(d.confidence) });

  return (
    <>
      <Stack.Screen
        options={{ title: `${dayLabel(d.startMs)}, ${clock(d.startMs)}` }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          padding: spacing.md,
          gap: spacing.md,
          paddingBottom: 60,
        }}
      >
        <View style={{ gap: 6, paddingHorizontal: spacing.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View
              style={{
                width: 12,
                height: 12,
                borderRadius: 6,
                backgroundColor: causeColor[d.cause],
              }}
            />
            <Text style={type.title}>{CAUSE_LABEL[d.cause]}</Text>
          </View>
          <Text
            selectable
            style={[type.callout, { color: colors.tertiaryLabel }]}
          >
            {explain(d)}
          </Text>
        </View>

        <View
          style={{
            backgroundColor: colors.surface,
            borderRadius: radius.lg,
            borderCurve: 'continuous',
            padding: 14,
            alignItems: 'center',
            gap: 10,
          }}
        >
          {replay && (
            <View style={{ flexDirection: 'row', alignSelf: 'stretch', backgroundColor: colors.fill, borderRadius: 9, borderCurve: 'continuous', padding: 2 }}>
              {(['3d', 'top'] as const).map((v) => (
                <Pressable
                  key={v}
                  accessibilityRole="button"
                  accessibilityState={{ selected: view === v }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setView(v);
                  }}
                  style={{
                    flex: 1,
                    paddingVertical: 6,
                    borderRadius: 7,
                    borderCurve: 'continuous',
                    alignItems: 'center',
                    backgroundColor: view === v ? colors.surface : 'transparent',
                    boxShadow: view === v ? '0 1px 3px rgba(0,0,0,0.12)' : undefined,
                  }}>
                  <Text style={{ fontSize: 13, fontWeight: view === v ? '600' : '500', color: colors.label }}>{v === '3d' ? '3D' : 'Top view'}</Text>
                </Pressable>
              ))}
            </View>
          )}
          {replay && view === '3d' ? (
            <SkyDome
              ready={mapReady}
              map={{ snr: store.obstructionSnr, n: store.obstructionN, maxTheta: store.obstructionMaxTheta }}
              width={width - 32 - 28}
              height={Math.round((width - 32 - 28) * 0.86)}
              moving={replay.pts}
              movingBlocked={replay.blocked}
              others={replay.others}
              link={replay.link}
              nextIndex={replay.nextIndex}
              progress={progress}
              focusAz={replay.focusAz}
            />
          ) : (
          <SkyMap
            ready={mapReady}
            map={{
              snr: store.obstructionSnr,
              n: store.obstructionN,
              maxTheta: store.obstructionMaxTheta,
            }}
            size={size}
            tracks={tracks}
            moving={moving}
            progress={progress}
            label={
              sat
                ? `Sky map. The path of ${sat.name} runs into the orange blocked patch at the moment of the dropout.`
                : undefined
            }
          />
          )}
          {moving ? (
            <Scrubber
              progress={progress}
              from={from}
              to={to}
              highlight={[d.startMs, d.endMs]}
            />
          ) : (
            <Text style={[type.footnote, { textAlign: 'center' }]}>
              {d.cause === 'sky'
                ? 'No tracked satellite crossed the blocked patch at that moment.'
                : 'Nothing in the sky explains this one. The orange patch is where your view is blocked.'}
            </Text>
          )}
        </View>
        {sat && (
          <Text
            style={[
              type.footnote,
              { marginTop: -6, marginHorizontal: spacing.md },
            ]}
          >
            {sat.name}, from public orbit data. The dish doesn’t say which
            satellite it was using, so this is the one crossing your blocked sky
            at that moment.
          </Text>
        )}

        <Section>
          {evidence.map((e) => (
            <ValueRow key={e.label} label={e.label} value={e.value} />
          ))}
        </Section>
      </ScrollView>
    </>
  );
}
