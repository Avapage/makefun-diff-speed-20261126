[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Avapage/makefun-diff-speed-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Avapage/makefun-diff-speed-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# Fast Diff — a faster drop-in for makefun-diff 1.0.0

`run(input)` returns exactly the patch makefun-diff 1.0.0 returns for the
same `{ old, new }`, but about 3× faster on the practice set (trimmed mean
~450 ms vs ~1,350 ms for the house baseline over the 4 practice cases).

## How it stays identical

The rules are makefun-diff's own: lines cut after every `\n`, longest common
prefix then suffix kept, Myers's greedy search between them (deletion wins a
tie, never past either text's end), deletions before insertions in each change
run, 3 kept lines of context, runs at most 6 kept lines apart sharing a hunk.

## How it gets faster

- Every distinct line is interned once to a small integer, so the search
  compares integers, never strings.
- The search keeps one `Int32Array` V-row per edit depth — no path object
  is ever allocated — and a V-trace backtrack replays the forward greedy's
  own choice at every depth instead of carrying histories forward.
- Each row's ends carry sentinels (`-1` old, `-2` new) that no line id ever
  equals, so a snake stops at the middle's end with no bounds check.
- Two provably output-identical shortcuts: an empty middle is all deletions
  or all insertions, and a middle with no line in both texts is one change
  run of all deletions then all insertions either way Myers orders them.

Verified against makefun-diff on the practice set (byte-identical answers)
and on 4,000+ randomized differential cases plus large-D, all-identical,
no-common-lines and alternating-line stress cases — zero mismatches.
