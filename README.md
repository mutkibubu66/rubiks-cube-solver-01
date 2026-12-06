# rubiks-cube-solver-01

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mutkibubu66/rubiks-cube-solver-01/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mutkibubu66/rubiks-cube-solver-01/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A from-scratch Kociemba two-phase Rubik's Cube solver for the make.fun
`rubiks-cube-solver-01-run-20261206` competition: "Build the best Rubik's
Cube solver, 6 December 2026".

## How it works

Phase 1 drives the cube into the subgroup G1 (all corners and edges
oriented, middle-slice edges in the middle slice) with an IDA* search over
the twist / flip / slice coordinates, guided by breadth-first pruning
tables. Phase 2 finishes inside G1 with an IDA* search over the corner
permutation, UD-edge permutation and middle-edge permutation, guided by
combined pruning tables (corner-perm x middle-edges and UD-edge-perm x
middle-edges) that bound the true phase-2 distance much more tightly than
single-coordinate tables. Several phase-1 prefixes are tried per depth and
the shortest total solution wins.

Everything is deterministic: every search is cut off by a fixed node
budget, never by the clock, so two runs produce byte-identical output.
Only Node built-ins are used; there are no dependencies and no network
access.

## Run it

Run as `node main.ts`. It reads `/input/<id>/cube.txt` (a 54-letter facelet
string, Kociemba order U R F D L B) for each instance and writes
`/output/<id>/solution.txt` holding space-separated moves
(`U`, `U2`, `U'`, ...). For local testing on the kit's practice set:

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Results (kit practice set)

All 10 practice cubes solved, 19–24 moves (mean 21.8), practice score
594,065 — above the house baseline's 585,405. On 20 freshly drawn random
scrambles (16–18 moves), all solved, 17–23 moves, score 619,286. Wall time
about 9 seconds for a set of 10 on this machine, well inside the 60-second
budget.

## Licence

MIT. See `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=ct1m5zev&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
