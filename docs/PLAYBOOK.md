# Engineering playbook

Lessons that apply across Srini's products: BhojanGo, SaaradhiGo and ETicketsGo.
Each is one rule and the reason for it. Follow them unless a PR says why not.

> NivasGo copy of BhojanGo's `docs/PLAYBOOK.md`, taken on 2026-12-02. The rules are unchanged. A line
> starting "NivasGo:" gives this repo's equivalent where a rule names BhojanGo tools. NivasGo's own lessons are
> at the end.

## Hard rules (no exceptions)

These two have no "unless a PR says why not". Breaking one is reported to Srini as a mistake.

H1. **Screenshots must be real.** A screenshot is only ever a capture of real running code: QA, CI, or a fresh local
    stack. Its file name starts with `qa-`, `ci-` or `local-fresh-` to say which. Never a hand-made render, a mock-up,
    an edited image, or a template filled in with typed numbers. If a screen can't be captured, say "no screenshot"
    and why.
    Why: R24's `2-statement-pdf.png` was a hand render of the commission invoice with made-up inputs. It showed a
    supplier text and a week that the real code never produced, and a round of work went into "fixing" it (R25).
    NivasGo: Playwright's failure screenshots and traces reach people only in the CI artifacts `ci-playwright-report-shard-<i>`; name any screenshot you share `ci-`, `qa-` or `local-fresh-`.

H2. **Merge only after every check has finished green.** No merging while any check is pending or queued, even for a
    docs-only PR. Wait until the checks have registered and all of them have finished; "no checks reported" means wait,
    not merge.
    Why: #188 (a docs PR) was merged while seven checks were still pending, because the wait ended on "no checks
    reported" before GitHub had queued them. They passed afterwards, but the merge didn't know that.

## Rules

1. **Specs live in `docs/specs` before any prompt that depends on them.**
   Why: a prompt built against a spec that only exists in chat or a doc elsewhere gets guessed, and the guesses differ every time.

2. **"No behaviour change" means the API contract stays the same. Prove it with a before/after API comparison and a `pg_dump --schema-only` diff.**
   Why: "it's just a refactor" is a claim; two empty diffs are evidence.

3. **CI must never hide failures: no `|| true`, no `continue-on-error` on gates.**
   Why: a gate that can't fail is decoration, and the breakage surfaces later where it costs more.

4. **Run `alembic check` in CI so models and migrations can't drift.**
   Why: drift passes every unit test and then breaks the first real `alembic upgrade` or autogenerate.
   NivasGo: there is no ORM, so nothing can drift. Migrations are plain SQL (`apps/api/db/migrations`), never edited after merge, and every CI API run applies all of them to a fresh database.

5. **Pin Expo native packages to the versions the SDK supports, and keep one React copy across the monorepo.**
   Why: mismatched native modules or two Reacts build fine, then crash at runtime on a device.

6. **GitHub's PR checks are the merge gate: every `make ci` stage runs there; don't run Docker CI on the laptop.**
   Why: local `make ci` runs grew Docker's disk image to 342 GB and filled the laptop's drive, stopping all work; and while merges trusted local runs, GitHub's Playwright job sat red for six PRs unnoticed. Locally run only quick checks (unit tests, typecheck, lint, gitleaks on the tree).
   NivasGo: `.github/workflows/ci.yml` is the gate and runs the full e2e suite. Locally: `pnpm lint`, `pnpm typecheck`, `pnpm test:api:local` and `pnpm e2e:spec <changed spec>` (CLAUDE.md, "Running tests").

7. **Every paid provider has a free local fake behind the same interface, so the whole product runs at zero cost.**
   Why: anyone can run and test the whole product on day one, with no account, card or secret. Real keys plug in later without code changes.

8. **Ask about budget before proposing infrastructure.**
   Why: a well-sized design nobody can afford is the wrong design; the budget sets the shape.

9. **Keep shell scripts and Dockerfiles LF via `.gitattributes`.**
   Why: Windows checkouts turn them CRLF, and a CRLF script mounted into a Linux container fails with "not found" or `$'\r'` errors.

10. **Service-to-service endpoints are HMAC-signed, never left open.**
    Why: "internal" stops meaning internal the moment a load balancer route or a misconfigured network exposes it.

11. **Queue consumers are idempotent: record each event id, skip repeats.**
    Why: SQS and SNS deliver at least once, so without a record of handled events a retry sends the customer the same message twice.

12. **Every endpoint gets an access test: no token, wrong role, someone else's resource. A route without a policy fails CI.**
    Why: BhojanGo's first sweep found seven holes that unit tests had never asked about, including other customers' payments and other cities' menus.

