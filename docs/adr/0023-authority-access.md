# 0023 — Authority access: jurisdiction views, approved requests, watermarked exports, transparency

**Status:** Proposed (2026-12-02), phase 9 PR `feature/phase-9-authority`, labelled `needs-srini-review`
(authority access, personal data).

## Context

Police and municipal officials need to know which hostels in their area are compliant (police
registration, fire NOC, CCTV). Sometimes they also need resident details: a missing person, an
investigation, a safety inspection.

Telangana and Andhra Pradesh police already expect hostels to keep a register. Without a controlled
route, officers phone owners and owners hand over whole registers by WhatsApp. That has no legal
reference, no limit and no record.

The DPDP Act allows disclosure to the State for lawful purposes, but we must disclose no more than the
purpose needs, keep a record and be able to show it. The design screen is
`docs/design/screens/admin/Authority.dc.html`.

## Decision

**Who.** An officer is a user with an `authority_user` grant for one organisation (`authority_orgs`:
police, municipal or other). Platform admins create organisations and give officers the role through
`POST /role-grants`. Like platform roles, `authority_user` needs TOTP in the session and has a
30-minute idle timeout. Officers use the admin console, which shows them only the authority portal
(authority-navy chrome) and nothing else.

**Officer onboarding.**

- The officer signs in first and verifies an email on a government domain. The list is
  `AUTHORITY_EMAIL_DOMAINS` (default `gov.in,nic.in`), matched as a suffix of the domain, so `gov.in`
  covers `tspolice.gov.in` but not `notgov.in`. Granting `authority_user` to anyone else is refused
  (422 `authority_email_not_government`); the grant never creates an account for an officer.
