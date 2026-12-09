/**
 * Turning the dish's ring buffer into continuous local history.
 *
 * The dish keeps only the last 12 h of 1 Hz samples, indexed by a counter
 * (`current`) of samples since boot. iOS won't let an app poll in the
 * background, so instead each time the app opens it:
 *   1. reads uptime from get_status, which pins the counter to wall-clock time
 *      (sample s was taken at bootStart + s),
 *   2. reads get_history and keeps only the sequence numbers it hasn't stored,
 *   3. detects reboots (boot start moved), and records any span it missed
 *      because the buffer wrapped before the app came back, as an explicit gap,
 *      never as invented data.
 */
import type { DishClient } from '../protocol/client';
import type { HistoryStore } from './history-store';

export interface SyncResult {
  newSamples: number;
  rebootDetected: boolean;
  gapS: number;
  outagesAdded: number;
  bootStartSec: number;
  current: number;
}

const BOOT_TOLERANCE_S = 3;

export async function syncOnce(client: DishClient, store: HistoryStore, opts: { at?: number } = {}): Promise<SyncResult> {
  const headers = opts.at !== undefined ? { 'x-sim-time': String(opts.at) } : undefined;
  const status = await client.status(headers);
  const history = await client.history(headers);
  const nowMs = opts.at ?? Date.now();

  const uptime = Number(status.device_state?.uptime_s ?? 0n);
  const current = Number(history.current ?? 0n);
  const drop = history.pop_ping_drop_rate ?? new Float32Array();
  const L = drop.length;
  // Uptime and `current` both count seconds since boot; use the newer of the two
  // readings to anchor the counter to wall-clock time.
  const bootStartSec = Math.round(nowMs / 1000) - Math.max(uptime, current);

  const prev = store.sync;
  const sameBoot = prev !== null && Math.abs(prev.bootStartSec - bootStartSec) <= BOOT_TOLERANCE_S;
  const anchor = sameBoot ? prev!.bootStartSec : bootStartSec;
  const oldest = Math.max(0, current - L);
  let from = oldest;
  let gapS = 0;

  if (sameBoot) {
    if (prev!.lastSeq < oldest) {
      gapS = oldest - prev!.lastSeq;
      store.gaps.push({ fromSec: anchor + prev!.lastSeq, toSec: anchor + oldest });
    }
    from = Math.max(oldest, prev!.lastSeq);
  } else if (prev) {
    // The dish rebooted since we last looked. Anything between our last sample
    // and the oldest sample of the new boot is unknown.
    const lastKnown = prev.bootStartSec + prev.lastSeq;
    const firstNew = bootStartSec + oldest;
    if (firstNew > lastKnown) store.gaps.push({ fromSec: lastKnown, toSec: firstNew });
  }

  const lat = history.pop_ping_latency_ms ?? new Float32Array(L);
  const down = history.downlink_throughput_bps ?? new Float32Array(L);
  const up = history.uplink_throughput_bps ?? new Float32Array(L);
  const power = history.power_in ?? new Float32Array(L);
  let newSamples = 0;
  for (let s = from; s < current; s++) {
    const i = s % L;
    store.write(anchor + s, { drop: drop[i], latency: lat[i], down: down[i], up: up[i], power: power[i] });
    newSamples++;
  }

  let outagesAdded = 0;
  for (const o of history.outages ?? []) {
    const before = store.outages.size;
    store.addOutage({
      cause: o.cause ?? 0,
      startMs: Number((o.start_timestamp_ns ?? 0n) / 1_000_000n),
      durS: Number(o.duration_ns ?? 0n) / 1e9,
    });
    outagesAdded += store.outages.size - before;
  }

  store.sync = { bootStartSec: anchor, lastSeq: current, lastSyncMs: nowMs };
  return { newSamples, rebootDetected: prev !== null && !sameBoot, gapS, outagesAdded, bootStartSec: anchor, current };
}
