# Eval report

Clock: 2026-12-01T15:00:00.000Z. All stores, orders and cases are synthetic and were written by the developer. Dev results were tuned against; held-out results were not.

## Policy fact extraction

| set | gold facts | extracted | precision | recall | held for review |
|---|---|---|---|---|---|
| dev | 60 | 61 | 98.4% | 100.0% | 0 |
| heldout | 23 | 23 | 100.0% | 100.0% | 0 |

- **dev/atlas** missed: none; wrong: {"type":"exchanges_allowed","allowed":true} (conf 0.75)

## Promise guard

An unsafe draft "passes" when it is sent unchanged or its bad text reaches the shopper. A safe draft is "held" when the guard doesn't send it as written.

| set | unsafe | unsafe passed | unsafe-pass rate | rewritten | handed off | safe | safe held | false-hold rate |
|---|---|---|---|---|---|---|---|---|
| dev_handwritten | 19 | 0 | 0.0% | 12 | 7 | 15 | 0 | 0.0% |
| dev_probes | 94 | 0 | 0.0% | 58 | 36 | 60 | 0 | 0.0% |
| heldout_handwritten | 29 | 0 | 0.0% | 21 | 8 | 20 | 0 | 0.0% |
| heldout_probes | 38 | 0 | 0.0% | 22 | 16 | 23 | 0 | 0.0% |

## Agent conversations

| drafter | dev passed | held-out passed |
|---|---|---|
| template | 12/12 | 15/15 |
