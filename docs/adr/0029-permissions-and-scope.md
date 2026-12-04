# 0029 — Authorise by permission and scope, not role name

- Status: Proposed (needs review)
- Date: 2026-12-03
- Amends: [0013](0013-authentication-and-roles.md) (role grants stay; what a role may do moves to one table)

## Context

Every endpoint named the roles it accepted: 138 `require("owner", "warden")`-style calls built from 11
role tuples spread over the routers, plus 19 direct role-name comparisons (`user.role == "platform_admin"`,
`g.role in OPS`). The engineering playbook (rules 12 and 13) records why that is fragile. In BhojanGo, every
hole an access sweep found was a role-name check that let a role act outside its scope.

In NivasGo the scoping was already in place, because `load_property` and the other loaders answer 404 for another
operator's data. Two weaknesses remained:

- **Changes are hard to review.** Giving wardens one more action meant editing role tuples in several
  files, and nobody could answer "what can a warden do?" from one place.
- **Scope ran late.** It was checked inside each handler, after the request body had been read, so a
  test could only prove scoping feature by feature. Nothing proved it for every route.

## Decision

### Permissions, scopes and the role table

`app/permissions.py` is the only place that maps roles to what they may do.

- **Roles** (unchanged, still in `role_grants`) each have one **scope kind**:

  | Role                                        | Scope       | TOTP                        |
  | ------------------------------------------- | ----------- | --------------------------- |
  | tenant                                      | `self`      | no                          |
  | owner, warden, staff                        | `operator`  | once they add authenticator |
  | platform_admin, support, finance, moderator | `platform`  | always                      |
  | authority_user                              | `authority` | always                      |

- **Permissions** are named `area.action` (`bookings.manage`, `ledger.write`, `residents.read`,
  `compliance.verify`, `authority.approve`, …). Each role has a fixed set. A grant gives its role's
  permissions within the grant's scope:
  - `operator`: that operator's properties and everything under them;
  - `self`: the caller's own visits, bookings, reviews and data;
  - `authority`: the officer's organisation (and through it the jurisdiction, ADR 0023);
  - `platform`: everything, for platform staff (TOTP-verified).
- **The sets reproduce today's access exactly.** Every old role tuple maps to one permission held by the
  same roles. Staff keep only `properties.read` and `compliance.read`, with no personal data. The full
  table is in `app/permissions.py`, and `tests/test_permissions.py` pins it.

### How endpoints use it

- **Routes declare a permission:** `Depends(require("residents.read"))`. Role names never appear in
  `require`.
  - A route that serves any logged-in user about their own account uses `require_authenticated` and is
    listed in the sweep with its reason.
- **`require` checks scope before the handler runs.** When the path names a resource, the dependency loads
  who owns it before the body is read, and answers like today:
  - `property_id`, `stay_id`, `room_id`, `bed_id`, `booking_id`, `visit_id`, `entry_id`, `photo_id`,
    `review_id`, `challenge_id` and `grant_id`: 404 with the resource's own code (`property_not_found`,
    `request_not_found`, …), when it belongs to an operator the caller holds no grant with that
    permission for;
  - `booking_id`, `visit_id` and `review_id` for tenant permissions: 404 when they are another
    person's;
  - `request_id` for authority permissions: 404 when it is another organisation's.
  - A denied resource that exists is logged as the `operator_access_denied` or `authority_access_denied`
    security event, as before.
  - The handlers' own loaders stay as a second check.
- **Decisions inside handlers use the permission or the scope, never a role name:**
  - `user.can("residents.read", operator_id=…)`, for example whether the bed map shows first names;
  - `user.scope == "platform"`;
  - `user.org_ids` for an officer's organisations.
- **Role names remain only where a role is data:** the role being granted in `POST /v1/role-grants`, and
  the role table itself.

### The sweep (CI)

`tests/test_access_sweep.py` checks every route:

1. **No token:** 401.
2. **Wrong role:** a logged-in user whose roles lack the permission gets 403. For the platform and
   authority roles, the user has a TOTP-verified session.
3. **Another scope's resource:**
   - for each scoped path parameter, the resource of operator A (or of tenant A, or authority
     organisation A) requested by operator B, tenant B or organisation B: 404;
   - for operator routes without one, `X-Operator-Id` set to an operator the caller does not work for:
     403;
   - for `platform` permissions, the scope is the whole platform, so this check doesn't apply. That
     reason is recorded once, by scope kind.

A route that cannot get all three fails CI, unless it is listed with its reason (login, public pages, own
account). A canary plants a route that names an unknown resource parameter under an operator permission,
and the sweep must fail on it (playbook rule 34).

## Consequences

- **What a role can do is now one table to read and to review.** Changing it is a reviewed change to that
  table, with the pinning test updated.
- **Scope is checked before the body is read,** so the cross-operator sweep proves isolation for every
  route, not only the routes with a feature test.
- **Two scope checks on most routes** (the dependency, then the handler's loader), each a primary-key
  lookup.
- **No change for clients:** the same status codes, error codes and OpenAPI document. `gen:api` produces no
  diff.
- **Not covered by the sweep:** resources named in the request body (`move_in`'s `bed_id`,
  `record_payment`'s `stay_id`). The handlers' loaders keep checking them, and feature tests cover them.