13. **Authorise by permission and scope, never by role name.**
    Why: every hole the sweep found was a `role == "admin"` check, which let any admin act in any city, including read-only viewers.

14. **The release gate runs the real flow over HTTP on a throwaway stack, with no mocks and no admin help.**
    Why: BhojanGo's G1 found that no bag with options could reach checkout, which every mocked test had missed.
    NivasGo: the CI `e2e` job (Playwright against the Docker stack, fresh seed, simulated providers) and `deploy-smoke.yml` after each deploy.

15. **Numbers shown to people come from the engine that charges them, never typed by hand.**
    Why: the hand-typed home-page bill drifted from the real rules, and the "delivery fee to RIDER" tag was wrong everywhere.

16. **Every city keeps its own time zone; the country's zone is only a label.**
    Why: Boise was running on New York time, so "today", payout weeks and greetings were all wrong there.

17. **Admin screens show settings in plain words; a test fails the build on raw JSON, "null" or "undefined".**
    Why: rule parameters leaked onto the page as JSON, which no operator can check at a glance.

18. **Every wait on an emulator, server or test run has a time limit and reports what it saw when it gives up.**
    Why: a hung tablet emulator answered `adb devices` but never finished booting; an unbounded wait sat for five hours. Cold-boot (`-no-snapshot-load`) and close the keyboard after each Maestro text entry on the tablet.
    NivasGo: `scripts/local-test.mjs` gives every local run a time limit, stops a step that prints nothing for 10 minutes and saves its last 50 lines. No emulator flows yet.

19. **End-to-end flows clean up after earlier runs before they start, not half-way through.**
    Why: an aborted run left orders in "ready"; dispatch offered one to the test rider, who then stayed busy with it, and the next run failed before its cleanup step. The rider flow now cancels its customer's leftovers before the app launches.

20. **Don't run emulator flows while `make ci` loads the machine; if one fails at its first screen, look at the screenshot before changing the flow.**
    Why: under CI load the tablet showed "System UI isn't responding" over the app and the sign-in assertion failed. Nothing was wrong with the app. The e2e runner now answers those dialogs, and the flows run after CI.
    NivasGo: no emulator flows yet. Never start a test run next to a Docker build or another run; the lock in `scripts/local-test.mjs` refuses a second run.

21. **Tests never delete shared fixtures they didn't create; and export `COMPOSE_PROJECT_NAME=bhojango-e2e` in every command that runs an e2e script.**
    Why: a regression test removed the conftest's "open all day" hours and every later integration test failed with "Closed now" after midnight in India; an admin e2e run without the variable joined the wrong compose network and couldn't find core-api.
    NivasGo: every command uses `-f infra/docker-compose.yml`, whose project name is fixed (`name: nivasgo`).

22. **The emulator's System UI can hang for good; the e2e runner restarts it (adb root + pkill) and puts the port reversals back.**
    Why: on a software-rendered emulator "System UI isn't responding" stayed over the app after a fresh boot, so the first assertion of every flow failed; pressing back didn't clear it.
    NivasGo: no emulator flows yet.

23. **Healthchecks prove the service answers the way clients connect (Postgres: `pg_isready -h 127.0.0.1`).**
    Why: during first start the Postgres image runs a socket-only server; a socket healthcheck said healthy and CI's migrations got "connection refused".

24. **Scripts are committed executable (`git update-index --chmod=+x`); Windows hides a missing bit that Linux won't.**
    Why: LocalStack skipped a 100644 init hook on GitHub's Linux runners, so no queues existed and G1 failed there for weeks while passing locally.

25. **A test that walks routes must prove it found some.**
    Why: FastAPI now wraps included routers (`_IncludedRouter`); a contract test that only looked for `APIRoute` found nothing and would have passed while checking nothing.

26. **Money formatting never rounds: "no decimals" means drop ".00" from whole amounts only.**
    Why: menus written for whole rupees showed a $14.50 bowl as "$15" in the US.

27. **Metrics and the console come from one function.**
    Why: the KPI gauges reuse the admin overview's `_totals`, so Grafana and the console can't disagree, which was the bug A5 fixed.

28. **Time-box side quests; report what's missing.**
    Why: Grafana screenshots would not render in the headless container after three attempts, while the monitoring itself was verified through its APIs. We moved on and said so.

29. **A load test runs each path on its own before the mix.**
    Why: with everything at once, core_api looked slow (quote p95 21 s) when realtime was the cause. Alone, core_api was under 112 ms; realtime's exhausted Redis pool and a burst of trackers calling core_api were the problem.

