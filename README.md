[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/xbaystore/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/xbaystore/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

# Flat Myers line diff

A faster drop-in for makefun-diff 1.0.0: `run(input)` in solve.js returns make.fun's own patch of `{ old, new }`, byte for byte, computed with interned line ids and flat typed-array Myers rows instead of per-step path objects. main.ts is the harness driver: it reads /input/cases.json, answers each case with run, and writes /output/answers.json.
