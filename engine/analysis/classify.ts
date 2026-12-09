/**
 * Finding dropouts and working out whose fault each one was.
 *
 * Inputs are only things a real app can observe:
 *   - the dish's 1 Hz history (ping drop rate) and its outage list,
 *   - the dish's obstruction map,
 *   - whether the phone itself could reach the dish (its own poll failures),
 *   - public satellite orbits (which satellites were where, at that moment).
 * The dish's own cause label is used when it gives one, but it is often missing
 * or vague (NO_PINGS, UNKNOWN), so geometry and timing break the tie.
 */
import { OutageCause, outageCauseName } from '../protocol/schema';
import { DISH_MIN_ELEVATION, type SatPos } from '../geometry/sky';
import { skyToCell } from '../sim/dish-sim';
import { SLOT_PHASE_S, SLOT_S } from '../sim/scenario';
import type { HistoryStore, StoredOutage } from '../store/history-store';

export type Cause = 'sky' | 'network' | 'restart' | 'wifi' | 'unknown';

export interface Dropout {
  id: string;
  startMs: number;
  endMs: number;
  durS: number;
  outage?: StoredOutage;
  phoneLostDish: boolean;
}

export interface Classified extends Dropout {
  cause: Cause;
  confidence: number;
  /** Plain-language reasons, shown in the app as evidence rows. */
  evidence: { label: string; value: string }[];
  /** Satellites crossing blocked sky at the start of the dropout. */
  blockedSats: SatPos[];
}

const DROP_THRESHOLD = 0.5;
const MERGE_GAP_S = 2;
const MIN_DURATION_S = 2;

export function detectDropouts(store: HistoryStore, fromMs: number, toMs: number): Dropout[] {
  const fromSec = Math.floor(fromMs / 1000);
  const toSec = Math.ceil(toMs / 1000);
  const spans: { a: number; b: number }[] = [];
  let open: { a: number; b: number } | null = null;
  store.forEach(fromSec, toSec, (sec, ch, i) => {
    if (ch.data.drop[i] >= DROP_THRESHOLD) {
      if (open && sec - open.b <= MERGE_GAP_S) open.b = sec + 1;
      else {
        if (open) spans.push(open);
        open = { a: sec, b: sec + 1 };
      }
    }
  });
  if (open) spans.push(open);

  // Outages the dish reported also count, even if we have no samples for them
  // (a reboot wipes the buffer, so the restart itself has no history).
  const intervals = spans
    .filter((s) => s.b - s.a >= MIN_DURATION_S)
    .map((s) => ({ startMs: s.a * 1000, endMs: s.b * 1000 }));
  for (const o of store.outagesBetween(fromMs, toMs)) {
    if (o.durS < MIN_DURATION_S) continue;
    intervals.push({ startMs: o.startMs, endMs: o.startMs + o.durS * 1000 });
  }
  // Times the phone couldn't reach the dish while the dish's own history looks
  // fine point at the home network.
  for (const p of store.probeFailures) {
    if (p.toMs < fromMs || p.fromMs > toMs) continue;
    intervals.push({ startMs: p.fromMs, endMs: p.toMs });
  }

  intervals.sort((x, y) => x.startMs - y.startMs);
  const merged: { startMs: number; endMs: number }[] = [];
  for (const iv of intervals) {
    const last = merged[merged.length - 1];
    if (last && iv.startMs <= last.endMs + MERGE_GAP_S * 1000) last.endMs = Math.max(last.endMs, iv.endMs);
    else merged.push({ ...iv });
  }

  return merged.map((m) => {
    const outage = store.outagesBetween(m.startMs - 3000, m.endMs + 3000)[0];
    const phoneLostDish = store.probeFailures.some((p) => p.fromMs < m.endMs && p.toMs > m.startMs);
    return { id: `d${Math.round(m.startMs)}`, startMs: m.startMs, endMs: m.endMs, durS: (m.endMs - m.startMs) / 1000, outage, phoneLostDish };
  });
}

export interface ClassifyContext {
  store: HistoryStore;
  /** Satellites in view at a moment. In the app this is SGP4 over the TLE catalog. */
  visibleAt?: (ms: number) => SatPos[];
}

