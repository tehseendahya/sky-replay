/**
 * The demo's Ask answers must only state what the data shows. This runs the
 * real demo scenario through the same sync and classifier the app uses, then
 * checks each scripted answer against the numbers it was built from.
 */
import { describe, expect, it } from 'vitest';

import catalog from '../data/starlink-tle.json';
import { classify, detectDropouts, type Classified } from '../analysis/classify';
import { totalsByCause } from '../analysis/report';
import { DEMO_QUESTIONS, pickScript, runPlanned } from '../ask/scripted';
import { SkyModel, type SatPos, type TleCatalogJson } from '../geometry/sky';
import { DishClient, InProcessTransport } from '../protocol/client';
import { DishSim } from '../sim/dish-sim';
import { generateScenario, SLOT_S, slotStart } from '../sim/scenario';
import { makeDishHandler } from '../sim/server';
import { HistoryStore } from '../store/history-store';
import { syncOnce } from '../store/sync';
import { DEMO_OBSERVER, demoConfig } from '../../sim-server/demo-scenario';

const NOW = new Date('2026-12-09T16:30:00').getTime();

async function demoData() {
  const sky = new SkyModel(catalog as unknown as TleCatalogJson, DEMO_OBSERVER);
  const cfg = demoConfig(NOW);
  const table = sky.visibilityTable(slotStart(cfg.startMs), cfg.endMs, SLOT_S);
  const slot0 = slotStart(cfg.startMs);
  const visibleAt = (ms: number): SatPos[] => table[Math.max(0, Math.min(table.length - 1, Math.floor((ms - slot0) / (SLOT_S * 1000))))] ?? [];
  const sim = new DishSim(generateScenario(sky, cfg, table), sky);
  // A Wi-Fi drop the phone saw this afternoon.
  const wifiAt = NOW - 50 * 60e3;
  sim.events.push({ id: 'wifi-demo', startMs: wifiAt, durS: 11, truth: 'wifi', reported: null });
  sim.events.sort((a, b) => a.startMs - b.startMs);

  const client = new DishClient(new InProcessTransport(makeDishHandler(sim)));
  const store = new HistoryStore();
  store.probeFailures.push({ fromMs: wifiAt, toMs: wifiAt + 11e3 });
  for (let at = NOW - 7 * 86400e3 + 11 * 3600e3; at < NOW; at += 11 * 3600e3) await syncOnce(client, store, { at });
  await syncOnce(client, store, { at: NOW });
  const map = await client.obstructionMap({ 'x-sim-time': String(NOW) });
  store.obstructionSnr = map.snr ?? null;
  store.obstructionN = map.num_rows ?? 0;
  store.obstructionMaxTheta = map.max_theta_deg ?? 80;
  const drops: Classified[] = detectDropouts(store, NOW - 7 * 86400e3, NOW).map((d) => classify(d, { store, visibleAt }));
  return { drops, store, now: NOW };
}

function answer(q: string, ctx: Awaited<ReturnType<typeof demoData>>) {
  const script = pickScript(q);
  const plan = script.plan(ctx);
  const results = plan.map((c) => runPlanned(c, ctx).result);
  return { script, plan, ...script.answer(results, ctx) };
}

describe('scripted Ask on the demo scenario', () => {
  it('answers every demo question from the data', async () => {
    const ctx = await demoData();
    const totals = totalsByCause(ctx.drops);

    for (const q of DEMO_QUESTIONS) {
      const a = answer(q, ctx);
      console.log(`\nQ: ${q}\n   tools: ${a.plan.map((p) => p.name).join(', ')}\n   A: ${a.text}\n   cites: ${a.cites.length}`);
      expect(a.text.length).toBeGreaterThan(40);
      for (const id of a.cites) expect(ctx.drops.some((d) => d.id === id)).toBe(true);
    }

    const fault = answer(DEMO_QUESTIONS[2], ctx);
    const week = ctx.drops.length;
    expect(fault.text).toContain(`out of ${week}`);
    expect(totals.network.count).toBeGreaterThan(0);

    const wifi = answer(DEMO_QUESTIONS[3], ctx);
    expect(wifi.text).toMatch(/^Sometimes/);

    expect(pickScript('what is the meaning of life').id).toBe('overview');
  }, 120_000);
});
