# Phone pass, 2026-12-11: moto g31 (Android 12, 1080x2400)

App: release APK, preview variant, from this PR's `phone-apk.yml` run 48872761263 (commit 0db793c =
main 27956c1 + the workflow file only). Local stack from main 27956c1; API and photos over `adb reverse`.
Login: owner-only account +919000010001 with password, via `scripts/phone.mjs` (`type-password` into the
focused password field, `login-done`); `shot` refused a screenshot while the login was pending.

| Shot                                       | What it shows                                                                                   |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| 01-en-home                                 | Home (signed out)                                                                               |
| 02-en-sign-in-owner                        | Log in: Mobile + Password, "Use a code instead", Sign up                                        |
| 03-en-account-owner, 07-te-account         | Signed in as the owner-only account (en, te)                                                    |
| 04-en-…, 08-te-owner-only-bookings-empty   | #185: Bookings & visits empty state, no error (en, te)                                          |
| 05-en-404-listing, 09-te-404-listing       | 404: "This listing is not available." / Telugu, not "Something went wrong"                      |
| 06-en-403-…, 10-te-403-request-to-book     | 403 (owner-only account requests a booking): "This account does not have access here." / Telugu |
| 11-te-shortlist-empty, 12-te-shortlist-one | Shortlist empty state, then one shortlisted listing                                             |
| 13-en-owner-photos, 14-en-photo-editor     | Owner Photos list and the photo editor                                                          |

Not reached on screen: the generic `error.not_found` text (owner move-out for a missing stay); owner screens
can't be opened by link, so that path stays covered by the i18n test only.

Seen, not fixed here:

- Move-in date chips stay in English in Telugu mode ("Sat, 19 Dec"), shot 10.
- 403 on Request to book gives no reason; an owner-only account could be told it needs to book as a tenant.
- Photo editor on the local data shows "Photo 1 of 30" while Photos says the listing has the 20-photo maximum,
  and leftover test-pattern photos and a saved 180° edit from earlier local test runs.
