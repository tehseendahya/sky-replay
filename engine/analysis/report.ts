/**
 * Aggregates for the Today, Patterns and Report screens, and the message a
 * customer would send to support. Pure functions over classified dropouts.
 */
import type { Cause, Classified } from './classify';
import type { HistoryStore } from '../store/history-store';
import { OutageCause } from '../protocol/schema';

export const CAUSE_LABEL: Record<Cause, string> = {
  sky: 'Blocked sky',
  network: 'Starlink network',
  wifi: 'Your Wi-Fi',
  restart: 'Dish restart',
  unknown: 'Unclear',
};

const COMPASS = ['north', 'north-northeast', 'northeast', 'east-northeast', 'east', 'east-southeast', 'southeast', 'south-southeast', 'south', 'south-southwest', 'southwest', 'west-southwest', 'west', 'west-northwest', 'northwest', 'north-northwest'];
export function compass(az: number) {
  return COMPASS[Math.round((((az % 360) + 360) % 360) / 22.5) % 16];
}

export interface CauseTotals {
  count: number;
  seconds: number;
}

export function totalsByCause(drops: Classified[]) {
  const out = {} as Record<Cause, CauseTotals>;
  for (const c of Object.keys(CAUSE_LABEL) as Cause[]) out[c] = { count: 0, seconds: 0 };
  for (const d of drops) {
    out[d.cause].count++;
    out[d.cause].seconds += d.durS;
  }
  return out;
}

/** Dropouts per hour of the day (local time), split by cause. */
export function byHourOfDay(drops: Classified[]) {
  const hours = Array.from({ length: 24 }, () => ({ sky: 0, network: 0, wifi: 0, restart: 0, unknown: 0 }) as Record<Cause, number>);
  for (const d of drops) hours[new Date(d.startMs).getHours()][d.cause]++;
  return hours;
}

/**
 * The two-hour window holding the most dropouts of one cause: the busiest
 * hour plus whichever neighbour has more. Null if fewer than two dropouts.
 */
export function busiestWindow(drops: Classified[], cause: Cause) {
  const per = byHourOfDay(drops).map((h) => h[cause]);
  const total = per.reduce((a, b) => a + b, 0);
  if (total < 2) return null;
  const peak = per.indexOf(Math.max(...per));
  const before = (peak + 23) % 24;
  const start = per[before] > per[(peak + 1) % 24] ? before : peak;
  const share = (per[start] + per[(start + 1) % 24]) / total;
  return { startHour: start, endHour: (start + 2) % 24, share, label: `between ${hour12(start)} and ${hour12((start + 2) % 24)}` };
}

/** Dropouts per calendar day (local), newest last. */
export function byDay(drops: Classified[], days: number, now: number) {
  const out: { dayStart: number; counts: Record<Cause, number>; seconds: number }[] = [];
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    out.push({ dayStart: d.getTime(), counts: { sky: 0, network: 0, wifi: 0, restart: 0, unknown: 0 }, seconds: 0 });
  }
  for (const d of drops) {
    const slot = out.findLast((x) => x.dayStart <= d.startMs);
    if (!slot) continue;
    slot.counts[d.cause]++;
    slot.seconds += d.durS;
  }
  return out;
}

export interface BlockedPatch {
  azFrom: number;
  azTo: number;
  elMax: number;
  direction: string;
  fractionOfSky: number;
}

/** Group blocked cells of the obstruction map into compass sectors. */
export function blockedPatches(store: HistoryStore): BlockedPatch[] {
  const snr = store.obstructionSnr;
  const n = store.obstructionN;
  if (!snr || !n) return [];
  const sectors = new Array(72).fill(0);
  const elMax = new Array(72).fill(0);
  let known = 0;
  const c = (n - 1) / 2;
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < n; k++) {
      const v = snr[r * n + k];
      if (v < 0) continue;
      known++;
      if (v >= 0.5) continue;
      const x = (k - c) / c;
      const y = (r - c) / c;
      const az = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
      const el = 90 - Math.hypot(x, y) * store.obstructionMaxTheta;
      const s = Math.floor(az / 5);
      sectors[s]++;
      elMax[s] = Math.max(elMax[s], el);
    }
  }
  const patches: BlockedPatch[] = [];
  let i = 0;
  while (i < 72) {
    if (!sectors[i]) {
      i++;
      continue;
    }
    let j = i;
    let cells = 0;
    let top = 0;
    while (j < 72 && sectors[j]) {
      cells += sectors[j];
      top = Math.max(top, elMax[j]);
      j++;
    }
    if (cells >= 3) {
      const azFrom = i * 5;
      const azTo = j * 5;
      patches.push({ azFrom, azTo, elMax: Math.round(top), direction: compass((azFrom + azTo) / 2), fractionOfSky: known ? cells / known : 0 });
    }
    i = j;
  }
  return patches.sort((a, b) => b.fractionOfSky - a.fractionOfSky);
}

const hour12 = (h: number) => `${((h + 11) % 12) + 1} ${h % 24 < 12 ? 'AM' : 'PM'}`;

function fmtDuration(s: number) {
  if (s < 90) return `${Math.round(s)} seconds`;
  const m = Math.round(s / 60);
  return `${m} minute${m === 1 ? '' : 's'}`;
}

export function supportMessage(drops: Classified[], store: HistoryStore, opts: { days: number; deviceId?: string; now: number }) {
  const t = totalsByCause(drops);
  const total = drops.length;
  const patches = blockedPatches(store);
  const lines: string[] = [];
  lines.push(`Hi, my connection dropped ${total} times in the last ${opts.days} days (${fmtDuration(drops.reduce((a, d) => a + d.durS, 0))} offline in total).`);
  lines.push('');
  if (t.network.count) {
    const net = drops.filter((d) => d.cause === 'network');
    const busy = busiestWindow(net, 'network');
    const when = busy && busy.share >= 0.5 ? ` Most happened ${busy.label}.` : '';
    const scheduled = net.filter((d) => d.outage?.cause === OutageCause.NO_SCHEDULE || d.outage?.cause === OutageCause.NO_SATS).length;
    const why =
      scheduled === net.length ? 'my dish reported no satellite was scheduled, with a clear view of the sky'
      : scheduled > 0 ? `my dish reported no satellite was scheduled for ${scheduled} of them, and nothing was in the way of the others`
      : 'nothing was in the way and my Wi-Fi was fine';
    lines.push(`${t.network.count} of them (${fmtDuration(t.network.seconds)}) look like the network: ${why}.${when}`);
  }
  const were = (n: number) => (n === 1 ? 'was' : 'were');
  if (t.sky.count && patches[0]) lines.push(`${t.sky.count} ${were(t.sky.count)} caused by an obstruction to the ${patches[0].direction} that I'm working on.`);
  if (t.restart.count) lines.push(`${t.restart.count} ${t.restart.count === 1 ? 'was a dish restart' : 'were dish restarts'}.`);
  if (t.wifi.count) lines.push(`${t.wifi.count} ${were(t.wifi.count)} my own Wi-Fi, not Starlink.`);
  lines.push('');
  lines.push(t.network.count ? 'Could you check whether my cell is congested at those times?' : 'No action needed on your side for now. Thanks!');
  if (opts.deviceId) lines.push(`\nDish: ${opts.deviceId}`);
  return lines.join('\n');
}
