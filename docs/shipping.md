# What it would take to ship this

Sky Replay is a prototype built from the outside, with no access to Starlink's code, servers or a real dish. This is what would carry over, what would change, and what has to be true before a cause is shown to a real customer.

## The honest limit first

From the outside, the phone can't know which satellite was serving the dish. The classifier infers it: satellites crossing blocked cells of the dish's obstruction map (SGP4 over public TLEs), plus whether the dropout began on a 15-second scheduler slot boundary.

That signal is weaker than it looks. The bundled catalog is every fourth satellite, and even so, a catalog satellite sits in a blocked cell of the demo's obstruction map at roughly 44% of moments. With the full constellation that would be most of the time. So geometry is only used as a tie-breaker when the dish's own label is vague or missing, and the replay shows a *likely* satellite, not the one the dish used.

Starlink's backend knows the serving satellite and every scheduling decision. That's the single biggest change between this prototype and a shippable feature.

## What has to be true before shipping

1. **It works against real dishes.** Run the protocol client and sync against real hardware across firmware versions, and confirm the assumptions below.
2. **The accuracy number is real.** Label a sample of real dropouts (from server-side truth) and measure the classifier against them. The 96.9% in this repo is against my own simulator.
3. **Causes come from the server where it knows.** An attribution endpoint, something like `GetOutageAttribution(dish_id, window)` (name invented), returning "scheduled satellite X at az/el, beam blocked" or "no capacity in cell". Sky versus network stops being inferred, and the replay draws the real serving satellite.
4. **The Wi-Fi verdict doesn't depend on the app being open.** The phone only sees the home network while it's watching. The Starlink router measures pings around the clock, so that verdict belongs there, with the app showing it.
5. **It's cheap to run.** `get_history` returns the full 12-hour buffer (~840 KB) every call. The app already reads only `get_status` every second and pulls history when a dropout ends or once a minute. An incremental "history since sample N" call on the dish would remove most of the rest.
6. **Wrong answers are rare and soft.** Telling someone "it's your Wi-Fi" when it was Starlink is worse than saying nothing. Show a cause only above a confidence threshold, and say "best guess" otherwise.

## What carries over

| Piece | Here | In a production app |
|---|---|---|
| Ring-buffer sync (`syncOnce`) | `engine/store/sync.ts` | Same logic, called by whatever already polls the dish. Pure TypeScript, no React Native imports, property-tested. |
| Local history | `engine/store/history-store.ts`, `src/data/persist.ts` | Hour-sized column chunks, one SQLite blob each (~12.7 MB a week, pruned after 8 days). Could be downsampled further. |
| Dropout detection | `engine/analysis/classify.ts` (`detectDropouts`) | As is. |
| Client classifier | `engine/analysis/classify.ts` (`classify`) | Kept as the offline fallback. The internet is down exactly when people open the app to ask why, and that's when the backend can't be reached. |
| Replay and UI | `src/` | Rebuilt in the app's design system; the 3D view would sit on the app's own renderer. |

## What gets replaced

- **The protocol client.** `engine/protocol` is a hand-written codec for the five messages the app needs, checked against the published `.proto` by a drift test. A production app would use its existing generated client behind the same `Transport` interface.
- **The simulator.** It exists because I don't have a dish. It stays useful as a test fixture: the property tests and the accuracy eval run the full client pipeline against it with no network.
- **The TLE snapshot.** A shipped app needs a regularly refreshed orbit catalog, ideally the operator's own ephemerides; SGP4 drifts over days and Starlink satellites manoeuvre often. With server attribution, the app only needs the serving satellite's track.

## How I'd roll it out

1. **Shadow mode.** Run the client classifier silently next to server attribution and log disagreements. Show nothing yet.
2. **Show causes where they agree.** High-confidence verdicts first; everything else says "best guess" or stays hidden.
3. **Measure what matters:**
   - Support deflection: are "my internet keeps dropping" tickets falling among users who saw a Wi-Fi or obstruction verdict?
   - Fixes: after an obstruction is shown, does that dish's blocked-sky share go down over the following weeks?
   - Ticket quality: do tickets that arrive with the Report message (cause, times, counts attached) close faster?
4. **One source of truth for support.** The same attribution powers the app's "why" and is a tool the support agent can call, so the customer and the agent see the same answer.

## Constraints the design respects

- **No background polling on iOS.** The app syncs when it's open. The dish's 12-hour buffer covers most gaps; anything older is recorded as an explicit gap, never filled in (`engine/__tests__/sync.test.ts`). Full coverage needs the dish or the backend to keep history.
- **Reboots.** The dish's sample counter resets on boot. Sync anchors every sample to wall-clock time using uptime and treats a moved boot time as a reboot.
- **Privacy.** History stays on the phone. SGP4 needs the dish's location; the demo hardcodes a simulated cabin, and a real app would use the dish's location (if the user enables it) or the phone's. Ask is scripted in this demo; if it were model-backed, it would send only tool results (counts, times, directions), never raw history, through a server that holds the key and fixes the prompt and tools.
- **Network setups.** In bypass mode or behind a third-party router the phone may not reach `192.168.100.1`, and iOS requires the Local Network permission.

## Assumptions to verify

- The obstruction map uses the polar mapping assumed here (north up, `theta = 90° − elevation`, scaled by `max_theta_deg`).
- The dish's outage labels (`DishOutage.cause`) are noisy in the field roughly the way the simulator models them. If real labels are cleaner, the geometry tie-breaker matters less and the value is in the replay, the Wi-Fi split, history and plain-language answers.
- Scheduler slots are 15 seconds at :12/:27/:42/:57, from published measurement papers (arXiv 2307.00402, 2310.09242), not from Starlink.
