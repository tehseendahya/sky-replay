/**
 * The replay in 3D: the dish at the centre of its sky, drawn as a dome.
 *
 * A tiny renderer, not a 3D engine. Every point (obstruction-map cells, orbit
 * tracks, elevation rings) is a direction in the sky, placed on a unit dome
 * and projected with a perspective camera on the UI thread every frame
 * (Reanimated worklets drawing through Skia). React never re-renders while it
 * moves: the camera angle and the replay time are shared values.
 *
 * The line from the dish to its satellite is the point of the view: it is
 * solid while the satellite has clear sky and turns into a broken orange line
 * while the satellite is behind the blocked patch.
 */
import { Canvas, Circle, DashPathEffect, Group, Line, Oval, Points, Text as SkText, matchFont, vec } from '@shopify/react-native-skia';
import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Easing, useDerivedValue, useFrameCallback, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';

import type { SkyPos } from '~engine/geometry/sky';
import { causeColor, colors } from '@/theme';

export interface DomeMap {
  snr: Float32Array | null;
  n: number;
  maxTheta: number;
}

const D2R = Math.PI / 180;
const CAMERA_DISTANCE = 3.4;
const VIEW_PITCH = 26 * D2R;
const TOP_PITCH = 90 * D2R;

/** Flat [x, y, z, x, y, z, ...] for directions on the unit dome. East +x, up +y, north +z. */
function onDome(points: { az: number; el: number }[], r = 1) {
  const out: number[] = [];
  for (const p of points) {
    const el = p.el * D2R;
    const az = p.az * D2R;
    out.push(r * Math.cos(el) * Math.sin(az), r * Math.sin(el), r * Math.cos(el) * Math.cos(az));
  }
  return out;
}

function ring(el: number, steps = 96) {
  return onDome(Array.from({ length: steps + 1 }, (_, i) => ({ az: (i / steps) * 360, el })));
}

function arc(az: number, steps = 40) {
  return onDome(Array.from({ length: steps + 1 }, (_, i) => ({ az, el: (i / steps) * 90 })));
}

/** Obstruction-map cells as dome points: every blocked cell, and a thinned grid of clear ones. */
function cellsOnDome(map: DomeMap) {
  const clear: { az: number; el: number }[] = [];
  const blocked: { az: number; el: number }[] = [];
  const { snr, n, maxTheta } = map;
  if (!snr || !n) return { clear: [], blocked: [] };
  // Inverse of skyToCell: cell centre -> direction.
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < n; k++) {
      const v = snr[r * n + k];
      if (v < 0) continue;
      const x = ((k + 0.5) / n) * 2 - 1;
      const y = ((r + 0.5) / n) * 2 - 1;
      const rad = Math.hypot(x, y);
      if (rad > 1) continue;
      const p = { az: ((Math.atan2(x, -y) / D2R) + 360) % 360, el: 90 - rad * maxTheta };
      if (v < 0.5) blocked.push(p);
      else if (r % 3 === 0 && k % 3 === 0) clear.push(p);
    }
  }
  return { clear: onDome(clear), blocked: onDome(blocked) };
}

const font = matchFont({ fontFamily: 'Helvetica Neue', fontSize: 11, fontWeight: '600' });

