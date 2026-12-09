/**
 * Scenario generation: decides, with known ground truth, every dropout a
 * simulated dish will have over a window of time.
 *
 * Sky dropouts are not random. Every 15 s (on the :12/:27/:42/:57 boundaries
 * measured by Starlink researchers) the simulated scheduler assigns the dish
 * one of the real satellites currently in view. If that satellite is inside a
 * blocked patch of sky, the dish loses signal until the next assignment. So a
 * "blocked sky" dropout in the app corresponds to an actual satellite pass
 * through the obstruction, which is what the replay later draws.
 */
import { OutageCause } from '../protocol/schema';
import { DISH_MIN_ELEVATION, type SatPos, type SkyModel } from '../geometry/sky';
import { mulberry32, pick } from './rng';

export type TrueCause = 'sky' | 'network' | 'restart' | 'wifi';

export interface Patch {
  az0: number;
  az1: number;
  el0: number;
  el1: number;
}

export interface TruthEvent {
  id: string;
  startMs: number;
  durS: number;
  truth: TrueCause;
  /** Cause the dish will report in its outage list, or null if it reports none. */
  reported: number | null;
  /** For sky events: the catalog id of the satellite that went behind the obstruction. */
  satId?: number;
  live?: boolean;
}

export interface ScenarioConfig {
  seed: number;
  startMs: number;
  endMs: number;
  patches: Patch[];
  /** How strongly the scheduler prefers high satellites (0 = always highest). */
  schedulerNoiseDeg: number;
  /**
   * Chance the scheduler steers clear of a satellite in blocked sky. Real dishes
   * build their obstruction map so the network can avoid those satellites, but
   * not always (there may be no clear alternative, or the map is still learning).
   */
  avoidBlockedProb: number;
  networkGapsPerDay: number;
  /** Local hours when network gaps are more likely, e.g. [14, 15]. */
  networkBusyHours?: [number, number];
  /** Software update restarts at these times. */
  restartsAt: number[];
}

/** Slot boundaries fall at :12, :27, :42 and :57 seconds past each minute. */
export const SLOT_S = 15;
export const SLOT_PHASE_S = 12;
export function slotStart(ms: number) {
  const s = Math.floor(ms / 1000) - SLOT_PHASE_S;
  return (Math.floor(s / SLOT_S) * SLOT_S + SLOT_PHASE_S) * 1000;
}

export function inPatch(p: { az: number; el: number }, patches: Patch[]) {
  return patches.some((q) => p.az >= q.az0 && p.az <= q.az1 && p.el >= q.el0 && p.el <= q.el1);
}

/** The simulated scheduler: prefer high satellites, with some randomness. */
export function chooseServing(visible: SatPos[], rand: () => number, noiseDeg: number, patches: Patch[] = [], avoidProb = 0) {
  let best: SatPos | undefined;
  let bestScore = -Infinity;
  for (const s of visible) {
    if (avoidProb > 0 && inPatch(s, patches) && rand() < avoidProb) continue;
    const score = s.el + rand() * noiseDeg;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

export interface Scenario {
  config: ScenarioConfig;
  events: TruthEvent[];
  /** Serving satellite per slot (catalog id, or -1 if none in view). */
  serving: Int32Array;
  slot0Ms: number;
}

export function generateScenario(sky: SkyModel, config: ScenarioConfig, table?: SatPos[][]): Scenario {
  const rand = mulberry32(config.seed);
  const slot0Ms = slotStart(config.startMs);
  const vis = table ?? sky.visibilityTable(slot0Ms, config.endMs, SLOT_S, DISH_MIN_ELEVATION);
  const serving = new Int32Array(vis.length).fill(-1);
  const events: TruthEvent[] = [];

  // 1. Sky dropouts from real geometry.
  let open: TruthEvent | null = null;
  for (let i = 0; i < vis.length; i++) {
    const t = slot0Ms + i * SLOT_S * 1000;
    const sat = chooseServing(vis[i], rand, config.schedulerNoiseDeg, config.patches, config.avoidBlockedProb);
    serving[i] = sat ? sat.id : -1;
    const blocked = sat ? inPatch(sat, config.patches) : false;
    if (blocked && sat) {
      if (open) {
        open.durS += SLOT_S; // still behind the obstruction next slot
      } else {
        const lag = 0.5 + rand() * 2.5; // signal fades shortly after the handover
        open = {
          id: `sky-${t}`, startMs: t + lag * 1000, durS: SLOT_S - lag - rand() * 3,
          truth: 'sky', reported: null, satId: sat.id,
        };
      }
    } else if (open) {
      events.push(open);
      open = null;
    }
  }
  if (open) events.push(open);

  // 2. Network-side gaps: no satellite scheduled, or no pings back from the ground station.
  const days = (config.endMs - config.startMs) / 86400e3;
  const nGaps = Math.round(config.networkGapsPerDay * days);
  for (let k = 0; k < nGaps; k++) {
    let t = config.startMs + rand() * (config.endMs - config.startMs);
    if (config.networkBusyHours && rand() < 0.7) {
      const d = new Date(t);
      const [h0, h1] = config.networkBusyHours;
      d.setHours(h0, 0, 0, 0);
      t = d.getTime() + rand() * (h1 - h0) * 3600e3;
    }
    events.push({ id: `net-${Math.round(t)}`, startMs: t, durS: 4 + rand() * 26, truth: 'network', reported: null });
  }

  // 3. Software update restarts.
  for (const t of config.restartsAt) {
    events.push({ id: `rst-${t}`, startMs: t, durS: 70 + rand() * 60, truth: 'restart', reported: OutageCause.BOOTING });
  }

  // What the dish reports for each. Real dishes don't always name the cause:
  // short blips never make the outage list, and some are logged as NO_PINGS or
  // UNKNOWN. The classifier has to work around that (it's what the eval measures).
  for (const e of events) {
    if (e.truth === 'restart') continue;
    if (e.durS < 3) {
      e.reported = null;
      continue;
    }
    const r = rand();
    if (e.truth === 'sky') {
      e.reported = r < 0.7 ? OutageCause.OBSTRUCTED : r < 0.85 ? OutageCause.NO_PINGS : r < 0.93 ? OutageCause.UNKNOWN : null;
    } else {
      e.reported = r < 0.45 ? OutageCause.NO_SCHEDULE : r < 0.65 ? OutageCause.NO_SATS : r < 0.85 ? OutageCause.NO_PINGS : r < 0.93 ? OutageCause.UNKNOWN : null;
    }
  }

  // Keep events from overlapping (a later one inside an earlier one is dropped).
  events.sort((a, b) => a.startMs - b.startMs);
  const clean: TruthEvent[] = [];
  for (const e of events) {
    const prev = clean[clean.length - 1];
    if (prev && e.startMs < prev.startMs + prev.durS * 1000 + 2000) continue;
    clean.push(e);
  }
  return { config, events: clean, serving, slot0Ms };
}

export { pick };