/** Is this direction blocked according to the dish's obstruction map (with a 1-cell margin)? */
export function isBlocked(store: HistoryStore, az: number, el: number) {
  const snr = store.obstructionSnr;
  if (!snr) return false;
  const n = store.obstructionN;
  const c = skyToCell(az, el, n, store.obstructionMaxTheta);
  if (c < 0) return false;
  const row = Math.floor(c / n);
  const col = c % n;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const r = row + dr;
      const k = col + dc;
      if (r < 0 || k < 0 || r >= n || k >= n) continue;
      const v = snr[r * n + k];
      if (v >= 0 && v < 0.5) return true;
    }
  }
  return false;
}

function dishWasFine(store: HistoryStore, d: Dropout) {
  let seen = 0;
  let bad = 0;
  store.forEach(Math.floor(d.startMs / 1000), Math.ceil(d.endMs / 1000), (_s, ch, i) => {
    seen++;
    if (ch.data.drop[i] >= DROP_THRESHOLD) bad++;
  });
  return seen >= Math.max(1, d.durS * 0.5) && bad / seen < 0.2;
}

const NETWORK_CAUSES: number[] = [OutageCause.NO_SCHEDULE, OutageCause.NO_SATS];
const RESTART_CAUSES: number[] = [OutageCause.BOOTING, OutageCause.SLEEPING, OutageCause.THERMAL_SHUTDOWN, OutageCause.STOWED];
const VAGUE_CAUSES: number[] = [OutageCause.NO_PINGS, OutageCause.NO_DOWNLINK, OutageCause.UNKNOWN];

export function classify(d: Dropout, ctx: ClassifyContext): Classified {
  const { store } = ctx;
  const evidence: { label: string; value: string }[] = [];
  const reported = d.outage?.cause;
  if (reported !== undefined) evidence.push({ label: 'Dish reported', value: humanCause(reported) });

  const sats = ctx.visibleAt ? ctx.visibleAt(d.startMs).filter((s) => s.el >= DISH_MIN_ELEVATION) : [];
  const blockedSats = sats.filter((s) => isBlocked(store, s.az, s.el));
  const startSec = Math.floor(d.startMs / 1000);
  const slotOffset = (((startSec - SLOT_PHASE_S) % SLOT_S) + SLOT_S) % SLOT_S;
  const atHandover = slotOffset <= 4;
  const out = (cause: Cause, confidence: number): Classified => ({ ...d, cause, confidence, evidence, blockedSats });

  if (d.phoneLostDish && dishWasFine(store, d)) {
    evidence.push({ label: 'Phone to dish', value: 'Unreachable' });
    evidence.push({ label: 'Dish connection', value: 'Fine the whole time' });
    return out('wifi', 0.9);
  }
  evidence.push({ label: 'Your Wi-Fi', value: d.phoneLostDish ? 'Also down' : 'Fine during the dropout' });

  if (reported !== undefined && RESTART_CAUSES.includes(reported)) return out('restart', 0.97);
  if (reported === OutageCause.OBSTRUCTED) {
    if (blockedSats.length) evidence.push({ label: 'Crossing blocked sky', value: `${blockedSats.length} satellite${blockedSats.length > 1 ? 's' : ''}` });
    return out('sky', 0.95);
  }

  if (blockedSats.length) evidence.push({ label: 'Crossing blocked sky', value: `${blockedSats.length} satellite${blockedSats.length > 1 ? 's' : ''}` });
  if (atHandover) evidence.push({ label: 'Started at a satellite handover', value: `+${slotOffset} s` });

  if (reported !== undefined && NETWORK_CAUSES.includes(reported)) {
    // The dish says the network didn't give it a satellite. Trust it unless the
    // geometry strongly says otherwise.
    return blockedSats.length >= 2 && atHandover ? out('sky', 0.55) : out('network', 0.85);
  }
  if (reported === undefined || VAGUE_CAUSES.includes(reported)) {
    if (blockedSats.length && atHandover) return out('sky', 0.75);
    if (blockedSats.length) return out('sky', 0.6);
    if (d.durS < 2.5) return out('unknown', 0.3);
    return out('network', 0.6);
  }
  return out('unknown', 0.3);
}

export function humanCause(n: number) {
  const map: Partial<Record<string, string>> = {
    OBSTRUCTED: 'Obstructed', NO_SCHEDULE: 'No satellite assigned', NO_SATS: 'No satellites',
    NO_PINGS: 'No pings', NO_DOWNLINK: 'No downlink', BOOTING: 'Restarting', UNKNOWN: 'Unknown',
    SLEEPING: 'Sleeping', STOWED: 'Stowed', THERMAL_SHUTDOWN: 'Too hot',
  };
  const name = outageCauseName(n);
  return map[name] ?? name;
}