30. **Long-lived connections share resources per process, never one each.**
    Why: one Redis pub/sub connection per WebSocket ran out at 200 watchers and took every other Redis call down with it.

31. **Run every scanner again after the fixes, and keep a written reason for each finding you accept.**
    Why: the first trivy pass showed fixable CVEs inside npm, which ships in the Node base image but isn't used at runtime. After removing npm and moving to Debian 13, only unfixed base packages were left, and the report records why each accepted item stays.

32. **Images run as a non-root user; local volumes from older images get a one-shot chown step, not a root container.**
    Why: switching core-api to uid 10001 would have broken everyone's existing JWT-key volume. `keys-init` hands it over once.

33. **A backup counts only after it has been restored onto a wiped disk and the app passes its end-to-end test on it.**
    Why: a dump file proves nothing. The drill deletes the volume, restores, checks every table's row count and runs G1 on the result, in two minutes, so it can run every quarter.
    NivasGo: `scripts/restore_drill/restore_drill.sh` restores and runs `checks.sql` (migrations, rules, roles) and compares every table's row count with the source (`row_counts.sql`). The monthly `Restore drill` workflow wipes the database volume, restores a seeded stack's dump onto it and runs the whole Playwright suite on the result.

34. **Prove every scanner works by planting a fake finding in a test; a scan with no findings proves nothing until it has caught one.**
    Why: gitleaks reported "0 leaks" for weeks because our config's empty `[extend]` turned its default rules off; with them on, history had 55 findings (all dead tokens). Canaries now run in `make ci` for gitleaks (a JWT and an AWS key, built at run time), semgrep (`pickle.loads`, `shell=True`) and the access-control sweep (an unpoliced route, an open route, a missing ownership check); turning the gitleaks defaults off again fails the build.
    NivasGo: `scripts/ci/gitleaks-canary.sh` (CI security job), the planted personal data and secrets in `apps/api/tests/test_logs.py`, and the access-sweep canary in `apps/api/tests/test_access_sweep.py`, and Semgrep with our rules (`apps/api/semgrep/nivasgo.yml`: `shell=True`, `pickle.loads`, SQL built with string formatting, a route without an access policy) whose canaries (`apps/api/semgrep/nivasgo.py`) must all be caught before the real scan runs.

35. **Before a new host, run the app locally the way that host will run it, and make it part of CI.**
    Why: Railway has no SNS/SQS and no PostGIS. Reading its docs didn't show that our event flow depended on SNS; a compose overlay shaped like Railway (`make ci-railway`) did, and it now keeps the Redis Streams path tested. Also check the host's current config format: Railway stops reading `railway.toml` on 2026-12-01.
    NivasGo: the hosts are AWS ECS and Cloudflare (`infra/terraform`), all in ap-south-1 (ADR 0030); the Railway plan is superseded and its compose overlay is kept for local and CI testing only. The CI `images` job builds the web/admin Dockerfiles, e2e starts the same standalone servers, and `ci-railway` runs the Railway-shaped stack (`infra/docker-compose.railway.yml`) with the smoke test.

