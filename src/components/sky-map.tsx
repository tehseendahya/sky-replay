/**
 * The sky as the dish sees it, drawn with Skia: grey cells are sky satellites
 * have crossed cleanly, orange cells are blocked (from the dish's obstruction
 * map). Satellite tracks are real orbits (SGP4). The moving dot is driven by a
 * Reanimated shared value, so scrubbing never re-renders React.
 */
import { Canvas, Circle, Group, Path, Skia } from '@shopify/react-native-skia';
import { useMemo } from 'react';
import { Text, View } from 'react-native';
import Animated, {
  FadeIn,
  useDerivedValue,
  type SharedValue,
} from 'react-native-reanimated';

import type { SkyPos } from '~engine/geometry/sky';
import { causeColor, colors } from '@/theme';

export interface MapData {
  snr: Float32Array | null;
  n: number;
  maxTheta: number;
}

export interface Track {
  points: SkyPos[];
  color: string;
  width?: number;
}

/** Sky position to canvas coordinates, centred, north up. */
export function project(p: SkyPos, size: number, maxTheta: number) {
  const r = ((90 - p.el) / maxTheta) * (size / 2);
  const a = (p.az * Math.PI) / 180;
  return { x: size / 2 + r * Math.sin(a), y: size / 2 - r * Math.cos(a) };
}

export function SkyMap({
  map,
  size,
  tracks = [],
  moving,
  progress,
  label,
  compact = false,
  ready = true,
}: {
  /** False while the screen is still animating in; the map fades in after. */
  ready?: boolean;
  map: MapData;
  size: number;
  tracks?: Track[];
  /** Positions of the highlighted satellite over the replay window, evenly spaced in time. */
  moving?: SkyPos[];
  progress?: SharedValue<number>;
  label?: string;
  compact?: boolean;
}) {
  const { clear, blocked } = useMemo(() => {
    const clearB = Skia.PathBuilder.Make();
    const blockedB = Skia.PathBuilder.Make();
    const { snr, n } = map;
    if (!snr || !n)
      return { clear: clearB.detach(), blocked: blockedB.detach() };
    const cell = size / n;
    const c = (n - 1) / 2;
    for (let r = 0; r < n; r++) {
      for (let k = 0; k < n; k++) {
        const v = snr[r * n + k];
        if (v < 0) continue;
        if (Math.hypot(k - c, r - c) > c) continue;
        const rect = Skia.XYWHRect(
          k * cell + 0.15,
          r * cell + 0.15,
          cell - 0.3,
          cell - 0.3,
        );
        (v < 0.5 ? blockedB : clearB).addRect(rect);
      }
    }
    return { clear: clearB.detach(), blocked: blockedB.detach() };
  }, [map, size]);

  const trackPaths = useMemo(
    () =>
      tracks.map((t) => {
        const b = Skia.PathBuilder.Make();
        t.points.forEach((pt, i) => {
          const { x, y } = project(pt, size, map.maxTheta);
          if (i === 0) b.moveTo(x, y);
          else b.lineTo(x, y);
        });
        return { p: b.detach(), color: t.color, width: t.width ?? 1.5 };
      }),
    [tracks, size, map.maxTheta],
  );

  const pts = useMemo(
    () => (moving ?? []).map((m) => project(m, size, map.maxTheta)),
    [moving, size, map.maxTheta],
  );
  const xs = useMemo(() => pts.map((p) => p.x), [pts]);
  const ys = useMemo(() => pts.map((p) => p.y), [pts]);
  const cx = useDerivedValue(() => {
    if (!xs.length || !progress) return -100;
    const f = Math.min(1, Math.max(0, progress.value)) * (xs.length - 1);
    const i = Math.floor(f);
    const j = Math.min(xs.length - 1, i + 1);
    return xs[i] + (xs[j] - xs[i]) * (f - i);
  });
  const cy = useDerivedValue(() => {
    if (!ys.length || !progress) return -100;
    const f = Math.min(1, Math.max(0, progress.value)) * (ys.length - 1);
    const i = Math.floor(f);
    const j = Math.min(ys.length - 1, i + 1);
    return ys[i] + (ys[j] - ys[i]) * (f - i);
  });

  const horizon25 = ((90 - 25) / map.maxTheta) * (size / 2);
  const ring60 = ((90 - 60) / map.maxTheta) * (size / 2);
  const pad = compact ? 0 : 18;
  const compassStyle = {
    position: 'absolute' as const,
    fontSize: 12,
    fontWeight: '600' as const,
    color: colors.secondaryLabel,
  };

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={
        label ??
        'Map of the sky as the dish sees it. Grey is clear sky, orange is blocked.'
      }
      style={{ width: size + pad * 2, height: size + pad * 2 }}
    >
      {ready && (
        <Animated.View
          entering={FadeIn.duration(250)}
          style={{
            position: 'absolute',
            left: pad,
            top: pad,
            width: size,
            height: size,
          }}
        >
          <Canvas style={{ width: size, height: size }}>
            <Circle
              cx={size / 2}
              cy={size / 2}
              r={horizon25}
              color={colors.skyBackground}
            />
            <Circle
              cx={size / 2}
              cy={size / 2}
              r={horizon25}
              color={colors.skyRing}
              style="stroke"
              strokeWidth={1}
            />
            {!compact && (
              <Circle
                cx={size / 2}
                cy={size / 2}
                r={ring60}
                color={colors.fill}
                style="stroke"
                strokeWidth={1}
              />
            )}
            <Path path={clear} color={colors.skyClear} />
            <Path path={blocked} color={causeColor.sky} />
            {trackPaths.map((t, i) => (
              <Path
                key={i}
                path={t.p}
                color={t.color}
                style="stroke"
                strokeWidth={t.width}
                strokeCap="round"
                strokeJoin="round"
              />
            ))}
            {moving && moving.length > 0 && (
              <Group>
                <Circle cx={cx} cy={cy} r={9} color="rgba(0,0,0,0.10)" />
                <Circle cx={cx} cy={cy} r={5} color="#FFFFFF" />
                <Circle cx={cx} cy={cy} r={3.5} color="#000000" />
              </Group>
            )}
          </Canvas>
        </Animated.View>
      )}
      {!compact && (
        <>
          <Text
            style={[
              compassStyle,
              { top: 0, left: 0, right: 0, textAlign: 'center' },
            ]}
          >
            N
          </Text>
          <Text
            style={[
              compassStyle,
              { bottom: 0, left: 0, right: 0, textAlign: 'center' },
            ]}
          >
            S
          </Text>
          <Text style={[compassStyle, { left: 2, top: size / 2 + pad - 8 }]}>
            W
          </Text>
          <Text style={[compassStyle, { right: 3, top: size / 2 + pad - 8 }]}>
            E
          </Text>
        </>
      )}
    </View>
  );
}
