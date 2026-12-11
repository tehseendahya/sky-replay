# Classifier accuracy

**In one line:** across 3,537 simulated dropouts, the app named the right cause for 96.9%. Its main mistake: 13% of Starlink network dropouts were blamed on blocked sky.

**How it works.** The simulator generates 48 weeks of dish data in which the true cause of every dropout is known. Each week goes through the app's real code (raw protobuf bytes, then sync, detection and classification), and the app's answer is compared with the truth. `npm run eval` regenerates this file.

**What it doesn't show.** Real-world accuracy. The simulator encodes my assumptions about how real dishes behave, especially how often the dish's own outage labels are vague or wrong. So this shows the pipeline works end to end, catches regressions when the rules change, and shows where the classifier fails. The real number needs real dropouts labelled with Starlink's own data.

**Why it gets network dropouts wrong.** When the dish's label is vague and a satellite happens to be passing through the blocked part of the sky, the app's geometry tie-breaker guesses "sky". Knowing which satellite actually served the dish, which Starlink's network knows and the phone doesn't, would remove most of these.

**Reading the table.** Rows are what really happened; columns are what the app said. Recall: of the real dropouts of a cause, the share the app labelled correctly. Precision: when the app names a cause, how often it is right. Dropouts that fell in sync gaps (the app was closed for over 12 hours, so the data is gone) are excluded; the app shows those as missing data, not a guess.

## Results

Simulated dish-weeks: 48 across 3 locations, 3537 true dropouts (454 more fell in sync gaps and are excluded)

Correct cause: 96.9% of dropouts, 96.6% of offline time

| truth \ app says | sky | network | restart | wifi | unknown | missed | recall |
|---|---:|---:|---:|---:|---:|---:|---:|
| sky | 2672 | 0 | 0 | 0 | 0 | 0 | 100% |
| network | 87 | 569 | 0 | 0 | 0 | 11 | 85% |
| restart | 0 | 0 | 90 | 0 | 0 | 0 | 100% |
| wifi | 4 | 7 | 0 | 97 | 0 | 0 | 90% |
| nothing happened | 0 | 0 | 0 | 0 | 0 | 0 |  |

Precision: sky 97%, network 99%, restart 100%, wifi 100%