36. **Before a pilot, run a long, mixed rehearsal with bots doing what people do, and measure fairness and alert noise, not only speed.**
    Why: the 5-minute k6 test passed with p95 under 100 ms, but two hours of a dinner rush showed orders waiting 52 minutes while newer ones got riders (dispatch wasn't oldest-first), connections dropped at uvicorn's 5 s keep-alive, and a payment alert that would page on every busy evening.

37. **Report status against each task's "done when", not against the code.**
    Why: mapping the 44 tracker tasks, several features were finished in code but their task still couldn't be shown done (payments "live in test mode", web pages "indexed", alerts "reach on-call phone"). Calling them done would have hidden what's waiting on accounts and money.

38. **When porting code, have the original produce reference outputs and require the port to match them exactly.**
    Why: the batch engine's ported unit tests check shapes ("score > 0", "pickup before delivery"); a parity fixture made by the TypeScript engine itself (18 scorings, 3 cycles) pins exact scores, distances and routes, including JavaScript's rounding, which Python's `round()` does differently.

39. **When a test turns a feature on, measure that it did something before comparing results.**
    Why: the first batching-on soak section looked like a clean comparison (delivery times, pay, errors), but it had offered 0 batches: the pairing window was 20 seconds, so two orders from one kitchen never overlapped. Counting batch offers caught it; the fix (#54) put cooking orders in the pool.

40. **A status label must be true of the version it's on: "Live" only for the one running now.**
    Why: rule history showed every published version as "Live", including ones replaced months ago, so an admin couldn't tell which commission was charging. Now an older version says "Replaced on <date>" or "Ended on <date>".

41. **Report the runs on the main branch, not only the PR checks.**
    Why: every PR check was green while the pipeline on `dev` failed 18 times (G1 on GitHub for 15 merges, a flaky order-code search, a Docker Hub outage). Reports now include the run link and per-job test counts for each merge commit (`tools/ci/evidence.sh`).
    NivasGo: `gh run list --workflow CI --branch main --limit 5`, then `gh run view <id>` for each job's result.

42. **"Platform revenue" isn't what the platform keeps. Take payment fees off before calling an order profitable.**
    Why: a Boise card order showed $4.60 platform revenue, but Stripe took $1.47 of the charge. Each order's split now records its payment fee (the rule version is in `rules_used`), and Finance shows contribution per order after fees, rider pay, the offers we fund and refunds. Orders from before the rule exist are estimated from today's rule, and the page says how many.

43. **Pay for the work the rider actually does: a batch's second drop-off isn't a second trip.**
    Why: batching paid every order its full base, so a two-order batch cost the platform almost what two separate trips did. That undid most of the saving, and the rider earned two bases for one pickup. Now later drop-offs pay distance + waiting + a city batch bonus. The bonus is recorded on the order when the rider accepts, so a later rule change doesn't move pay already earned. The offer card shows the batch rate before the rider accepts.

44. **Before a simulation uses one of our words, check what it means in our product.**
    Why: the soak's first try paid 15% of Boise orders by "wallet", meaning Apple Pay. In BhojanGo, "wallet" is the customer's own balance, so the orders were refused for an insufficient balance. Hyderabad's soak also assumed Boise's layout, with every kitchen reaching every home and no dish needing a choice. Both runs were stopped and rerun, not reported.

45. **Before setting a spending limit, find out what it covers.**
    Why: the brief asked for a $20 hard limit on QA. Railway's limits belong to the whole workspace, not a project, and a hard limit takes *every* workload offline. Our workspace runs other live projects that already spend about $23 a month, so a $20 cap would have stopped them mid-month. QA got per-service CPU and memory caps and sleeping frontends instead; the workspace limit stays the user's decision.

46. **`--host ::` doesn't mean "every address".**
    Why: asyncio sets `IPV6_V6ONLY` on a socket bound to `::`, so uvicorn listened on IPv6 only. Railway's health check and edge connect over IPv4 and every QA backend failed its health check, with no request in the access log. Bind to what the platform's health check uses (`0.0.0.0` on Railway), and check for the probe's request in the access log before blaming the app.

47. **Seal a secret only after you know how the tests will reach what it protects.**
    Why: a sealed Railway variable can't be read back by anyone, and project tokens can't `railway ssh`. With Postgres and Redis kept private, nothing on a workstation could reach the QA database. Seeding, migration checks, G1 and the integration suite ran in a temporary service inside the environment (`qa-runner`), which gets the secrets through Railway references and never prints them.

48. **Translate a platform's names at the boundary.**
    Why: Railway's bucket credentials say `urlStyle: virtual-host`; boto3 only knows `virtual`, `path` or `auto`. Passing it through either crashes or quietly falls back to path-style, which Railway's new buckets don't serve. `S3_ADDRESSING_STYLE` is now normalized when settings load, with a test.

49. **"Applied" isn't proof; a clean plan is.**
    Why: `railway config apply` reported the bucket as applied, but it existed only at project level. The next plan still wanted to create it, and the QA environment had no bucket until an environment patch deployed it. A volume left without a region also made the next plan propose a destructive change. After every apply, plan again until it says nothing.

50. **A config helper called "random" may not be random.**
    Why: the Railway IaC SDK's `ctx.randomString()` is a SHA-256 of the environment name and a label, so anyone with the repo can recompute it. QA's secrets were generated locally and stored sealed through the API; nothing secret is in `.railway/railway.ts`.

51. **On Windows, Python's `write_text` writes CRLF, and a shell script with CRLF fails in Linux.**
    Why: patch scripts rewrote shell scripts with `\r\n`, and the QA runner died with `set: Illegal option -`. `.gitattributes` keeps commits LF, but the runner was staged from the working tree. The staging step now strips carriage returns from `*.sh`. Shell scripts are now edited with tools that keep LF.

52. **A frontend that bakes in public URLs needs them before its first build, and a health check needs a page that answers 200 without signing in.**
    Why: web's first QA build failed on `new URL("https://")`, because its own domain didn't exist yet. Admin's health check failed on `/`, which redirects to sign-in (307). Domains are now created right after the first apply, and admin's health check is `/login`. Tests that assumed the production site URL (`https://bhojango.com` in canonical links and the sitemap) now read it from the environment.
53. **Behind a proxy, a rate limit keyed on "the client's address" is keyed on the proxy.**
    Why: on Railway QA, core_api logged every request as coming from Railway's proxies (`100.64.x.x`). The sign-in limit (10 a minute) and the OTP limit (3 a minute) were shared by every user behind each proxy node. The partner app's Maestro sign-ins started failing with nobody else using QA, and real users would have locked each other out at launch. Trusting `X-Forwarded-For` didn't help: it ends in Railway edge hops. The client is in `X-Real-IP`, which Railway's edge sets and a client can't override, so the limiter and the request log now read the header named in `CLIENT_IP_HEADER`.

54. **Infrastructure as code removes what it doesn't know about.**
    Why: a temporary `qa-runner` service, created outside `.railway/railway.ts`, showed up in the next plan as "Delete service qa-runner". Applying a one-line variable change would have deleted the runner mid-test. Read every delete line in a plan; for a quick change while a temporary service exists, set the variable directly and apply after the service is gone.

55. **A test runner's logs keep whatever you pass it.**
    Why: the Maestro flows got the QA passwords as a `-e` argument, and Maestro wrote every `-e` value into its run logs and `commands.json`, 93 files under `~/.maestro/tests`. Nothing reached git or a server, but the copies existed. `tools/railway/maestro-qa.sh` now redacts them after every run, and a scan found none left. Before handing a secret to a tool, check where that tool writes its arguments.

56. **A test's date window must be in the timezone the code uses, or wide enough for all of them.**
    Why: two integration tests built "yesterday to tomorrow" from the UTC date, but periods end at local midnight in each city, so for five and a half hours a day (Hyderabad already on the next day) the order they had just delivered fell outside and `make ci` went red.

57. **Fetch stock photos through keyless open APIs (Openverse, Wikimedia Commons), and expect their limits.**
    Why: Unsplash and Pexels put their pages behind a bot check and their APIs need an account. Openverse allows 20 searches a minute and 200 a day anonymously and returns 504 on broad queries at 20 results a page (retry with 12). Commons serves only standard thumbnail widths (500 works, 640 returns 400) and rate-limits originals with a `Retry-After` of up to 600 s, so downloads must honour it.

58. **Judge a photo at full frame, not from its thumbnail.**
    Why: two of the library's picks looked clean at 320 px but at full size had a newspaper's print under the tray and part of a person at the edge. `tools/photos/ingest.py` builds the contact sheet only after each original has been looked at whole.

59. **Never pipe a safety check into something that hides its exit status.**
    Why: `gitleaks-tree.sh | tail -1 && git push` pushed a branch while gitleaks said "leaks found: 1" (a fake test token, but it could have been real): the pipe's status is `tail`'s. Run the check on its own (or `set -o pipefail`) and test `$?` before pushing.

60. **Run `make ci`, rebases and pushes from the main checkout, not a git worktree.**
    Why: in a worktree `.git` is a file with a Windows path, so `make ci-secrets` (gitleaks scanning history inside a container) fails, and husky's generated hooks there were incomplete, so the pre-rebase hook refused every rebase. Worktrees are fine for building and testing code in parallel; integrate in the main checkout.
    NivasGo: same; commit, rebase, push and merge from the main checkout.

61. **Two `docker compose ... --build` runs at once on Windows can fail with "rename ... compose-build-metadataFile".**
    Why: `make ci`'s Railway stage failed that way while a `make dev` build ran next to it; the stage passed on its own. Rerun the stage before chasing a bug, and don't start big builds next to `make ci`.
    NivasGo: same with `pnpm dev` or `docker compose -f infra/docker-compose.yml up --build`.

62. **A page never names a place: a CI check makes sure.**
    Why: the website must work for a city launched in admin Markets with no code change (web v2). `tools/web/check_templates.py` (`make ci-web-data`) fails on any seeded city, state or country name in apps/web or the messages, comments included; legal pages describe jurisdictions generically ("the law of the country where you receive the order").
    NivasGo: no such check yet; cities and localities come from the database (`cities`, `localities`).

63. **A test that only passes on a used database is broken: CI's fresh database is the reference.**
    Why: the website e2e expected "A real Hyderabad bill" (needs a past order) and a Biryani filter (one kitchen, hidden by the 2+ rule); both held on the laptop's database full of earlier runs and failed on every fresh GitHub stack from #72 to #78.

64. **Squash merges break stacked branches: merge them with the parent's commit as the base.**
    Why: round 4's app branches were built on the foundation branch, which was squash-merged; plain `git merge` then saw 14 conflicts that weren't real. `git merge-file ours base theirs` with the foundation commit as the base resolved all of them cleanly. Prefer one branch per PR off `dev`, or merge stacked ones right after their parent.

65. **On Windows, Maestro writes `takeScreenshot` files into `~/.maestro/tests/<run>/<flow>/takeScreenshot/`, and an emulator started with host GPU can capture blank screens.**
    Why: the screenshots seemed lost and the phone emulator captured black/white frames; start emulators with `-gpu swiftshader_indirect` for screenshot runs and collect from the run folder.
    NivasGo: Maestro flows in `apps/mobile/.maestro` (tenant: log in, search, listing, schedule visit, request to book; owner: log in, accept, record rent) run on an Android emulator started with `-gpu swiftshader_indirect` on Srini's PC (not in CI since 2026-12-20: the self-hosted runner has no KVM) before merging any batch that touches `apps/mobile` (`scripts/ci/maestro-needed.sh`; when unsure it runs); the result goes in the PR. Screenshots are named `ci-…` and collected into the `ci-maestro-*` artifact. How to run one locally: `docs/runbooks/mobile-device-tests.md`.

66. **Every payment provider gets a real test-mode end-to-end run, webhook included, before a PR that touches payments merges; CI runs it whenever payments code changes.**
    Why: Stripe went live on QA with every mocked test green, and the real run found four bugs in a day: Stripe Tax rejected the delivery fee as a line item (every US quote fell back to $0 tax), a parameter Stripe refuses broke every payment, the webhook handler crashed on Stripe's real event object (no paid order was ever placed; one test payment was charged, cancelled and refunded), and Connect refused v1 account creation. A mock only answers what its author expected. `pr-checks.yml` job `stripe-e2e` runs `tools/stripe_e2e` on a throwaway Railway stack (keys stay on Railway); what a browser CAPTCHA blocks stays a manual release check in the integration guide.
    NivasGo: the Razorpay and Cashfree adapters (`apps/api/app/integrations/payments.py`). CI covers only the simulated gateway (`payments.spec.ts`); a real test-mode run is still open.

67. **Never print a secret: read logins, tokens and keys only through `tools/secrets/mask.py`, and mask every command's output that touches them.**
    Why: a one-line command that listed the QA logins file printed three admin passwords into a tool log, and they had to be rotated (`tools/secrets/rotate_password.py`). Scripts use `mask.login()` / `set_password()` and print nothing secret; command output goes through `mask.py` (pipe, or `mask.py run -- <cmd>`); `mask.py files <dir>` cleans logs. A hook (`tools/secrets/guard_secrets.py`, wired in each machine's `.claude/settings.json`) refuses any shell command that names a secrets file without masking.
    R25: where the secrets files live is set once, in `tools/secrets/config.py` (default: the "Products" folder in the DeepTrics LLC OneDrive; `BHOJANGO_SECRETS_DIR` overrides it). `mask.py` **fails closed**: if a file is missing it exits 3, names the folder and the files, and passes nothing through. Until R24 it looked in a different folder by default and, finding nothing, masked nothing without saying so.
    NivasGo: no masking tool yet. Secrets live in git-ignored `.env` files and the cloud secret store (`docs/runbooks/credentials-and-setup.md`), and the API's log scrubber redacts tokens and codes.

68. **Every money report computes from the same source as the payout, and a test checks they agree to the cent every week.**
    Why: the minimum pay top-up lived only in the payout run, so Reconciliation said delivery partners were owed $207.67 while the run paid $226.95, and the platform's revenue looked $19.28 better than it was. Reconciliation and contribution now use `payouts.week_statements` (the run's own orders and statements), the top-up is a platform cost in both, and `test_finance_invariants.py` checks, for every recent week in every country, that the run's totals equal what Reconciliation says is owed and that captured equals the sum of its parts.

69. **In production, drop or rename a column only in a release after the one whose code stops using it is live.**
    Why: a deploy runs the migration before every instance runs the new code, so instances still on the old code read a column that is gone and fail until they restart (R16 dropped `restaurants.commission_rate` in the same release that stopped using it, which was safe only on QA). Release 1: stop reading and writing the column (and give it a default or make it nullable); release 2, once release 1 is live everywhere: the migration that drops or renames it. A rename is "add the new column, write both, backfill, read the new one" across releases.

70. **Merge a PR once its CI is green, unless it drops or renames a column, writes to QA, or costs money: those wait for Srini's approval.**
    Why: Srini's standing rule from round 18. Rounds stalled on approvals for ordinary PRs, while the three risky kinds (rule 69's column changes, QA data, spend) still need a person. Say in the PR which kind it is, if any.
    NivasGo: CLAUDE.md "Merging pull requests" is stricter and wins. Changes to money, payments, privacy, auth, sessions, roles or authority access, and rewrites of migrations that ran on a shared environment, need Srini's explicit OK.

## NivasGo lessons

N1. **One test run at a time on a stack, and stopping a run means stopping everything it started.**
    Why: a stopped e2e script left its Playwright process and Next servers running. The next run shared the
    database and the Mailpit inbox with it and reported 9 failures that weren't real: missing OTP emails, an
    authenticator already added by the other run, and refused connections. `scripts/local-test.mjs` takes a
    lock, stops whatever still listens on the test ports, and resets the database and Mailpit first.

N2. **On Windows, when a tool's binary won't start (`turbo.exe`), check OneDrive and Defender before the build.**
    Why: the repo lives in a OneDrive folder, and OneDrive or Defender blocked `turbo.exe` there.

N3. **Rule 18 again: a background run gets its log checked at least every 5 minutes.**
    Why: a local e2e run waited 3 hours with nobody checking it. The seed had hung at its first step, and the
    log said so from the start.

N4. **A helper that writes on its own connection must not wait for locks (`SET LOCAL lock_timeout`).**
    Why: `seed --reset` truncates every table in one transaction, then scans uploads. The scanner's health record
    used a second connection, which waited for the seed's own lock forever. Postgres can't see that as a
    deadlock, so nothing ever failed. `app/integrations/health.py` now gives up after 2 seconds, with a test.

### From SaaradhiGo's audits (added 2026-12-03)

N5. **Ask before starting anything estimated at over 2 hours; no load tests, synthetic big datasets or simulated-user agents unless asked.**
    Why: Srini's rule from the SaaradhiGo lessons. Big runs cost hours and money: a QA load run made about 1,400 real Google Routes calls (N20).

N6. **Worktrees live under one folder outside the repo, at most two, removed with their branch when the PR merges; check `git worktree list` at the end of every run.**
    Why: two SaaradhiGo sessions wrote into one working tree and one had to be stopped mid-run; NivasGo had a stale screenshot worktree left in a temp folder.

N7. **Design freeze: a new or reworked screen is built only after its design is approved (`docs/design/APPROVED.md`).**
    Why: Srini's rule from the SaaradhiGo lessons: a screen built before its design is settled gets built twice.

N8. **Money and security code gets an independent review by a fresh agent that did not write it; it proves each finding with a throwaway test and lists what it did not cover, and that list gets a second pass.**
    Why: two such reviews found 7 High bugs every test had missed, including a rider charged twice and a free trip charged.

N9. **Never test an amount or count for truthiness (`if x`, `x or y`, `||`); compare with `None`/`null`.**
    Why: a fare of 0 read as "no fare", so the upfront fare was charged on a trip the platform had made free.

N10. **A failed or slow load is never shown as empty or zero: every panel has loading (capped at 10 s), empty, error with Try again, and loaded.**
    Why: `.catch(() => {})` left pages stuck on "…", and requests lost during a deploy showed "no vehicle".

N11. **When the token refresh is refused, sign out cleanly ("Your session ended"), and test the expired-session path.**
    Why: an expired access token plus a used refresh token gave 401 on every call and the pages hung.

N12. **Test every GET for an account in each half-finished state (no profile row, no city, not approved, no data).**
    Why: `hasattr(user, 'driver')` gave 403 on every endpoint to people who had signed up but not finished setup.

N13. **Never link to or count what a role cannot open; data a role may not see is left out of the response, never sent as 0.**
    Why: a zero is a number somebody will act on, and the dashboard linked roles to pages that refused them.

N14. **Removing personal data from a response covers every channel (REST, socket/push payloads, cached fields); a display name never falls back to a phone number or email.**
    Why: a driver's real number reached riders through an old field and the accept frame, and nameless users showed their phone as their name.

N15. **Seeds only add records, never reset or reorder existing accounts, and never satisfy a production safety check on their own.**
    Why: a reseed reset every test login's password, and a test Super Admin made the "two named Super Admins" check pass with one real one.

N16. **A test that seeds fixed unique values first checks the database is clean, and fails naming the leftover row counts.**
    Why: a broken teardown left rows behind, and later tests failed in ways that read as random.

N17. **A test-only switch that turns off a database guard (trigger, constraint) refuses to run unless the database name starts with `test_`, and the guard's own test turns it back on.**
    Why: the audit-log TRUNCATE trigger made every Postgres test error at teardown, and "passed, then errored" looked like flakiness.
    NivasGo: the append-only ledger and `audit_log` triggers.

N18. **Read the whole config before stating a fact about it, and correct a wrong claim in the record.**
    Why: "QA doesn't migrate on deploy" was reported twice from `startCommand` alone; `preDeployCommand` did migrate.

N19. **A scanner canary uses a value the scanner does not allowlist, and gates on the exit code.**
    Why: the planted key was AWS's documented example, which gitleaks allowlists, and the script printed the exit code without acting on it.

N20. **Tests, CI and load runs never call paid providers: those environments refuse a real key, and `/health` says fake or real per adapter. A missing provider says it can't do the job; it never fakes success.**
    Why: a QA load run made about 1,400 real Google Routes calls, and QA marked emails confirmed while no mail could be sent.

N21. **Bypass flags (self-approval, skip requirements) are refused in production, expire, and are switched off right after the run that needed them.**
    Why: a requirements bypass used for a load run stayed on afterwards until it was found.

N22. **After any host config change, confirm the running build is main's commit.**
    Why: setting variables made Railway rebuild from the default branch instead of `main`.
    NivasGo: the ECS task definition's image tag must equal main's commit.

N23. **Every environment, QA included, reports errors (Sentry DSN) before testers use it.**
    Why: "We couldn't load" errors on QA were reported nowhere.

N24. **Signed-in and admin pages send `X-Robots-Tag: noindex`; robots.txt alone is not enough.**
    Why: the console was excluded only by robots, and `/ops/` missed the `/ops` root.
    NivasGo: done (2026-12-04): header, meta tag and robots.txt on admin and every private web page (docs/security/headers.md).

N25. **A key committed once is rotated, not just deleted. When the code repo is public, defect write-ups, audits and test-account screenshots go in a private repo.**
    Why: keys stayed valid in public history, and the audit's own comments mapped where the access checks were weak.
    NivasGo: the repository was public until 2026-12-04 and is now private, so the security review
    (`docs/security/asvs-l2.md`) and threat model (`docs/security/threat-model.md`) stay in `docs/`. Their
    earlier versions were public: treat anything they named as weak as known to outsiders, and rotate any
    key ever committed (gitleaks scans the full history in CI).

N26. **CI fails a mobile release signed with an unexpected certificate and prints its fingerprint.**
    Why: keystore lines glued onto a generated config file gave every tester build a random key.

N27. **On a shared environment, dry-run before deleting, and the report lists every side effect left behind.**
    Why: an accidental tap raised a real SOS on QA, and test drivers were left online.

N28. **A cancelled CI job is a failure to explain, not a rerun: check the job timeout first.**
    Why: "cancelled" PR runs were a 10-minute job timeout.

N29. **When replacing an access model, test that a migrated account loses its old powers.**
    Why: a role column defaulting to `'admin'` gave a new Support Agent every capability.
    NivasGo: `role_grants` (ADR 0013).

N30. **Dependency advisories, high or critical: a runtime (production) one fails CI at once; a dev/build-only one opens
    an issue with a 14-day deadline and fails CI only after the deadline.**
    Why: a build-time `cross-spawn` advisory blocked every PR for days while the only fix was a release a few days
    old, and we take releases only once they are two weeks old, so each one needed a hand-made exception. Runtime code
    reaches residents' data and must not ship with a known hole; build tools never run in production, so they
    get two weeks, tracked in the open, and then the gate closes.
    NivasGo: `pnpm audit --prod --audit-level high` and `scripts/ci/audit-dev-deadline.mjs` (CI job "Dependency
    audit"); issues are labelled `dependency-advisory`, the deadline is the first line of the issue, and main
    closes them once the advisory is gone. Exceptions (`auditConfig.ignoreGhsas`) still need Srini's OK and an
    end date.

## How to add a lesson

Whenever a bug, stall or surprise costs more than an hour, add a rule here in the same PR as the fix.

- One short rule in bold, then one line of "Why:". Name the tool or command if there is one.
- Make it general enough to apply to all three products. Facts about one product belong in that product's README.
- If a new rule replaces an old one, edit the old one instead of adding another.
- Keep this file under two pages: merge or cut rules before it grows past that.
