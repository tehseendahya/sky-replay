/**
 * Accuracy harness: how often does the app blame the right thing?
 *
 * For each simulated dish-week (different places, obstructions, network
 * behaviour and sync habits) the simulator knows the true cause of every
 * dropout. The app's pipeline only sees what a real app would:
 *   simulator -> gRPC-web bytes -> DishClient -> syncOnce (at irregular times,
 *   sometimes > 12 h apart, so data is lost) -> detectDropouts -> classify.
 * We then compare its answer with the truth.
 *
 *   npx tsx eval/run.ts [weeks=48]
 */
import { writeFileSync } from 'node:fs';
import catalog from '../engine/data/starlink-tle.json';
import { DishClient, InProcessTransport } from '../engine/protocol/client';
import { SkyModel, type SatPos, type TleCatalogJson } from '../engine/geometry/sky';
import { DishSim } from '../engine/sim/dish-sim';
import { generateScenario, SLOT_S, slotStart, type Patch, type TruthEvent } from '../engine/sim/scenario';
import { makeDishHandler } from '../engine/sim/server';
import { mulberry32 } from '../engine/sim/rng';
import { HistoryStore } from '../engine/store/history-store';
import { syncOnce } from '../engine/store/sync';
import { classify, detectDropouts, type Cause } from '../engine/analysis/classify';

const WEEKS = Number(process.argv[2] ?? 48);
const LOCATIONS = [
  { name: 'Ontario cabin', latDeg: 45.6, lonDeg: -78.4, altKm: 0.4 },
  { name: 'Texas ranch', latDeg: 31.0, lonDeg: -99.5, altKm: 0.5 },
  { name: 'Alaska', latDeg: 61.2, lonDeg: -149.9, altKm: 0.1 },
];
const DAY = 86400e3;
const END = Date.UTC(2026, 11, 8, 0, 0, 0);
const START = END - 7 * DAY;

type Row = Cause | 'missed';
const TRUTHS = ['sky', 'network', 'restart', 'wifi'] as const;
const PREDS: Row[] = ['sky', 'network', 'restart', 'wifi', 'unknown', 'missed'];

