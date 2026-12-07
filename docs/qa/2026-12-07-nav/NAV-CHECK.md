# Owner navigation check

Run 2026-12-07 09:54 UTC against http://localhost:3200 as the seed owner of
Ashoka Men's PG (`packages/e2e/shots/nav-check.shots.ts`). Each cell: taps from Today · every tap target and
the goal visible without scrolling. A daily task taking more than 2 taps fails.

| Task                   | Daily | 390×844                         | 768×1024 | 1366×768 |
| ---------------------- | ----- | ------------------------------- | -------- | -------- |
| Record rent            | yes   | 1 · yes                         | 1 · yes  | 1 · yes  |
| Add expense            | yes   | 1 · yes                         | 1 · yes  | 1 · yes  |
| This month's profit    | yes   | 1 · yes                         | 1 · yes  | 1 · yes  |
| Find resident "Mahesh" | yes   | 1 · yes                         | 1 · yes  | 1 · yes  |
| Pay staff "Ramu"       | no    | 3 · no (tap 3 needed scrolling) | 2 · yes  | 2 · yes  |
| Plan & billing         | no    | 2 · yes                         | 1 · yes  | 1 · yes  |

**Passed:** every daily task takes 2 taps or fewer.
