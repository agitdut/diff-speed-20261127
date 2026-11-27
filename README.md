[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/agitdut/diff-speed-20261127/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/agitdut/diff-speed-20261127/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# diff-speed — a faster drop-in for makefun-diff 1.0.0

A line diff for make.fun's ["Diff two texts faster, 27 November 2026"](https://make.fun/bounty/diff-speed-01-run-20261126) bounty. One program, `main.ts` (Node 22, stdlib only), reads every case from `/input/cases.json` and writes `/output/answers.json`: for each `{ old, new }` pair it returns exactly the patch makefun-diff 1.0.0 returns — same edit script, same hunks, byte for byte — only faster.

## How it is faster

`solve.js` runs the same Myers greedy search with make.fun's own tie-break (a deletion wins when a deletion and an insertion reach the same point into the old text), but without the reference's per-step object allocation:

- **Lines interned once** — each distinct line gets a small integer id, so the whole search compares integers instead of strings.
- **Flat integer rows** — the furthest reach per diagonal lives in typed arrays (Uint16 rows when the text fits, Int32 otherwise), not in a linked list of path objects.
- **Rebuilt, not recorded** — the search saves one row per depth and rebuilds the script afterwards by walking the rows back down with the same tie-break, unwinding each snake into kept lines.

No step of the search is skipped, reordered or approximated: the same diagonals are visited in the same order, the same validity checks and the same tie-break decide every step, so the answer is identical. The common prefix and suffix are trimmed first, exactly as the reference does, and the patch layout (3 kept lines of context, hunks merged at most 6 kept lines apart, deletions before insertions, `%` after a line with no trailing newline) is the reference's own.

## Results on the practice set

On the kit's practice set (4 cases, ~21k–32k lines each, ~1,200–2,000 changed lines per case):

- **4/4 answers identical** to makefun-diff 1.0.0, verified by the kit's own scorer (`grade-local`: passed 1, L1 regrade reproduced byte for byte).
- **Two runs byte-identical** (same sha256 of `answers.json`).
- **~4x faster than the house baseline** on `run()` time (median 312 ms vs 1,283 ms for the 4 cases on this machine), ~3.8x across 72 further generated cases.
- **100 fuzz cases, 0 mismatches** against the reference: 72 cases drawn with the kit's own generator under fresh seeds (covering CRLF texts and texts with no final newline) plus edge cases — empty texts, identical texts, one-line texts, `\r`-only lines, 5,000 identical lines, a reversed 200-line text, a 100 KB single line.

## Run it

```sh
node main.ts
# or, on the practice set:
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is the driver the harness runs; `solve.js` is the diff itself, a dependency-free ES module exporting `run(input)`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
