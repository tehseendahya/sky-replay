# Sky Replay

▶ **Watch the demo:** [View on Loom](https://www.loom.com/share/4e864970fda84d419254948b5e700bbd)

When a Starlink connection drops, people want to know one thing: *was it my tree, Starlink, or my own Wi-Fi, and is it worth fixing?* Sky Replay answers that for every dropout, from the dish's own data, on the phone.

<p align="center">
  <img src="docs/images/today.png" width="260" alt="Today: a just-labelled dropout and the day's dropouts by cause" />
  <img src="docs/images/replay.png" width="260" alt="Dropout replay: a satellite inside the blocked patch of the dish's sky, with the dish's link broken" />
  <img src="docs/images/ask.png" width="260" alt="Ask: tool calls over the phone's history, then a plain answer" />
</p>

- **A cause for every dropout:** blocked sky, Starlink's network, your Wi-Fi, or a dish restart, with the evidence and how sure it is.
- **A replay you can see:** the sky over the dish in 3D, the dish's obstruction map, and a real satellite (public orbit data) crossing into the blocked patch at the second the connection died. The link breaks, then hands over to the next satellite.
- **Your Wi-Fi vs. Starlink:** if the phone lost the dish while the dish's own history says it stayed connected, that's your home network. Only the phone can see this.
- **A week of history,** kept on the phone after the dish's 12-hour buffer rolls over.
- **Decisions, not charts:** "Is trimming the tree worth it?" totals the week; Report writes the message to support with the times attached.

It's an Expo / React Native app that speaks the dish's real local API (gRPC-web on `:9201`). I don't own a dish, so it's built and tested against a simulator that serves the same API. **All data shown is simulated.** See [What's real and what's simulated](#whats-real-and-whats-simulated). Not affiliated with SpaceX or Starlink.

## Run it

```bash
npm install
npm run sim        # dish simulator + control panel at http://localhost:9201
npx expo start     # open in Expo Go; in the app, tap the antenna and enter the address the simulator prints
```

The control panel injects faults the way they'd happen on a real dish. "Satellite into blocked sky" waits for the next moment a real satellite is behind the simulated tree (the panel counts down), so the replay always lines up with actual orbits. The phone shows the outage the dish reports within a second, then labels and explains it once it ends.

```bash
npm test           # protocol, framing, sync property tests
npm run eval       # classifier accuracy over simulated dish-weeks
npm run typecheck && npx expo lint
```

## How it works

```
dish (or simulator)  ──gRPC-web──►  DishClient ─► syncOnce ─► HistoryStore (SQLite)
                                                     │
          phone's own poll failures (Wi-Fi probe) ───┤
          public satellite orbits (SGP4) ────────────┤
                                                     ▼
                                    detectDropouts ─► classify ─► Today, Patterns, Report, Ask
```

- **Protocol** (`engine/protocol`): a protobuf codec and gRPC-web framing for `SpaceX.API.Device.Device/Handle`, covering `get_status`, `get_history` and `dish_get_obstruction_map`, with the real field numbers. A drift test checks the codec against `engine/proto/…/device.proto`.
- **Sync** (`engine/store/sync.ts`): the dish keeps 12 hours of 1 Hz samples in a ring buffer. On each sync the app reads only the samples it hasn't stored, anchors them to wall-clock time using uptime, detects reboots, and records missed spans as gaps instead of inventing data. A fast-check property test enforces that.
- **Classifier** (`engine/analysis/classify.ts`): in order, (1) the phone couldn't reach the dish but the dish's history shows it connected → **Wi-Fi**; (2) the dish reported booting, sleeping, overheating or stowed → **restart**; (3) the dish reported obstructed → **sky**; (4) it reported no satellite scheduled → **network**, unless several satellites were behind blocked sky right at a handover; (5) the label was vague (`NO_PINGS`, `UNKNOWN`) or missing → geometry decides: was a satellite crossing a blocked cell of the obstruction map, and did the dropout start on a 15 s scheduler slot boundary? Each verdict carries a confidence, shown as "Very sure", "Fairly sure" or "Best guess".
- **Ask** (`engine/ask/`): questions are answered by tools that run on the phone over its own history (`list_dropouts`, `get_dropout`, `summarize`, `sky_obstructions`). **In this demo the answers are scripted, not generated:** `engine/ask/scripted.ts` matches the question to a plan, runs the real tools, and fills fixed wording with their results, so every number is real but the sentences are pre-written. The screen shows each tool call and types the answer out with deliberate pacing. The same tools are shaped for a model's tool-use loop; `sim-server/ask-proxy.ts` is a server-side relay for that, but the app doesn't use it.
- **Live loop** (`src/data/dish-provider.tsx`): `get_status` every second while the app is open. That's the Wi-Fi probe, and it carries the dish's current outage, which the app shows immediately. The full history (~840 KB) is fetched only when a dropout ends, when the phone regains the dish, and once a minute otherwise. The obstruction map refreshes every minute.
- **3D replay** (`src/components/sky-dome.tsx`): a small renderer, not a 3D engine. Obstruction cells, orbit tracks and the dish-to-satellite link are projected with a perspective camera in Reanimated worklets and drawn with Skia, so playback, scrubbing and dragging never re-render React. It runs in Expo Go.

## Accuracy

`npm run eval` generates simulated dish-weeks. They vary location, obstruction, network behaviour, restarts and how often the app is opened (sometimes more than 12 hours apart, so data is lost). Every week goes through the app's real pipeline: protobuf bytes, then sync, detect and classify. The results are scored against the simulator's ground truth. Full results: [`eval/results.md`](eval/results.md).

48 simulated dish-weeks across 3 locations, 3,537 dropouts:

- **96.9% of dropouts get the right cause** (96.6% of offline time).
- Precision: sky 97%, network 99%, restart 100%, Wi-Fi 100%.
- Recall: sky 100%, restart 100%, Wi-Fi 90%, network 85%.
- Main weakness: 13% of network gaps are called "sky". They happened while some satellite was crossing blocked sky and the dish's label was vague, so the geometry tie-breaker guessed wrong. Server-side attribution would remove this (see [`docs/shipping.md`](docs/shipping.md)).
- Dropouts that fell inside sync gaps, where the app wasn't opened for over 12 hours, are excluded. The app shows them as missing data, not as a guessed cause.

What this number is and isn't: it's measured against my own simulator, including my assumptions about how noisy the dish's labels are. It shows the pipeline (bytes → sync → detect → classify) is consistent and catches regressions. It is not real-world accuracy; that needs real dish logs with known causes.

## What's real and what's simulated

| Real | Simulated |
|---|---|
| The dish API's wire format and field numbers | The dish itself (`engine/sim`) |
| Satellite positions: ~2,200 Starlink TLEs from CelesTrak, propagated with SGP4 | Which satellite the scheduler picks (highest elevation plus noise, mostly avoiding blocked sky) |
| 15 s scheduler slots at :12/:27/:42/:57 (published measurement research) | Obstructions, network gaps (clustered 2–3 PM), restarts |
| The sync, detection and classification code that would run on a real dish | The cause labels the dish reports (deliberately noisy) |

## Decisions and trade-offs

- **Hand-written codec instead of generated code.** The app needs five messages. The codec and wire format are about 330 lines with no runtime dependency, and a drift test catches mismatches with the `.proto`. Inside Starlink's codebase I'd use the existing generated client. The `Transport` seam makes that a small change.
- **Inference rather than truth.** The phone can't know which satellite served the dish, so the classifier reports a confidence and the UI says "probably" when it's unsure. The geometry signal is the weakest part. The bundled catalog is every fourth satellite, and with the full constellation some satellite is behind a typical obstruction most of the time. So geometry only breaks ties when the dish's own label is vague, and the satellite shown in a replay is a likely candidate, not the one the dish used. [`docs/shipping.md`](docs/shipping.md) covers what changes with server-side attribution.
- **Sync on open, not background polling.** iOS doesn't allow polling in the background. The 12-hour ring buffer covers most gaps, and the rest are shown honestly as gaps. The Wi-Fi verdict needs the phone watching, so it only works while the app is open.
- **Performance.** History is stored as hour-sized `Float32Array` columns (one SQLite blob per hour, about 12.7 MB a week; anything older than 8 days is deleted). Dropouts are re-labelled only when their evidence changes. The replay scrubber runs on the UI thread (Reanimated shared value into Skia), so scrubbing never re-renders React.

## Layout

```
engine/      pure TypeScript, no React Native: protocol, sync, store, analysis, ask tools, simulator
sim-server/  Node HTTP server: gRPC-web endpoint, control panel, (unused) model relay
eval/        accuracy harness
src/         Expo app (expo-router, NativeTabs, Skia, Reanimated, expo-sqlite)
docs/        shipping.md: what it would take to ship this for real
```