- The grant needs a note on how the officer was verified (5–300 characters, e.g. "letter from SHO,
  ref …"), stored on the grant (`role_grants.verification_note`, a database CHECK).
- Creating an organisation or granting `authority_user` emails every other active platform admin and is
  audited (`authority.org_create`, `authority.officer_grant`), so no one sets up police access alone.
- The database refuses a person holding `authority_user` together with any platform role
  (platform_admin, support, finance, moderator), in either order, and an `authority_user` grant without a
  verified email.
- An officer cannot change their email to one outside `AUTHORITY_EMAIL_DOMAINS` (409
  `authority_email_required`: "Ask a NivasGo admin to change your official email"). It is checked when the
  code is requested and again when it is entered, since the role may be given in between. (Added in #15.)

**Jurisdiction = localities.** An organisation covers a set of localities (`authority_jurisdictions`);
a hostel is in it when its locality is (`authority_properties` view). Every authority query joins that
view, so a hostel outside it, or another organisation's request, is a 404. A database trigger also
refuses a request naming a hostel outside the jurisdiction.

- Not polygons: police station boundaries are not published as data, and a locality list is easy to
  check and audit. A boundary column can be added later.

**Compliance views (no request needed, no resident data).** Officers see, for each hostel in their
jurisdiction:

- name, locality, address, type;
- the operator's business name and registered business phone;
- police registration and fire NOC status (with expiry);
- the last CCTV check (working/total, date, overdue after 7 days);
- the Safe Stay badge, and beds occupied as a total.

Never names, phones or anything else about residents. Each view is audited. The list can be exported as
a watermarked PDF.

**Resident data only through a request.**

- **The request.** A purpose (missing person inquiry, active investigation, safety inspection), a legal
  reference (5–300 characters: FIR, notice or case number and the provision) and a scope.
  - **One hostel register:** the hostel's current residents.
  - **One named person:** the full name (spacing and case ignored), optionally the mobile, optionally
    one hostel. It matches stays in the jurisdiction that are current or ended within the last 12
    months (current stays only for a safety inspection).
- **One named person means one resident.** Rows are shown only when the request matches exactly one
  distinct resident (`residents.id`; several stays of that person are fine).
  - With more than one, the officer gets 409 `too_many_matches` with only the number of people and of
    hostels, nothing else, and no disclosure rows are written. They narrow it with a **new** request
    that adds the mobile or the hostel and references the first (`follows_request_id`, same
    organisation only, a trigger); it needs two approvals like any other.
  - With none, the officer is told so; the read is still audited.
  - Approvers see the current match count (numbers only) on waiting and open requests before approving.
  - A trigger refuses disclosure rows for a second resident under a one-person request.
- **Fields follow the purpose.** A safety inspection shows name, gender, room, bed, move-in date and
  police verification status: never phone, permanent address, ID type, masked ID, occupation, employer
  or emergency contacts. Missing person and investigation requests keep the full set. The same rule
  applies to the screen, the PDF export and the disclosure record (`authority_disclosures.fields`); the
  list is in the database (`authority_fields_for()`) and a trigger refuses a disclosure with more fields
  than the purpose allows.
- **Access.** 24 or 72 hours, read-only. Numbered `REQ-<n>`; never edited or deleted (database
  triggers).
- **Two-person approval.** Two different NivasGo platform admins must approve, and the requester never
  can. This is enforced in the database:
  - an `AFTER INSERT` trigger on `authority_request_approvals` checks the approver is an active
    platform_admin and not the requester;
  - the second approval opens the window (`approved_at`, `access_expires_at = approved_at + hours`);
  - a status trigger refuses `approved` with fewer than two distinct approvals;
  - approvals are append-only.
- **Reject and revoke.** Either admin can reject a waiting request, or end an open window early
  (revoke). Both need a reason, which the officer sees. Undecided requests expire after 7 days. The
  worker marks windows that ended as expired, but reads check the time themselves.
- **Disclosure.** While the window is open the officer sees the rows. Each stay shown is recorded once
  per request (`authority_disclosures`). Every read is audited with the request and the hostels it
  touched.
- **Owner notice.** The first time a hostel's residents are shown under a request, its owners get SMS,
  WhatsApp and email: "{org} viewed resident details for {property} under request {reference}". The
  officer can tick "keep confidential" with a reason (for example, tipping off the hostel could put
  someone at risk). The reason is visible to the approvers and counted in the transparency report.
- **The resident is not notified.** Telling the person concerned could defeat a lawful investigation.
  Whether, and when, residents should be told is **to confirm with counsel**.
- **Limits.** Requests: 20 per officer per day. Resident views: 120 an hour. Exports: 20 an hour.

**Watermarked exports.** A PDF (English or Telugu) of the compliance list, or of an open request's
residents.

- **The watermark.** It names the organisation, `REQ-<n>`, the officer, the time, an export id and
  "Confidential: do not share". It is printed diagonally across every page, under the title and in
  the footer.
- **The record.** Each export is stored in `authority_exports` with its sha256, so a copy found
  elsewhere can be traced to one officer and one moment. The response carries `X-Export-Id` and is
  never cached.

**Monthly transparency report.** On the 1st the worker freezes the month before into
`transparency_reports` (append-only).

- **What it counts:**
  - requests received, by purpose, scope and kind of authority;
  - requests approved, not approved, revoked and expired undecided;
  - confidential requests;
  - the median hours to approval;
  - distinct people whose details were shown, and the hostels concerned;
  - exports, by kind;
  - how many authorities asked.
- **Where.** Public at `GET /v1/transparency-reports` and on the web at `/transparency`, linked from
  the footer.
- **Never in it:** names, legal references or organisations.

## Consequences

- **Liability.** NivasGo becomes the channel for police requests in its cities. Two people on our
  side must be reachable to approve (the overview shows the waiting count). An urgent missing-person
  case still waits for two approvals; 24-hour access exists for that.
- **To confirm with counsel before launch:**
  - the legal references we accept (BNSS s.94 / s.179, state hostel rules);
  - whether to notify residents, and when;
  - the retention of disclosure records.
- **Register column order** still follows ADR 0018 (to check against the local police station's Form
  A).
- **Template to register:** `authority.access_notice` (DLT + WhatsApp, en/te; email via SES).
- **Not built:**
  - officer self-registration (organisations and officers are set up by us after we verify the
    station);
  - polygon jurisdictions;
  - API access for police systems (the portal only).
