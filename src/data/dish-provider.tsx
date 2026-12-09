/**
 * The app's connection to the dish, and everything derived from it.
 *
 * - Polls get_status every second. Those polls double as the Wi-Fi probe: if
 *   the phone can't reach the dish, that's recorded, and a dropout the dish's
 *   own history doesn't show is blamed on the home network.
 * - Syncs the dish's ring buffer (the same syncOnce the tests and accuracy
 *   eval use) when a dropout ends and once a minute otherwise, saves new hours
 *   to SQLite, and re-labels dropouts.
 * - First launch against the simulator: replays a week of twice-daily syncs
 *   through the same code path (x-sim-time), so the demo has real history.
 */
import { fetch as expoFetch } from 'expo/fetch';
import * as Haptics from 'expo-haptics';
import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { classify, detectDropouts, type Classified } from '~engine/analysis/classify';
import { DishClient, HttpTransport, type TrafficEvent } from '~engine/protocol/client';
import type { HistoryStore } from '~engine/store/history-store';
import { syncOnce } from '~engine/store/sync';
import { clearAll, getMeta, loadStore, saveStore, setMeta } from './persist';
import { visibleAt } from './sky';

const DAY = 86400e3;
const PROBE_MS = 1000;
/** With nothing happening, refresh the history this often. */
const IDLE_SYNC_MS = 60_000;
/** After a dropout ends, sync at these delays (the dish's outage record lands a moment later). */
const AFTER_DROP_MS = [1600, 6000];
const MAP_MS = 60_000;

export type Phase = 'starting' | 'needs-host' | 'backfilling' | 'live' | 'unreachable';

export interface DishState {
  host: string | null;
  phase: Phase;
  backfill: number; // 0..1
  isSimulator: boolean;
  deviceId?: string;
  bootStartMs?: number;
  live?: {
    latencyMs: number;
    dropRate: number;
    reachable: boolean;
    /** When this reading was taken. */
    atMs?: number;
    /** An outage the dish is reporting right now, before it's in the history. */
    outage?: { cause: number; startMs: number };
  };
  drops: Classified[]; // last 7 days, newest first
  store: HistoryStore | null;
  version: number;
  justLabelled: Classified | null;
  traffic: TrafficEvent[];
  lastSyncMs?: number;
  samples: number;
}

interface DishApi extends DishState {
  setHost(host: string): Promise<void>;
  reset(): Promise<void>;
  dismissJustLabelled(): void;
  dropById(id: string): Classified | undefined;
}

const Ctx = createContext<DishApi | null>(null);

export function useDish() {
  const v = use(Ctx);
  if (!v) throw new Error('useDish outside DishProvider');
  return v;
}

const DEFAULT_HOST = process.env.EXPO_PUBLIC_DISH_HOST ?? null;

