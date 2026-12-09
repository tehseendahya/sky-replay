/**
 * The demo dish: a cabin in Ontario with a tall pine to the north-northwest.
 * History covers the last 7 days and runs 6 h into the future, so it keeps
 * living while the demo is recorded.
 */
import type { ScenarioConfig } from '../engine/sim/scenario';
import type { Observer } from '../engine/geometry/sky';

export const DEMO_OBSERVER: Observer & { name: string } = { name: 'Cabin', latDeg: 45.6, lonDeg: -78.4, altKm: 0.4 };

export function demoConfig(now = Date.now()): ScenarioConfig {
  const day = 86400e3;
  const at = (daysAgo: number, h: number, m: number) => {
    const d = new Date(now - daysAgo * day);
    d.setHours(h, m, 0, 0);
    return d.getTime();
  };
  return {
    seed: 20261207,
    startMs: now - 7 * day,
    endMs: now + 6 * 3600e3,
    patches: [{ az0: 322, az1: 352, el0: 25, el1: 40 }],
    schedulerNoiseDeg: 30,
    avoidBlockedProb: 0.5,
    networkGapsPerDay: 0.8,
    networkBusyHours: [14, 15],
    restartsAt: [at(2, 19, 12), at(2, 20, 40), at(0, 1, 56)].filter((t) => t < now - 60e3),
  };
}