export function SkyDome({
  map, width, height, moving, movingBlocked, others = [], link, nextIndex = -1, progress, focusAz, ready = true,
}: {
  map: DomeMap;
  width: number;
  height: number;
  /** The satellite's positions over the replay window, evenly spaced in time. */
  moving?: SkyPos[];
  /** For each position in `moving`: is it behind blocked sky? */
  movingBlocked?: boolean[];
  /** Other satellites overhead during the window, same spacing. */
  others?: SkyPos[][];
  /**
   * The connection at each step of `moving`: 0 = linked to the moving
   * satellite, 1 = dropped, 2 = linked to `others[nextIndex]` (the handover).
   */
  link?: number[];
  nextIndex?: number;
  progress: SharedValue<number>;
  /** Compass direction to face; usually the blocked patch. */
  focusAz: number;
  /** False while the screen is still animating in. */
  ready?: boolean;
}) {
  const geo = useMemo(() => {
    const cells = cellsOnDome(map);
    return {
      clear: cells.clear,
      blocked: cells.blocked,
      horizon: ring(0),
      ring25: ring(25),
      ring60: ring(60),
      meridians: [arc(0), arc(90), arc(180), arc(270)],
      track: moving ? onDome(moving) : [],
      trackBlocked: moving ? onDome(moving.filter((_, i) => movingBlocked?.[i])) : [],
      link: link ?? (movingBlocked ?? []).map((b) => (b ? 1 : 0)),
      nextIndex,
      others: others.map((o) => onDome(o)),
      dish: onDome(Array.from({ length: 33 }, (_, i) => ({ az: (i / 32) * 360, el: 0 })), 0.075),
    };
  }, [map, moving, movingBlocked, others, link, nextIndex]);

  // Camera. Opens looking straight down (the same picture as the flat map),
  // then tilts into 3D and sways gently around the blocked patch.
  const pitch = useSharedValue(TOP_PITCH);
  const yawOffset = useSharedValue(0);
  const sway = useSharedValue(0);
  const swaying = useSharedValue(true);
  const clock = useSharedValue(0);
  const focus = focusAz * D2R;

  useEffect(() => {
    if (ready) pitch.set(withTiming(VIEW_PITCH, { duration: 1400, easing: Easing.inOut(Easing.cubic) }));
  }, [ready, pitch]);

  useFrameCallback((f) => {
    clock.set(clock.get() + (f.timeSincePreviousFrame ?? 16));
    if (swaying.get()) sway.set(0.28 * Math.sin(clock.get() / 3200));
  });

  const drag = Gesture.Pan()
    .activeOffsetX([-8, 8])
    .failOffsetY([-12, 12])
    .onBegin(() => {
      swaying.set(false);
    })
    .onChange((e) => {
      yawOffset.set(yawOffset.get() - e.changeX * 0.012);
    });

  const cx = width / 2;
  const cy = height * 0.64;
  const f = Math.min(width, height * 1.35) * 1.42;

  const frame = useDerivedValue(() => {
    const yaw = focus + sway.get() + yawOffset.get();
    const sY = Math.sin(yaw);
    const cY = Math.cos(yaw);
    const sP = Math.sin(pitch.get());
    const cP = Math.cos(pitch.get());
    const project = (a: number[], i: number) => {
      const x = a[i];
      const y = a[i + 1];
      const z = a[i + 2];
      const x1 = x * cY - z * sY;
      const z1 = x * sY + z * cY;
      const y2 = y * cP + z1 * sP;
      const z2 = -y * sP + z1 * cP;
      const depth = CAMERA_DISTANCE + z2;
      return { x: cx + (f * x1) / depth, y: cy - (f * y2) / depth, z: z2 };
    };
    const split = (a: number[]) => {
      const near: { x: number; y: number }[] = [];
      const far: { x: number; y: number }[] = [];
      for (let i = 0; i < a.length; i += 3) {
        const p = project(a, i);
        (p.z > 0 ? far : near).push({ x: p.x, y: p.y });
      }
      return { near, far };
    };
    const line = (a: number[]) => {
      const out: { x: number; y: number }[] = [];
      for (let i = 0; i < a.length; i += 3) {
        const p = project(a, i);
        out.push({ x: p.x, y: p.y });
      }
      return out;
    };

    const horizon = line(geo.horizon);
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (const p of horizon) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    // Where the satellites are at this moment of the replay.
    const t = Math.min(1, Math.max(0, progress.get()));
    const at = (a: number[]) => {
      const steps = a.length / 3 - 1;
      if (steps < 0) return null;
      const fi = t * steps;
      const i = Math.floor(fi);
      const j = Math.min(steps, i + 1);
      const u = fi - i;
      const pt = [a[i * 3] + (a[j * 3] - a[i * 3]) * u, a[i * 3 + 1] + (a[j * 3 + 1] - a[i * 3 + 1]) * u, a[i * 3 + 2] + (a[j * 3 + 2] - a[i * 3 + 2]) * u];
      return project(pt, 0);
    };
    const sat = at(geo.track);
    const steps = geo.link.length - 1;
    const state = steps >= 0 ? geo.link[Math.round(t * steps)] : 0;
    const blocked = state === 1;
    const next = state === 2 && geo.nextIndex >= 0 && geo.others[geo.nextIndex] ? at(geo.others[geo.nextIndex]) : null;
    const target = next ?? sat;
    const others: { x: number; y: number }[] = [];
    for (const o of geo.others) {
      const p = at(o);
      if (p) others.push({ x: p.x, y: p.y });
    }
    const dishC = project([0, 0.03, 0], 0);

    return {
      ground: { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
      horizon,
      ring25: line(geo.ring25),
      ring60: line(geo.ring60),
      meridians: geo.meridians.map(line),
      clear: split(geo.clear),
      blocked: split(geo.blocked),
      track: line(geo.track),
      trackBlocked: line(geo.trackBlocked),
      others,
      sat,
      target,
      next,
      blocked_: blocked,
      dish: line(geo.dish),
      dishC: { x: dishC.x, y: dishC.y },
      labels: [
        { t: 'N', ...project(onDomeW(0), 0) },
        { t: 'E', ...project(onDomeW(90), 0) },
        { t: 'S', ...project(onDomeW(180), 0) },
        { t: 'W', ...project(onDomeW(270), 0) },
      ],
    };
  });

  const groundX = useDerivedValue(() => frame.get().ground.x);
  const groundY = useDerivedValue(() => frame.get().ground.y);
  const groundW = useDerivedValue(() => frame.get().ground.w);
  const groundH = useDerivedValue(() => frame.get().ground.h);
  const horizon = useDerivedValue(() => frame.get().horizon);
  const ring25 = useDerivedValue(() => frame.get().ring25);
  const ring60 = useDerivedValue(() => frame.get().ring60);
  const mer0 = useDerivedValue(() => frame.get().meridians[0]);
  const mer1 = useDerivedValue(() => frame.get().meridians[1]);
  const mer2 = useDerivedValue(() => frame.get().meridians[2]);
  const mer3 = useDerivedValue(() => frame.get().meridians[3]);
  const clearFar = useDerivedValue(() => frame.get().clear.far);
  const clearNear = useDerivedValue(() => frame.get().clear.near);
  const blockedFar = useDerivedValue(() => frame.get().blocked.far);
  const blockedNear = useDerivedValue(() => frame.get().blocked.near);
  const track = useDerivedValue(() => frame.get().track);
  const trackBlocked = useDerivedValue(() => frame.get().trackBlocked);
  const otherPts = useDerivedValue(() => frame.get().others);
  const dish = useDerivedValue(() => frame.get().dish);
  const dishC = useDerivedValue(() => vec(frame.get().dishC.x, frame.get().dishC.y));
  const satP = useDerivedValue(() => {
    const s = frame.get().target;
    return s ? vec(s.x, s.y) : vec(-100, -100);
  });
  const nextX = useDerivedValue(() => frame.get().next?.x ?? -100);
  const nextY = useDerivedValue(() => frame.get().next?.y ?? -100);
  const satX = useDerivedValue(() => frame.get().sat?.x ?? -100);
  const satY = useDerivedValue(() => frame.get().sat?.y ?? -100);
  const linkClear = useDerivedValue(() => (frame.get().sat && !frame.get().blocked_ ? 1 : 0));
  const linkBroken = useDerivedValue(() => (frame.get().sat && frame.get().blocked_ ? 1 : 0));
  const lx = [
    useDerivedValue(() => frame.get().labels[0].x - 4),
    useDerivedValue(() => frame.get().labels[1].x - 3),
    useDerivedValue(() => frame.get().labels[2].x - 3),
    useDerivedValue(() => frame.get().labels[3].x - 5),
  ];
  const ly = [
    useDerivedValue(() => frame.get().labels[0].y + 4),
    useDerivedValue(() => frame.get().labels[1].y + 4),
    useDerivedValue(() => frame.get().labels[2].y + 4),
    useDerivedValue(() => frame.get().labels[3].y + 4),
  ];

  return (
    <GestureDetector gesture={drag}>
      <View
        accessibilityRole="image"
        accessibilityLabel="3D view of the sky over the dish. Grey dots are clear sky, orange is blocked. Drag sideways to turn it."
        style={{ width, height }}>
        {ready && (
          <Canvas style={{ width, height }}>
            <Oval x={groundX} y={groundY} width={groundW} height={groundH} color="#ECEDF1" />
            <Points points={horizon} mode="polygon" color={colors.skyRing} strokeWidth={1.2} />
            <Group opacity={0.9}>
              <Points points={mer0} mode="polygon" color={colors.skyRing} strokeWidth={1} />
              <Points points={mer1} mode="polygon" color={colors.skyRing} strokeWidth={1} />
              <Points points={mer2} mode="polygon" color={colors.skyRing} strokeWidth={1} />
              <Points points={mer3} mode="polygon" color={colors.skyRing} strokeWidth={1} />
              <Points points={ring60} mode="polygon" color={colors.skyRing} strokeWidth={1} />
            </Group>
            <Points points={ring25} mode="polygon" color={colors.skyRing} strokeWidth={1}>
              <DashPathEffect intervals={[3, 4]} />
            </Points>

            <Points points={clearFar} mode="points" color="rgba(142,148,160,0.35)" strokeWidth={2.2} strokeCap="round" />
            <Points points={blockedFar} mode="points" color={causeColor.sky} strokeWidth={3.2} strokeCap="round" />
            <Points points={otherPts} mode="points" color="rgba(60,60,67,0.28)" strokeWidth={3.5} strokeCap="round" />
            <Points points={track} mode="polygon" color="rgba(0,0,0,0.7)" strokeWidth={1.6} />
            <Points points={trackBlocked} mode="polygon" color={causeColor.sky} strokeWidth={3} strokeCap="round" />

            <Group opacity={linkClear}>
              <Line p1={dishC} p2={satP} color={colors.tint} strokeWidth={2} />
            </Group>
            <Group opacity={linkBroken}>
              <Line p1={dishC} p2={satP} color={causeColor.sky} strokeWidth={2}>
                <DashPathEffect intervals={[5, 5]} />
              </Line>
            </Group>

            <Points points={dish} mode="polygon" color="#8E8E93" strokeWidth={2} />
            <Circle c={dishC} r={2.5} color="#3A3A3C" />

            <Points points={clearNear} mode="points" color="rgba(142,148,160,0.6)" strokeWidth={2.4} strokeCap="round" />
            <Points points={blockedNear} mode="points" color={causeColor.sky} strokeWidth={3.4} strokeCap="round" />

            <Circle cx={nextX} cy={nextY} r={8} color="rgba(0,122,255,0.18)" />
            <Circle cx={nextX} cy={nextY} r={4} color={colors.tint} />
            <Circle cx={satX} cy={satY} r={9} color="rgba(0,0,0,0.10)" />
            <Circle cx={satX} cy={satY} r={5} color="#FFFFFF" />
            <Circle cx={satX} cy={satY} r={3.5} color="#000000" />

            {['N', 'E', 'S', 'W'].map((t, i) => (
              <SkText key={t} x={lx[i]} y={ly[i]} text={t} font={font} color={colors.secondaryLabel} />
            ))}
          </Canvas>
        )}
      </View>
    </GestureDetector>
  );
}

/** A horizon point just outside the dome, for compass labels. */
function onDomeW(az: number) {
  'worklet';
  const a = az * D2R;
  return [1.14 * Math.sin(a), 0, 1.14 * Math.cos(a)];
}
