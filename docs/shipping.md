# What it would take to ship this

Sky Replay is a prototype built from the outside: no access to Starlink's code, servers or a real dish. This page covers what I'd need to find out before showing a cause to a real customer, what I'd do first, and how we'd know it worked.

## The short version

- **The experience is the product.** Starlink's network almost certainly knows why each dish dropped, since it schedules the satellites. Customers just don't see that as an answer they can act on. The app turns it into one: a cause for each dropout, what to do about it, and a support message when it's Starlink's side.
- **Most of my inference is a stand-in.** From outside, the app has to guess some causes from satellite geometry. With Starlink's own data, those guesses go away and the screens stay the same.
- **Two things stay on the phone.** The phone can still answer while the internet is down, because the dish is on the home network. And only the phone (or the router) can tell "Starlink was fine, your Wi-Fi wasn't."

## Questions to answer before shipping

| Question | Why it matters | How to answer it |
|---|---|---|
| Does it work against real dishes? | Everything here was built against a simulator of the dish's API. | Run the client and sync against real hardware across firmware versions. |
| How vague or wrong are real outage labels? | My simulator assumes they're often vague. If real labels are mostly specific, the geometry guessing matters much less. | Pull a sample of real outage records and compare the labels with what happened. |
| Can the app get the serving satellite from Starlink? | This is the biggest gap. From outside, the app can only say which satellite was *likely* blocked, which causes most of its mistakes. | An endpoint that returns Starlink's own attribution for a dish's outages. |
| How accurate is it on real dropouts? | The 96.9% in [`eval/results.md`](../eval/results.md) is against my own simulator, not the real world. | Shadow mode (below), scored with the same eval harness. |
| Where should the Wi-Fi verdict live? | The phone only sees Wi-Fi problems while the app is open. | Move it to the Starlink router, which is always on and sees every device. |
| What does it cost the dish? | Each history read is the full 12 hours (~840 KB). | The app already reads it only after dropouts or once a minute. A "history since sample N" call on the dish would cut most of the rest. |

## What I'd do first: shadow mode

Run the classifier silently on real dishes, next to Starlink's own record of each outage. Customers see nothing yet. Log every disagreement and score it with the eval harness, the same code that produced the simulated results.

Then show customers only the verdicts that are high-confidence and agree with Starlink's data, and label the rest "best guess" or hide them. A wrong "it's your Wi-Fi" is worse than no answer.

## How we'd know it worked

1. **Fewer avoidable tickets:** "my internet keeps dropping" tickets from customers who saw a verdict, compared with customers who didn't.
2. **Advice that works:** after the app points at an obstruction, does that dish's blocked-sky share go down over the next few weeks?
3. **Better tickets:** tickets that arrive with the app's support message (cause, times and counts attached) close faster.

The same attribution could also be a tool for the support agent, so the customer and support see the same answer.

## What carries over, and what gets replaced

| Part | In production |
|---|---|
| Sync and local history ([`engine/store`](../engine/store)) | Keeps working as is. Plain TypeScript, no React Native, property-tested. |
| Dropout detection and classifier ([`engine/analysis`](../engine/analysis)) | Detection stays. The classifier becomes the offline fallback behind Starlink's attribution. |
| Protocol client ([`engine/protocol`](../engine/protocol)) | Replaced by Starlink's existing generated client, behind the same interface. |
| Satellite orbits (a bundled snapshot of public data) | Replaced by fresh orbit data, or just the serving satellite's track once attribution exists. |
| Simulator ([`engine/sim`](../engine/sim)) | Stays as a test fixture for the eval and the tests. |
| Screens ([`src`](../src)) | Rebuilt in the Starlink app's design system. |

## Known limits

- **iOS doesn't allow background polling.** The app syncs when it's open. The dish keeps 12 hours, so most gaps are covered. Anything older is shown as missing data, never filled in.
- **Some home setups hide the dish.** In bypass mode or behind a third-party router the phone may not reach the dish, and iOS asks for Local Network permission.
- **Location.** Satellite geometry needs the dish's location. The demo uses a fixed simulated location; a real app would ask for it.
- **Assumptions from outside:** the obstruction map's orientation and the 15-second satellite handover timing come from public measurement research (arXiv 2307.00402, 2310.09242), not from Starlink.
