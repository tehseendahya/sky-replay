/**
 * The simulated dish. Given a scenario (ground-truth events) it answers the
 * same questions a real dish answers over gRPC: current status, the 1 Hz
 * history ring buffer, and the obstruction map.
 *
 * Per-second values are deterministic functions of (seed, second) so any
 * moment can be computed directly, with no state to replay.
 */
import { OutageCause, type DishHistoryMsg, type DishOutageMsg, type DishStatusMsg, type ObstructionMapMsg } from '../protocol/schema';
import { DISH_MIN_ELEVATION, type SkyModel } from '../geometry/sky';
import { hash01 } from './rng';
import { SLOT_PHASE_S, SLOT_S, inPatch, type Scenario, type TrueCause, type TruthEvent } from './scenario';

/** Real dishes keep 12 hours of 1 Hz history. */
export const REAL_DISH_BUFFER_S = 43200;
export const OBSTRUCTION_GRID = 123;
export const OBSTRUCTION_MAX_THETA = 80;

export interface Sample {
  drop: number;
  latency: number;
  down: number;
  up: number;
  power: number;
}

export class DishSim {
  readonly events: TruthEvent[];
  private mapCache: { untilSlot: number; snr: Float32Array } | null = null;
  /** Override for tests and backfill; defaults to wall clock. */
  clock: () => number = () => Date.now();
  onEvent?: (e: TruthEvent) => void;

  constructor(
    readonly scenario: Scenario,
    readonly sky: SkyModel | null,
    readonly opts: { bufferS?: number; deviceId?: string; uptimeBeforeStartS?: number } = {},
  ) {
    this.events = [...scenario.events];
  }

  get bufferS() {
    return this.opts.bufferS ?? REAL_DISH_BUFFER_S;
  }

  now() {
    return this.clock();
  }

  // ---------- ground truth ----------

