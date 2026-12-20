# CI runner on Srini's PC (self-hosted GitHub Actions)

Since the repository went private (2026-12-20), every workflow runs on one self-hosted runner on Srini's PC. The
Actions budget stays **$0 with stop-usage on**; there is no GitHub-hosted fallback, so CI runs only while the PC
is on and Docker Desktop is running. (GitHub announced, then postponed, a per-minute fee for self-hosted runners on
private repositories; if it returns, the $0 budget stops CI and this needs a decision.)

## What it is

`infra/ci-runner/`: two containers (`docker compose`, project `nivasgo-runner`) that share one network:

- **docker**: a private Docker daemon (`docker:29-dind`). Jobs' images, containers, volumes and build cache live
  here (volume `nivasgo-runner_docker`), never in the PC's own Docker.
- **runner**: GitHub's runner (`infra/ci-runner/Dockerfile`, Ubuntu 24.04, labels `self-hosted, nivasgo`) with
  the tools the workflows expect (git, jq, sudo, Docker CLI + compose + buildx, gh, AWS CLI, Python 3, shellcheck).
  Checkouts, the tool cache (Node, uv, Terraform) and the download caches (pnpm store, uv, Playwright's Chromium)
  live in volume `nivasgo-runner_work`.
- **`C:\Users\srini\nivasgo-runner\`** (`RUNNER_HOST_DIR`): the registration (`state/`), the runner's logs
  (`logs/`) and the weekly-prune stamp. Nothing else.

Workflows use `runs-on: [self-hosted, nivasgo]`. The Android emulator does not run here (Docker Desktop has no
KVM): it runs on this PC before merging app changes (mobile-device-tests.md). arm64 images build through QEMU.

## Limits (hooks in `infra/ci-runner/hooks/`)

| When             | What                                                                                                                                            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Before every job | The job stops with a clear message if C: has under **30 GB** free.                                                                              |
| Before every job | Weekly: prune unused Docker images, containers, volumes and build cache.                                                                        |
| Before every job | Runner over **25 GB** (Docker volume + work volume): prune Docker and the download caches; still over → job stops.                              |
| After every job  | Delete the job's checkout (test output, screenshots, reports), its containers, networks and volumes, temp files, runner logs older than 7 days. |

The 25 GB cap is enforced by these checks, not by the filesystem: Docker Desktop keeps volumes in its own disk
image. CI stores no artifacts in Actions. Release builds live only in `.local\release` (the last 3 builds; see
android-release.md).

## Use

```powershell
pnpm runner:up       # build and start; registers once (token from gh, never printed). Restarts with Docker Desktop.
pnpm runner:status   # running?, runner size, free space on C:
pnpm runner:down     # stop (registration and caches stay)
```

Logs of a job: the run's page on GitHub. The runner's own logs: `C:\Users\srini\nivasgo-runner\logs`.

## What runs

- **Pull requests**: the `changes` job decides from the PR's files (`scripts/ci/ci-needed.sh`): docs-only changes
  run only the security job; mobile-only changes skip the server jobs; Terraform validate only for
  `infra/terraform`. Workflow or CI-script changes run everything. Superseded runs are cancelled.
- **Nightly** (02:30 IST): the e2e suite only, and only if `main` changed in the last day.
- **No re-run after merge**: the PR already tested the same code. A merge to `main` deploys QA (deploy-qa.yml;
  not for docs-only merges).
- Branch protection is not available for a private repository on GitHub Free, so nothing enforces the checks:
  merge only when every check is green.

## Remove it

`pnpm runner:down`, then delete the runner in GitHub (Settings → Actions → Runners → nivasgo-pc), then
`docker volume rm nivasgo-runner_docker nivasgo-runner_work` and the folder `C:\Users\srini\nivasgo-runner\`.