async function main() {
  const confusion: Record<string, Record<string, number>> = {};
  for (const t of [...TRUTHS, 'none']) confusion[t] = Object.fromEntries(PREDS.map((p) => [p, 0]));
  let lostToGaps = 0;
  let secondsRight = 0;
  let secondsTotal = 0;
  const t0 = Date.now();

  for (const loc of LOCATIONS) {
    const sky = new SkyModel(catalog as unknown as TleCatalogJson, loc);
    const table = sky.visibilityTable(slotStart(START), END, SLOT_S);
    const slot0 = slotStart(START);
    const visibleAt = (ms: number): SatPos[] => table[Math.max(0, Math.min(table.length - 1, Math.floor((ms - slot0) / (SLOT_S * 1000))))] ?? [];

    for (let w = 0; w < Math.ceil(WEEKS / LOCATIONS.length); w++) {
      const seed = 1000 + w * 7919 + LOCATIONS.indexOf(loc) * 31;
      const rand = mulberry32(seed);
      const patches: Patch[] = Array.from({ length: 1 + Math.floor(rand() * 2) }, () => {
        const az = rand() * 360;
        const width = 12 + rand() * 35;
        return { az0: az, az1: Math.min(360, az + width), el0: 25, el1: 30 + rand() * 25 };
      });
      const restartsAt = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => START + rand() * 7 * DAY);
      const scenario = generateScenario(sky, {
        seed, startMs: START, endMs: END, patches,
        schedulerNoiseDeg: 10 + rand() * 30,
        avoidBlockedProb: 0.85 + rand() * 0.14,
        networkGapsPerDay: 0.5 + rand() * 3,
        networkBusyHours: rand() < 0.5 ? [14, 15] : undefined,
        restartsAt,
      }, table);

      // Wi-Fi failures that happened while the app was open (so the phone saw them).
      const wifi: TruthEvent[] = Array.from({ length: Math.floor(rand() * 5) }, () => {
        const s = START + rand() * 7 * DAY;
        return { id: `wifi-${s}`, startMs: s, durS: 5 + rand() * 20, truth: 'wifi' as const, reported: null };
      });
      const sim = new DishSim(scenario, sky);
      for (const e of wifi) if (!sim.eventAt(e.startMs) && !sim.eventAt(e.startMs + e.durS * 1000)) sim.events.push(e);
      sim.events.sort((a, b) => a.startMs - b.startMs);

      // The app, talking to the simulator through real protobuf + gRPC-web bytes.
      const client = new DishClient(new InProcessTransport(makeDishHandler(sim)));
      const store = new HistoryStore();
      for (const e of sim.events) if (e.truth === 'wifi') store.probeFailures.push({ fromMs: e.startMs, toMs: e.startMs + e.durS * 1000 });

      let at = START + rand() * 6 * 3600e3;
      while (at < END) {
        await syncOnce(client, store, { at });
        at += (2 + rand() * (rand() < 0.15 ? 20 : 12)) * 3600e3; // usually < 12 h, sometimes not
      }
      await syncOnce(client, store, { at: END });
      const map = await client.obstructionMap({ 'x-sim-time': String(END) });
      store.obstructionSnr = map.snr ?? null;
      store.obstructionN = map.num_rows ?? 0;
      store.obstructionMaxTheta = map.max_theta_deg ?? 80;

      const found = detectDropouts(store, START, END).map((d) => classify(d, { store, visibleAt }));
      const used = new Set<string>();
      for (const e of sim.events) {
        const eEnd = e.startMs + e.durS * 1000;
        const inGap = store.gaps.some((g) => e.startMs < g.toSec * 1000 && eEnd > g.fromSec * 1000);
        const hit = found.find((d) => d.startMs < eEnd + 2000 && d.endMs > e.startMs - 2000);
        if (!hit && inGap) {
          lostToGaps++;
          continue;
        }
        confusion[e.truth][hit ? hit.cause : 'missed']++;
        secondsTotal += e.durS;
        if (hit && hit.cause === e.truth) secondsRight += e.durS;
        if (hit) used.add(hit.id);
      }
      for (const d of found) if (!used.has(d.id)) confusion.none[d.cause]++;
    }
    process.stdout.write(`  ${loc.name} done\n`);
  }

  const total = TRUTHS.reduce((n, t) => n + PREDS.reduce((m, p) => m + confusion[t][p], 0), 0);
  const right = TRUTHS.reduce((n, t) => n + confusion[t][t], 0);
  const lines: string[] = [];
  lines.push(`Simulated dish-weeks: ${WEEKS} across ${LOCATIONS.length} locations, ${total} true dropouts (${lostToGaps} more fell in sync gaps and are excluded)`);
  lines.push('');
  lines.push(`Correct cause: ${((100 * right) / total).toFixed(1)}% of dropouts, ${((100 * secondsRight) / secondsTotal).toFixed(1)}% of offline time`);
  lines.push('');
  lines.push(`| truth \\ app says | ${PREDS.join(' | ')} | recall |`);
  lines.push(`|---|${PREDS.map(() => '---:').join('|')}|---:|`);
  for (const t of [...TRUTHS, 'none'] as const) {
    const row = PREDS.map((p) => confusion[t][p]);
    const n = row.reduce((a, b) => a + b, 0);
    const recall = t === 'none' ? '' : n ? `${((100 * confusion[t][t]) / n).toFixed(0)}%` : '-';
    lines.push(`| ${t === 'none' ? 'nothing happened' : t} | ${row.join(' | ')} | ${recall} |`);
  }
  const precision = TRUTHS.map((p) => {
    const col = [...TRUTHS, 'none'].reduce((n, t) => n + confusion[t][p], 0);
    return `${p} ${col ? ((100 * confusion[p][p]) / col).toFixed(0) : '-'}%`;
  });
  lines.push('');
  lines.push(`Precision: ${precision.join(', ')}`);
  const report = lines.join('\n');
  console.log('\n' + report + `\nRan in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

  const pct = (n: number, d: number) => `${((100 * n) / d).toFixed(0)}%`;
  const netTotal = PREDS.reduce((n, p) => n + confusion.network[p], 0);
  const intro = [
    '# Classifier accuracy',
    '',
    `**In one line:** across ${total.toLocaleString('en-US')} simulated dropouts, the app named the right cause for ${((100 * right) / total).toFixed(1)}%. Its main mistake: ${pct(confusion.network.sky, netTotal)} of Starlink network dropouts were blamed on blocked sky.`,
    '',
    `**How it works.** The simulator generates ${WEEKS} weeks of dish data in which the true cause of every dropout is known. Each week goes through the app's real code (raw protobuf bytes, then sync, detection and classification), and the app's answer is compared with the truth. \`npm run eval\` regenerates this file.`,
    '',
    "**What it doesn't show.** Real-world accuracy. The simulator encodes my assumptions about how real dishes behave, especially how often the dish's own outage labels are vague or wrong. So this shows the pipeline works end to end, catches regressions when the rules change, and shows where the classifier fails. The real number needs real dropouts labelled with Starlink's own data.",
    '',
    "**Why it gets network dropouts wrong.** When the dish's label is vague and a satellite happens to be passing through the blocked part of the sky, the app's geometry tie-breaker guesses \"sky\". Knowing which satellite actually served the dish, which Starlink's network knows and the phone doesn't, would remove most of these.",
    '',
    '**Reading the table.** Rows are what really happened; columns are what the app said. Recall: of the real dropouts of a cause, the share the app labelled correctly. Precision: when the app names a cause, how often it is right. Dropouts that fell in sync gaps (the app was closed for over 12 hours, so the data is gone) are excluded; the app shows those as missing data, not a guess.',
    '',
    '## Results',
    '',
  ].join('\n');
  writeFileSync(new URL('./results.md', import.meta.url), `${intro}\n${report}\n`);
  writeFileSync(new URL('./results.json', import.meta.url), JSON.stringify({ weeks: WEEKS, confusion, lostToGaps, accuracy: right / total, timeAccuracy: secondsRight / secondsTotal }, null, 2));
  const minAcc = Number(process.env.MIN_ACCURACY ?? 0);
  if (right / total < minAcc) {
    console.error(`Accuracy ${(right / total).toFixed(3)} is below MIN_ACCURACY=${minAcc}`);
    process.exit(1);
  }
}

main();