  eventAt(ms: number): TruthEvent | undefined {
    // Events are sorted and non-overlapping: binary search for the last start <= ms.
    let lo = 0;
    let hi = this.events.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.events[mid].startMs <= ms) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (found < 0) return undefined;
    const e = this.events[found];
    return ms < e.startMs + e.durS * 1000 ? e : undefined;
  }

  truthBetween(fromMs: number, toMs: number) {
    return this.events.filter((e) => e.startMs >= fromMs && e.startMs < toMs);
  }

  /** Start of the current boot: the end of the most recent restart before `at`. */
  bootStart(at: number) {
    let start = this.scenario.config.startMs - (this.opts.uptimeBeforeStartS ?? 3 * 86400) * 1000;
    for (const e of this.events) {
      if (e.truth !== 'restart') continue;
      const end = e.startMs + e.durS * 1000;
      if (end <= at) start = end;
      else break;
    }
    return Math.floor(start / 1000) * 1000;
  }

  // ---------- live fault injection ----------

  /** Seconds (epoch s) known to have a satellite behind blocked sky, scanned ahead of time. */
  private passScan = { until: 0, hits: new Map<number, number>() };

  /** Is this direction a blocked cell (or next to one) on the dish's own obstruction map? */
  private blockedOnMap(az: number, el: number) {
    const map = this.obstructionMap();
    const n = map.num_rows ?? 0;
    const c = skyToCell(az, el, n, OBSTRUCTION_MAX_THETA);
    if (c < 0) return false;
    const r = Math.floor(c / n);
    const k = c % n;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (r + dr < 0 || k + dc < 0 || r + dr >= n || k + dc >= n) continue;
        const v = map.snr![(r + dr) * n + k + dc];
        if (v >= 0 && v < 0.5) return true;
      }
    }
    return false;
  }

  /**
   * The next moment (to the second, within a few minutes) when a real satellite
   * is behind the obstruction, both in the scenario's patch and on the map the
   * app will read. A live sky fault starts then and hands the dish that
   * satellite, so the dropout lines up with real orbital geometry.
   */
  nextBlockedPass(from = this.now() + 800, withinS = 6 * 60): { startMs: number; satId: number; forS: number } | null {
    const sc = this.scenario;
    if (!this.sky) return null;
    const first = Math.ceil(from / 1000);
    const last = first + withinS;
    const scan = this.passScan;
    if (scan.until < first) scan.until = first;
    for (const sec of scan.hits.keys()) if (sec < first) scan.hits.delete(sec);
    for (; scan.until <= last; scan.until++) {
      const hit = this.sky
        .visible(new Date(scan.until * 1000), DISH_MIN_ELEVATION)
        .filter((p) => inPatch(p, sc.config.patches) && this.blockedOnMap(p.az, p.el))
        .sort((a, b) => b.el - a.el)[0];
      if (hit) scan.hits.set(scan.until, hit.id);
    }
    for (let sec = first; sec <= last; sec++) {
      const id = scan.hits.get(sec);
      if (id === undefined) continue;
      // How long the obstruction stays occupied from here (scanning ahead as needed).
      let end = sec;
      for (;;) {
        if (end + 1 >= scan.until) {
          const t = scan.until;
          const hit = this.sky
            .visible(new Date(t * 1000), DISH_MIN_ELEVATION)
            .filter((p) => inPatch(p, sc.config.patches) && this.blockedOnMap(p.az, p.el))
            .sort((a, b) => b.el - a.el)[0];
          if (hit) scan.hits.set(t, hit.id);
          scan.until++;
        }
        if (!scan.hits.has(end + 1) || end - sec > 600) break;
        end++;
      }
      return { startMs: sec * 1000, satId: id, forS: end - sec + 1 };
    }
    return null;
  }

  inject(truth: TrueCause, durS?: number): TruthEvent {
    let startMs = this.now() + 300;
    let satId: number | undefined;
    if (truth === 'sky') {
      const pass = this.nextBlockedPass();
      if (pass) {
        startMs = pass.startMs;
        satId = pass.satId;
        const slot = Math.floor((pass.startMs - this.scenario.slot0Ms) / (SLOT_S * 1000));
        if (slot >= 0 && slot < this.scenario.serving.length) this.scenario.serving[slot] = pass.satId;
      }
    }
    const reported =
      truth === 'sky' ? OutageCause.OBSTRUCTED
      : truth === 'network' ? OutageCause.NO_SCHEDULE
      : truth === 'restart' ? OutageCause.BOOTING
      : null;
    const e: TruthEvent = {
      id: `live-${truth}-${startMs}`, startMs, truth, reported, live: true, satId,
      durS: durS ?? (truth === 'restart' ? 45 : truth === 'wifi' ? 10 : truth === 'network' ? 14 : 8),
    };
    // Clear any scheduled event this one would overlap.
    const end = startMs + e.durS * 1000;
    for (let i = this.events.length - 1; i >= 0; i--) {
      const o = this.events[i];
      if (o.startMs < end && o.startMs + o.durS * 1000 > startMs) this.events.splice(i, 1);
    }
    this.events.push(e);
    this.events.sort((a, b) => a.startMs - b.startMs);
    this.onEvent?.(e);
    return e;
  }

  wifiDown(at = this.now()) {
    return this.eventAt(at)?.truth === 'wifi';
  }

  // ---------- per-second model ----------

  sampleAt(ms: number): Sample {
    const sec = Math.floor(ms / 1000);
    const seed = this.scenario.config.seed;
    const e = this.eventAt(ms);
    const hour = new Date(ms).getHours() + new Date(ms).getMinutes() / 60;
    const evening = Math.max(0, Math.cos(((hour - 20) / 24) * 2 * Math.PI)); // busiest ~8 PM
    const usage = hash01(seed, Math.floor(sec / 90), 7) < 0.35 ? 1 : 0.15; // bursts of activity
    const power = 38 + 9 * hash01(seed, sec, 5) + (usage > 0.5 ? 6 : 0);

    if (e && e.truth !== 'wifi') {
      return { drop: 1, latency: 0, down: 0, up: 0, power: e.truth === 'restart' ? 0 : power };
    }
    const slotPos = (((sec - SLOT_PHASE_S) % SLOT_S) + SLOT_S) % SLOT_S;
    const boundary = slotPos === 0;
    let drop = 0;
    if (boundary && hash01(seed, sec, 1) < 0.06) drop = 0.05 + 0.25 * hash01(seed, sec, 2);
    else if (hash01(seed, sec, 3) < 0.01) drop = 0.02 + 0.05 * hash01(seed, sec, 4);
    const latency = 24 + 9 * evening + 4 * (hash01(seed, sec, 6) - 0.5) * 2 + (boundary ? 10 + 8 * hash01(seed, sec, 8) : 0);
    const down = usage * (40e6 + 160e6 * hash01(seed, sec, 9)) * (1 - 0.4 * evening);
    const up = usage * (4e6 + 14e6 * hash01(seed, sec, 10));
    return { drop, latency, down, up, power };
  }

  // ---------- gRPC responses ----------

  status(at = this.now()): DishStatusMsg {
    const s = this.sampleAt(at);
    const boot = this.bootStart(at);
    const e = this.eventAt(at);
    const outage: DishOutageMsg | undefined =
      e && e.truth !== 'wifi' && e.reported !== null
        ? { cause: e.reported, start_timestamp_ns: BigInt(Math.round(e.startMs)) * 1_000_000n, duration_ns: BigInt(Math.round((at - e.startMs) * 1e6)) }
        : undefined;
    const map = this.obstructionMap(at);
    let observed = 0;
    let blocked = 0;
    for (const v of map.snr!) {
      if (v < 0) continue;
      observed++;
      if (v < 0.5) blocked++;
    }
    return {
      device_info: { id: this.opts.deviceId ?? 'ut01000000-00000000-sim0cabin', hardware_version: 'rev4_prod1', software_version: '2026.48.0.mr51234' },
      device_state: { uptime_s: BigInt(Math.max(0, Math.floor((at - boot) / 1000))) },
      pop_ping_drop_rate: s.drop,
      pop_ping_latency_ms: s.latency,
      downlink_throughput_bps: s.down,
      uplink_throughput_bps: s.up,
      obstruction_stats: {
        fraction_obstructed: observed ? blocked / observed : 0,
        currently_obstructed: e?.truth === 'sky',
        valid_s: Math.floor((at - this.scenario.config.startMs) / 1000),
      },
      alerts: {},
      outage,
    };
  }

  history(at = this.now()): DishHistoryMsg {
    const L = this.bufferS;
    const boot = this.bootStart(at);
    const current = Math.max(0, Math.floor((at - boot) / 1000));
    const first = Math.max(0, current - L);
    const drop = new Float32Array(L);
    const lat = new Float32Array(L);
    const down = new Float32Array(L);
    const up = new Float32Array(L);
    const power = new Float32Array(L);
    for (let s = first; s < current; s++) {
      const v = this.sampleAt(boot + s * 1000);
      const i = s % L;
      drop[i] = v.drop;
      lat[i] = v.latency;
      down[i] = v.down;
      up[i] = v.up;
      power[i] = v.power;
    }
    const windowStart = boot + first * 1000;
    const outages: DishOutageMsg[] = [];
    for (const e of this.events) {
      if (e.reported === null) continue;
      const end = e.startMs + e.durS * 1000;
      // The boot outage that started this boot is reported in the new history.
      const visible = e.truth === 'restart' ? Math.floor(end / 1000) * 1000 === boot || (end > windowStart && end <= at) : e.startMs >= windowStart && end <= at;
      if (!visible) continue;
      outages.push({
        cause: e.reported,
        start_timestamp_ns: BigInt(Math.round(e.startMs)) * 1_000_000n,
        duration_ns: BigInt(Math.round(e.durS * 1e9)),
        did_switch: e.truth === 'sky',
      });
    }
    return { current: BigInt(current), pop_ping_drop_rate: drop, pop_ping_latency_ms: lat, downlink_throughput_bps: down, uplink_throughput_bps: up, power_in: power, outages };
  }

  /**
   * The dish's obstruction map: a 123x123 grid over the sky (north up, zenith in
   * the centre). Only cells a serving satellite has passed through have data;
   * blocked cells read 0, clear cells 1, unknown -1.
   */
  obstructionMap(at = this.now()): ObstructionMapMsg {
    const sc = this.scenario;
    const N = OBSTRUCTION_GRID;
    const untilSlot = Math.min(sc.serving.length, Math.floor((at - sc.slot0Ms) / (SLOT_S * 1000)));
    if (!this.mapCache || untilSlot < this.mapCache.untilSlot) this.mapCache = { untilSlot: 0, snr: new Float32Array(N * N).fill(-1) };
    const snr = this.mapCache.snr;
    if (this.sky) {
      for (let i = this.mapCache.untilSlot; i < untilSlot; i++) {
        const id = sc.serving[i];
        if (id < 0) continue;
        for (let k = 0; k < 3; k++) {
          const p = this.sky.position(id, new Date(sc.slot0Ms + i * SLOT_S * 1000 + k * 5000));
          if (!p) continue;
          const cell = skyToCell(p.az, p.el, N, OBSTRUCTION_MAX_THETA);
          if (cell < 0) continue;
          const v = inPatch(p, sc.config.patches) ? 0 : 1;
          snr[cell] = snr[cell] < 0 ? v : Math.min(snr[cell], v);
        }
      }
    }
    this.mapCache.untilSlot = untilSlot;
    return { num_rows: N, num_cols: N, snr: snr.slice(), max_theta_deg: OBSTRUCTION_MAX_THETA, map_reference_frame: 1 };
  }
}

/** Map a sky direction to an obstruction-map cell index (row-major, north up). */
export function skyToCell(azDeg: number, elDeg: number, n: number, maxThetaDeg: number) {
  const theta = 90 - elDeg;
  if (theta > maxThetaDeg || theta < 0) return -1;
  const r = theta / maxThetaDeg;
  const a = (azDeg * Math.PI) / 180;
  const x = r * Math.sin(a);
  const y = -r * Math.cos(a);
  const col = Math.min(n - 1, Math.floor(((x + 1) / 2) * n));
  const row = Math.min(n - 1, Math.floor(((y + 1) / 2) * n));
  return row * n + col;
}
