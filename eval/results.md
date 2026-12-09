# Classifier accuracy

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
Ran in 55 s
