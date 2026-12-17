# Admin console: day-to-day operations

The admin console runs on its own domain (`apps/admin`, :3101 locally). You sign in with phone
OTP, then TOTP, and are logged out after 30 minutes idle. Every action is audit-logged. Roles and
the reasons behind them are in [ADR 0021](../adr/0021-admin-console-and-data-rights.md).

## People and roles

- **The first platform admin.** Run
  `docker compose -f infra/docker-compose.yml run --rm api python -m scripts.bootstrap --admin --owner "Name" --phone +91… --email name@…`.
  They log in with that email: "Forgot password?" sends the link to set the first password (docs/adr/0036).
- **Every other role.** Use `POST /v1/role-grants` as a platform admin. Grant `support`, `finance`
  and `moderator` to whoever needs them; each one opens only its own sections.
- **Revoking a platform role** ends that person's sessions at once.

## Daily queues (Overview)

| Queue                    | Who             | What to do                                                                                                                            |
| ------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Documents to verify      | platform_admin  | Open the document (private link, 5 min). Compare the number, dates and address. Verify, or reject with a reason the owner can act on. |
| Photos / Reviews         | moderator       | Approve or reject with a reason. Reviews reported by owners: keep, or remove with a reason.                                           |
| Open disputes            | support         | Read the booking. Contact the owner if needed. Resolve with what was done; the tenant gets it by SMS and sees it on their booking.    |
| Cancel a booking         | support/finance | Support cancels unpaid bookings. If the booking amount is paid (a refund follows), finance or an admin cancels it.                    |
| Erasure requests         | support → admin | See below. Answer within 30 days; overdue ones are counted separately.                                                                |
| Payments stuck / refunds | finance         | Press "Run reconciliation now". If a refund stays failed, refund in the gateway dashboard; its refund webhook records it here.        |
| Integration failures     | platform_admin  | Integrations page: last failure code per service. Send yourself a test after fixing configuration.                                    |

## Erasure requests (DPDP)

1. In **Users & data requests**, open the request. If it shows "Cannot erase yet", resolve that
   first:
   - an open visit or booking: the tenant cancels it, or support cancels the booking;
   - an owner or staff role: revoke it;
   - a payment in progress: wait for it to finish.
2. Press **Erase now**. The person gets the outcome message. Their name, phone, email, review text
   and the details they shared with owners are removed.
3. Payment records, the audit log and the PG's resident register stay, as the law requires. The
   outcome message says so. An owner's UPI ID and UPI name are payment records too. They stay for 8 years
   after the UPI ID stopped being used (period awaiting CA confirmation). Then the retention job removes the
   UPI name, masks the UPI ID to `******` + last 4 + `@handle` and logs it (ADR 0034).
   No one removes it by hand: the database allows only that job.
4. To reject a request (for example, you cannot confirm who sent a request that came by email),
   give the reason. The requester sees it.

A request that arrives by email or letter:

1. Support finds the person by exact phone number and confirms who sent the request (for example,
   call back the registered phone).
2. Support uses **Record a data request made outside the app**, saying how the identity was
   confirmed.
3. A platform admin opens it under **Data requests** and uses **Download their data** (an export
   request then closes) or **Erase now**. Send the file through a channel the person confirms.

There is no other way to download someone else's data.

## Incidents: feature switches

Switching off `bookings.requests`, `reviews.writing` or `payments.online` pauses that feature for
everyone at once. The apps explain it is paused. Give the reason (it goes in the audit log). Switch
it back on once fixed.

## Suspending a listing

Use **Listings → Suspend** for fake photos, a serious safety complaint, or a listing that does not
match the PG. The owner is told why and cannot list it again until a moderator reinstates it.
Existing bookings and residents are not affected. After reinstating, the owner publishes again.
