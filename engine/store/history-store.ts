/**
 * Local history of everything the dish has told us, keyed by wall-clock second.
 *
 * Stored column-wise in one-hour chunks of Float32Array: a week is 168 chunks,
 * ~12.7 MB for five channels, and range scans for charts touch only the chunks
 * they need. Chunks serialize to a single blob each for SQLite.
 */

export const CHANNELS = ['drop', 'latency', 'down', 'up', 'power'] as const;
export type Channel = (typeof CHANNELS)[number];

export interface HourChunk {
  hour: number; // unix seconds / 3600
  filled: Uint8Array; // 1 if we have data for that second
  data: Record<Channel, Float32Array>;
}

export interface StoredOutage {
  key: string;
  cause: number;
  startMs: number;
  durS: number;
}

export interface SyncState {
  bootStartSec: number;
  lastSeq: number;
  lastSyncMs: number;
}

export interface Gap {
  fromSec: number;
  toSec: number;
}

function newChunk(hour: number): HourChunk {
  const data = {} as Record<Channel, Float32Array>;
  for (const c of CHANNELS) data[c] = new Float32Array(3600);
  return { hour, filled: new Uint8Array(3600), data };
}

export class HistoryStore {
  readonly chunks = new Map<number, HourChunk>();
  readonly outages = new Map<string, StoredOutage>();
  /** Intervals when the phone could not reach the dish at all (ms). */
  probeFailures: { fromMs: number; toMs: number }[] = [];
  gaps: Gap[] = [];
  sync: SyncState | null = null;
  readonly dirtyHours = new Set<number>();
  obstructionSnr: Float32Array | null = null;
  obstructionN = 0;
  obstructionMaxTheta = 80;

  write(sec: number, values: Record<Channel, number>) {
    const hour = Math.floor(sec / 3600);
    let ch = this.chunks.get(hour);
    if (!ch) {
      ch = newChunk(hour);
      this.chunks.set(hour, ch);
    }
    const i = sec - hour * 3600;
    ch.filled[i] = 1;
    for (const c of CHANNELS) ch.data[c][i] = values[c];
    this.dirtyHours.add(hour);
  }

  has(sec: number) {
    const hour = Math.floor(sec / 3600);
    return this.chunks.get(hour)?.filled[sec - hour * 3600] === 1;
  }

  get(sec: number, c: Channel): number | undefined {
    const hour = Math.floor(sec / 3600);
    const ch = this.chunks.get(hour);
    const i = sec - hour * 3600;
    return ch && ch.filled[i] ? ch.data[c][i] : undefined;
  }

  /** Calls fn for every stored second in [fromSec, toSec), in order. */
  forEach(fromSec: number, toSec: number, fn: (sec: number, ch: HourChunk, i: number) => void) {
    for (let h = Math.floor(fromSec / 3600); h * 3600 < toSec; h++) {
      const ch = this.chunks.get(h);
      if (!ch) continue;
      const a = Math.max(fromSec, h * 3600) - h * 3600;
      const b = Math.min(toSec, (h + 1) * 3600) - h * 3600;
      for (let i = a; i < b; i++) if (ch.filled[i]) fn(h * 3600 + i, ch, i);
    }
  }

  addOutage(o: Omit<StoredOutage, 'key'>) {
    const key = `${Math.round(o.startMs)}`;
    if (!this.outages.has(key)) this.outages.set(key, { key, ...o });
  }

  outagesBetween(fromMs: number, toMs: number) {
    return [...this.outages.values()].filter((o) => o.startMs + o.durS * 1000 > fromMs && o.startMs < toMs).sort((a, b) => a.startMs - b.startMs);
  }

  recordProbe(ok: boolean, atMs: number, intervalMs: number) {
    if (ok) return;
    const last = this.probeFailures[this.probeFailures.length - 1];
    if (last && atMs - last.toMs <= intervalMs * 1.5) last.toMs = atMs;
    else this.probeFailures.push({ fromMs: atMs - intervalMs / 2, toMs: atMs });
  }

  get spanSec(): [number, number] | null {
    if (this.chunks.size === 0) return null;
    const hours = [...this.chunks.keys()].sort((a, b) => a - b);
    return [hours[0] * 3600, (hours[hours.length - 1] + 1) * 3600];
  }

  // ---------- serialization (one blob per hour) ----------

  static encodeChunk(ch: HourChunk): Uint8Array {
    const out = new Uint8Array(3600 + CHANNELS.length * 3600 * 4);
    out.set(ch.filled, 0);
    CHANNELS.forEach((c, k) => out.set(new Uint8Array(ch.data[c].buffer, ch.data[c].byteOffset, 3600 * 4), 3600 + k * 3600 * 4));
    return out;
  }

  static decodeChunk(hour: number, blob: Uint8Array): HourChunk {
    const ch = newChunk(hour);
    const copy = new Uint8Array(blob); // aligned copy
    ch.filled.set(copy.subarray(0, 3600));
    CHANNELS.forEach((c, k) => {
      ch.data[c].set(new Float32Array(copy.buffer, 3600 + k * 3600 * 4, 3600));
    });
    return ch;
  }
}