export function DishProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DishState>({
    host: null, phase: 'starting', backfill: 0, isSimulator: false, drops: [], store: null,
    version: 0, justLabelled: null, traffic: [], samples: 0,
  });
  const run = useRef(0);

  async function start(host: string | null, fresh = false) {
    const myRun = ++run.current;
    const alive = () => run.current === myRun;
    if (!host) {
      setState((s) => ({ ...s, host: null, phase: 'needs-host' }));
      return;
    }
    if (fresh) await clearAll();
    await setMeta('host', host);
    const store = await loadStore();
    // The obstruction map decides whether a satellite was behind something, so
    // keep the last one: labelling saved history without it reads blocked sky
    // as a network problem.
    const savedMap = await getMeta<{ snr: number[]; n: number; maxTheta: number }>('obstructionMap');
    if (savedMap) {
      store.obstructionSnr = Float32Array.from(savedMap.snr);
      store.obstructionN = savedMap.n;
      store.obstructionMaxTheta = savedMap.maxTheta;
    }
    const traffic: TrafficEvent[] = [];
    const client = new DishClient(new HttpTransport(`http://${host}`, expoFetch as unknown as typeof fetch, 6000));
    client.onTraffic = (e) => {
      traffic.unshift(e);
      if (traffic.length > 40) traffic.pop();
    };
    const savedOutages = new Set(store.outages.keys());
    const labelCache = new Map<string, Classified>();
    // Dropouts already announced, by time span: a dropout's id can shift by a
    // second when the dish's own outage record arrives, and it must not buzz twice.
    const announced: { id: string; fromMs: number; toMs: number }[] = [];
    const wasAnnounced = (d: Classified) => announced.some((a) => a.id === d.id || (d.startMs < a.toMs + 2000 && d.endMs > a.fromMs - 2000));
    let isSimulator = false;
    let deviceId: string | undefined;

    const relabel = (announce: boolean) => {
      const now = Date.now();
      const found = detectDropouts(store, now - 7 * DAY, now);
      const drops = found
        .map((d) => {
          const key = `${d.id}:${d.endMs}:${d.outage?.cause ?? '-'}:${d.phoneLostDish}`;
          let c = labelCache.get(key);
          if (!c) {
            c = classify(d, { store, visibleAt });
            labelCache.set(key, c);
          }
          return c;
        })
        .reverse();
      let fresh: Classified | null = null;
      for (const d of drops) {
        if (wasAnnounced(d)) continue;
        const age = now - d.endMs;
        // Older than a couple of minutes: history, never announced.
        if (age >= 120_000) announced.push({ id: d.id, fromMs: d.startMs, toMs: d.endMs });
        // Ended a moment ago and settled: announce it once. Too fresh: wait for
        // the next sync, which may still extend it.
        else if (announce && age > 1500) {
          announced.push({ id: d.id, fromMs: d.startMs, toMs: d.endMs });
          fresh = d;
        }
      }
      if (fresh) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        if (isSimulator) {
          void expoFetch(`http://${host}/api/phone-log`, {
            method: 'POST',
            body: JSON.stringify({ msg: `labelled the ${new Date(fresh.startMs).toLocaleTimeString()} dropout as ${fresh.cause} (${Math.round(fresh.confidence * 100)}%), ${((now - fresh.endMs) / 1000).toFixed(1)} s after it ended` }),
          }).catch(() => {});
        }
      }
      let samples = 0;
      store.forEach(Math.floor((now - 7 * DAY) / 1000), Math.floor(now / 1000), () => samples++);
      setState((s) => ({
        ...s, drops, store, version: s.version + 1, samples,
        // Keep the banner pointing at the newest version of the same dropout.
        justLabelled: fresh ?? (s.justLabelled && drops.find((d) => d.startMs < s.justLabelled!.endMs + 2000 && d.endMs > s.justLabelled!.startMs - 2000)) ?? s.justLabelled,
        traffic: [...traffic], lastSyncMs: now,
        isSimulator, deviceId, bootStartMs: store.sync ? store.sync.bootStartSec * 1000 : undefined,
      }));
    };

    const refreshMap = async () => {
      const m = await client.obstructionMap();
      store.obstructionSnr = m.snr ?? null;
      store.obstructionN = m.num_rows ?? 0;
      store.obstructionMaxTheta = m.max_theta_deg ?? 80;
      // Labels depend on the map, so a new map means fresh labels.
      labelCache.clear();
      if (store.obstructionSnr) {
        void setMeta('obstructionMap', { snr: Array.from(store.obstructionSnr), n: store.obstructionN, maxTheta: store.obstructionMaxTheta });
      }
    };

    setState((s) => ({ ...s, host, phase: 'starting', store }));
    if (store.chunks.size) relabel(false);

    // First contact: who is this?
    try {
      const st = await client.status();
      deviceId = st.device_info?.id;
      isSimulator = !!deviceId?.includes('sim');
    } catch {
      if (!alive()) return;
      setState((s) => ({ ...s, phase: 'unreachable' }));
    }

    // Backfill a week of history from the simulator, via the normal sync path.
    if (isSimulator && !store.sync) {
      const now = Date.now();
      const from = now - 7 * DAY + 11 * 3600e3;
      const steps = Math.ceil((now - from) / (11 * 3600e3));
      for (let i = 0; i < steps && alive(); i++) {
        setState((s) => ({ ...s, phase: 'backfilling', backfill: i / (steps + 1) }));
        await syncOnce(client, store, { at: from + i * 11 * 3600e3 });
      }
      if (!alive()) return;
      await refreshMap();
      await syncOnce(client, store);
      setState((s) => ({ ...s, backfill: 1 }));
      await saveStore(store, savedOutages);
    }
    if (!alive()) return;

    try {
      await refreshMap();
      await syncOnce(client, store);
      await saveStore(store, savedOutages);
    } catch {}
    relabel(false);
    setState((s) => ({ ...s, phase: 'live' }));

    // Live loop.
    let lastSync = Date.now();
    let lastMap = Date.now();
    let wasReachable = true;
    let wasDown = false;
    let liveOutageStart = 0;
    let due: number[] = [];
    let busy = false;
    let lastInactiveAt = 0;
    const appSub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') lastInactiveAt = Date.now();
    });
    const tick = async () => {
      if (!alive() || busy || AppState.currentState !== 'active') return;
      busy = true;
      const at = Date.now();
      let st;
      try {
        st = await client.status();
      } catch {
        // Only count it as a failed Wi-Fi check if the app stayed in the
        // foreground the whole time; iOS cuts requests off when it suspends us.
        if (AppState.currentState === 'active' && lastInactiveAt < at) {
          store.recordProbe(false, at, PROBE_MS);
          wasReachable = false;
          setState((s) => ({ ...s, phase: 'unreachable', live: { latencyMs: 0, dropRate: 1, reachable: false } }));
        }
        busy = false;
        return;
      }
      store.recordProbe(true, at, PROBE_MS);
      // The dish names an outage the moment it starts; say so straight away and
      // explain it properly once it's over and in the history.
      const outage =
        st.outage?.cause !== undefined && st.outage.start_timestamp_ns !== undefined
          ? { cause: st.outage.cause, startMs: Number(st.outage.start_timestamp_ns / 1_000_000n) }
          : undefined;
      if (outage && outage.startMs !== liveOutageStart) {
        liveOutageStart = outage.startMs;
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      }
      setState((s) => ({
        ...s,
        phase: 'live',
        live: { latencyMs: st.pop_ping_latency_ms ?? 0, dropRate: st.pop_ping_drop_rate ?? 0, reachable: true, atMs: at, outage },
      }));
      // The status poll already carries the dish's packet loss, so the full
      // history (~840 KB) is only fetched when there's something new in it.
      const down = (st.pop_ping_drop_rate ?? 0) >= 0.5 || !!st.outage;
      if (wasDown && !down) due = AFTER_DROP_MS.map((ms) => at + ms);
      wasDown = down;
      const dueNow = due.length > 0 && due[0] <= at;
      try {
        // A slow or failed history download is not a Wi-Fi dropout: the probe
        // above already answered that. Just try again next time.
        if (!wasReachable || dueNow || at - lastSync >= IDLE_SYNC_MS) {
          due = due.filter((t) => t > at);
          await syncOnce(client, store);
          if (at - lastMap > MAP_MS) {
            await refreshMap();
            lastMap = at;
          }
          lastSync = at;
          relabel(true);
          void saveStore(store, savedOutages);
        }
        wasReachable = true;
      } catch {
        // retry on the next tick
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(tick, PROBE_MS);
    const stop = () => {
      clearInterval(timer);
      appSub.remove();
    };
    const check = setInterval(() => {
      if (!alive()) {
        stop();
        clearInterval(check);
      }
    }, 500);
  }

  useEffect(() => {
    const runs = run;
    void (async () => start((await getMeta<string>('host')) ?? DEFAULT_HOST))();
    return () => {
      runs.current++;
    };
  }, []);

  const api: DishApi = {
    ...state,
    setHost: async (host) => start(host.trim(), host.trim() !== state.host),
    reset: async () => start(state.host, true),
    dismissJustLabelled: () => setState((s) => ({ ...s, justLabelled: null })),
    dropById: (id) => state.drops.find((d) => d.id === id),
  };
  return <Ctx value={api}>{children}</Ctx>;
}
