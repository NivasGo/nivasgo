# NivasGo overnight, 4 Dec: merge queue, app parity, owner tools, Railway prep, open items

Unattended run. Follow docs/PLAYBOOK.md and CLAUDE.md (H1, H2, rule 18, design freeze, one PR per item).
CI minutes are not a concern; the repo stays public. Work in this order; if an item is blocked, label
its PR `blocked` with the reason and move on. Never sit idle: every wait has a time limit.

Merging:

- Merge yourself after all checks are green, except PRs that touch auth, money, privacy or
  authority access. Those get `needs-srini-review`.
- Exception: Srini has approved #61 and #55 (section 1). Merge them yourself when the conditions
  below are met.

Finish with one report, 15 lines max: each item, its PR, merged / waiting / blocked, and what needs
Srini.

## 1. Merge queue (approved)

**#61 (client IP):** approved after this fix. The website trusts `CF-Connecting-IP` because the load
balancer "accepts only Cloudflare". That holds on AWS, but on Railway the service's own domain is
reachable directly, so a visitor could skip Cloudflare and send a fake `CF-Connecting-IP`.

- Production/staging: Cloudflare adds a secret header through a Transform Rule
  (`X-Origin-Auth: <ORIGIN_SHARED_SECRET>`). The web and admin middleware reject (403) any request
  without the right value. Only then is `CF-Connecting-IP` read.
- Config:
  - `ORIGIN_SHARED_SECRET`, required in production/staging (production refuses to start without
    it);
  - the Cloudflare rule documented in docs/runbooks/go-live-config.md, plus Terraform for the rule.
- Without Cloudflare (dev, CI): keep using X-Forwarded-For, but take the right-most address that
  isn't our own proxy, never the first one, which a visitor can set.
- Tests:
  - no secret → 403;
  - a correct secret with `CF-Connecting-IP` → that IP;
  - a forged `CF-Connecting-IP` without the secret → ignored;
  - in dev, a visitor-set `X-Forwarded-For` does not change the key.
- Then merge.

**#55 (contact forms):** approved. Retarget it to main after #61 merges, update it, and merge
after all checks are green.

## 2. App parity with the approved web designs

The web search results, listing page and home were redesigned; the app has to match them now, not
later (SaaradhiGo's lesson was apps catching up after launch). Add these app screens to
docs/design/APPROVED.md as "follows the approved web design".

- **Home:** type tabs; search fields stacked; trust strip as 2×2; the "Available now" list with area
  tabs; "Near your college or office"; the type cards.
- **Search results:**
  - a filter chip row and a bottom sheet for more filters;
  - result cards as on the web (type · who, name, transit distance, safety pill, icon facts, price,
    beds available, updated);
  - "Distance from" using a saved place or "Use my location".
- **Listing:**
  - photo carousel; title block; key facts grid; "Choose a room" cards with Notify me;
  - safety and verification; food with today highlighted; residents' scores;
  - a sticky bottom bar (price + Request to book), which opens the cost sheet with the same
    breakdown as the web booking panel.
- **Type rule:** same as the web, mapped to the app scale (Anek only for headings; body font in
  18/16/14/13).
- **Maestro flows:** extend them to filter by type, open a listing, select a room, tap Notify me on
  a full room, and open the cost sheet. Screenshots from the emulator (H1 `ci-` prefix).

## 3. Owner tools for the new listing data

Use the existing owner console patterns; no new visual design is needed.

- **Listing editor** (web console and app):
  - property type; who can stay;
  - electricity (included / metered / fixed amount);
  - veg / non-veg; warden on site; visitor hours;
  - transit points: calculated automatically from the location, and the owner can only confirm or
    hide them.
- **Availability freshness:**
  - a one-tap "Beds are up to date" on the owner dashboard and the app Today screen;
  - an owner reminder at 5 days;
  - "Availability may be out of date" shown to tenants at 7 days;
  - the listing leaves search results at 14 days (show the owner why, and how to bring it back).
  - Tests for each step.
- **Waitlist:** owners see how many people are waiting for each room type (a count only, no names).

## 4. Railway prep (create nothing on Railway)

Reuse BhojanGo's approach:

- `.railway/railway.ts` (railway.toml is no longer read);
- infra/railway/postgis.Dockerfile, with no init script;
- migrations as a pre-deploy step;
- separate services for api, worker, web, admin and ClamAV; only web, admin and api public; secrets
  sealed;
- a `ci-railway` job that builds and runs the stack in Railway shape (rule 35).

Docs:

- docs/runbooks/railway-deploy.md: the order of first deploy, Cloudflare in front (DNS, proxy on,
  the origin secret header from section 1, WAF rules), R2 instead of MinIO, and the monthly cost
  estimate per service.
- Mark anything that needs Srini's accounts (Railway, Cloudflare, R2) as his step.

## 5. Open engineering items (queued from earlier reports)

1. **Restore drill (rule 33):** after restore, check row counts per table and run the e2e smoke flow
   against the restored database. Part of the scheduled drill.
2. **Semgrep (rule 34):** our rules plus canaries (shell=True, pickle.loads, SQL built with string
   formatting, a route without an access policy) that must be caught.
3. **Screenshots (H1):** retake every screenshot used in docs and PRs in CI with the `ci-` prefix;
   delete the unlabelled ones.
4. **docs/design/FIDELITY.md** open items, including the rent-filter placeholders cut off at laptop
   widths.
5. **App at the largest font setting:** check on the emulator (Maestro screenshots of home, search,
   listing and login); fix any clipping.
6. **"Distance from" without a map:** "Use my location" (browser or phone permission, asked only on
   tap) plus searching a place. No map pin for now.
7. **Docs, adapted from ETicketsGo:**
   - docs/FIRST_RAZORPAY_PAYMENT_RUNBOOK.md (Route, booking amount, webhook, refund; runs when
     Srini adds test keys);
   - docs/INDIA_DLT_TEMPLATE_INVENTORY.md brought fully up to date (all templates, which are new
     or changed, the variables and the category);
   - docs/INDIA_GST_BUSINESS_DECISIONS.md (invoice numbering as built, who issues rent invoices,
     platform fee off, what changes if a fee is charged).

## 6. Not tonight (needs Srini or a design first)

- Monthly statement PDF (needs design).
- Pricing model (Srini's decision).
- Owner "ID verified" line (needs an ID check process).
- Hindi translations (the switch exists; strings fall back to English).

If you finish everything above, stop and report. Don't start new features.
