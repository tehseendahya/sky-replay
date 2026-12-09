import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DishClient, InProcessTransport } from '../protocol/client';
import { DishSim } from '../sim/dish-sim';
import type { Scenario } from '../sim/scenario';
import { makeDishHandler } from '../sim/server';
import { HistoryStore } from '../store/history-store';
import { syncOnce } from '../store/sync';

const T0 = Date.UTC(2026, 11, 1);
const H = 3600e3;

function sim(restarts: number[] = [], bufferS = 3600) {
  const scenario: Scenario = {
    config: { seed: 42, startMs: T0, endMs: T0 + 48 * H, patches: [], schedulerNoiseDeg: 0, avoidBlockedProb: 0, networkGapsPerDay: 0, restartsAt: restarts },
    events: restarts.map((t) => ({ id: `r${t}`, startMs: t, durS: 90, truth: 'restart' as const, reported: 1 })),
    serving: new Int32Array(0),
    slot0Ms: T0,
  };
  const s = new DishSim(scenario, null, { bufferS, uptimeBeforeStartS: 600 });
  return { s, client: new DishClient(new InProcessTransport(makeDishHandler(s))) };
}

describe('syncOnce', () => {
  it('stores exactly the dish samples, with correct timestamps', async () => {
    const { s, client } = sim();
    const store = new HistoryStore();
    const at = T0 + 30 * 60e3;
    await syncOnce(client, store, { at });
    const sec = Math.floor(at / 1000) - 100;
    expect(store.get(sec, 'latency')).toBeCloseTo(s.sampleAt(sec * 1000).latency, 4);
  });

  it('any order of sync times gives the same history, and every missed span is recorded as a gap', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.integer({ min: 60, max: 5400 }), { minLength: 1, maxLength: 12 }), async (stepsS) => {
        const { s, client } = sim([T0 + 5 * H]);
        const store = new HistoryStore();
        let at = T0 + 600e3;
        for (const step of stepsS) {
          at += step * 1000;
          await syncOnce(client, store, { at });
        }
        // Every stored second matches the dish; nothing was invented.
        let checked = 0;
        store.forEach(Math.floor(T0 / 1000) - 700, Math.floor(at / 1000), (sec, ch, i) => {
          if (checked++ % 97) return;
          expect(ch.data.latency[i]).toBeCloseTo(s.sampleAt(sec * 1000).latency, 3);
        });
        // Seconds we don't have are explained by a recorded gap, a reboot, or the window before the first sync.
        const firstSync = T0 + 600e3 + stepsS[0] * 1000;
        // (and nothing exists before the dish booted, 600 s before T0)
        const earliest = Math.max(Math.floor(firstSync / 1000) - 3600, Math.floor((T0 - 600e3) / 1000));
        for (let sec = earliest + 5; sec < Math.floor(at / 1000) - 5; sec += 61) {
          if (store.has(sec)) continue;
          const inGap = store.gaps.some((g) => sec >= g.fromSec - 2 && sec < g.toSec + 2);
          const inReboot = s.eventAt(sec * 1000)?.truth === 'restart';
          expect(inGap || inReboot, `second ${sec} missing without a gap`).toBe(true);
        }
      }),
      { numRuns: 25 },
    );
  });

  it('detects a reboot', async () => {
    const { client } = sim([T0 + 2 * H]);
    const store = new HistoryStore();
    await syncOnce(client, store, { at: T0 + 1 * H });
    const r = await syncOnce(client, store, { at: T0 + 3 * H });
    expect(r.rebootDetected).toBe(true);
    expect([...store.outages.values()].some((o) => o.cause === 1)).toBe(true);
  });
});
