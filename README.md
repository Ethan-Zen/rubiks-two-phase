# Two-phase Rubik's Cube solver

One program that answers every instance of a set: a scrambled 3×3×3 cube in, a
move string out, as short as it can make it in the half-turn metric.

The method is Kociemba's two-phase search. Phase 1 drives the cube into the
subgroup G1 — every corner twisted right, every edge flipped right, the four
slice edges home in the middle slice — and phase 2 finishes inside G1 with the
ten moves that keep it there. The eight move tables and the four pruning tables
the search reads are all built at startup from the cube's own geometry; the
repository ships no data file, because the game's rules cap the whole repository
at 1 MiB.

- `main.ts` — the whole entry: the net's geometry, the cubie model, the
  coordinates, the tables, the search, and the run.
- `package.json` — `"type": "module"`, so Node 22 reads `main.ts` as a module.

## Run it locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Each instance `i001`…`i010` is `/input/<id>/cube.txt`, 54 facelet letters in
Kociemba's order (faces U, R, F, D, L, B, nine facelets each); the answer is
`/output/<id>/solution.txt`, the moves separated by white space.

`MF_STATS=1` prints the table build time, then each cube's solution length, its
search time and how many nodes it took.

## What makes it fast, and what makes it repeatable

- **Pruning**, not luck: a breadth-first walk backwards from the solved state
  over a pair of coordinates gives every table entry a proven lower bound on the
  moves still owed, so the search never re-walks a subtree it can prove hopeless.
- **Work, never the clock**: the corpus's ten cubes share one 60-second wall and
  the grader runs the entry twice and wants identical bytes, so every stopping
  rule counts search nodes. Two executions walk the same tree and write the same
  moves; a search cut off by a clock would not.
- **Shortest first**: the phase-1 depth is deepened one move at a time and each
  phase-1 solution is finished by the shortest phase-2 search that beats the best
  answer so far, so the first complete answer is already short and every later
  one is shorter.

## The model it works in

Corners URF UFL ULB UBR DFR DLF DBL DRB and edges UR UF UL UB DR DF DL DB FR FL
BL BR are numbered in that order; a cube is `cp/co` (which corner sits in a slot
and its twist) plus `ep/eo` (which edge and its flip). The eighteen moves are
derived from the net's geometry as facelet permutations and then read back as
cubie permutations, so the move model cannot drift from the checker's.
