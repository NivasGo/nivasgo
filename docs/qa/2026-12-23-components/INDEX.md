# Validation shots for the search/filter/field components (demo accounts only)

Name: <before|after>-<matrix>-<screen>-<lang>. Matrix: web390/768/1366/1920 = web at that width; app360 = 360dp phone, app411 = 411dp, app480 = 480dp (large phone), app800 = 800dp tablet; suffix f13 = system font 1.3 (largest). Every after shot was opened and checked for: equal segment heights, readable labels and values, nothing cut off or overlapping, compact chips, sensible heading size. Result: all pass; notes in the last column.

Before shots: web taken from main before the change (en, 390/768/1366/1920); app from the moto-fixes run on main (360, 360f13, 411, 411f13, 800; there is no 480 before). The 768 and 1920 before request shots show the visit tab (named requestvisit).

Retaken after review (Claude Code, 2026-12-23): every app search shot and the web 390 search shots, after the results heading was made smaller (one small line with the count; on narrow phones it wraps only between phrases) and "More filters" moved to the end of the chip row.

Accepted: Telugu, logged in, web header at 1280 to 1920 still has its links close to the gutter edge (pre-existing; no horizontal scroll). Hindi shots only for home, search and listing/request at 411 (app) and 390/1366 (web).

| After shot                        | Screen                                  | Before shot                        | Result                                                                         |
| --------------------------------- | --------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------ |
| after-app360-home-en.jpg          | Home search (bar, kind chips)           | before-app360-home-en.jpg          | pass                                                                           |
| after-app360-home-te.jpg          | Home search (bar, kind chips)           | before-app360-home-te.jpg          | pass                                                                           |
| after-app360-home-top-en.jpg      | Home top (header, headline, kind chips) | -                                  | pass                                                                           |
| after-app360-home-top-te.jpg      | Home top (header, headline, kind chips) | -                                  | pass                                                                           |
| after-app360-listing-en.jpg       | Listing top                             | before-app360-listing-en.jpg       | pass                                                                           |
| after-app360-listing-te.jpg       | Listing top                             | before-app360-listing-te.jpg       | pass                                                                           |
| after-app360-request-en.jpg       | Request form fields                     | before-app360-request-en.jpg       | pass                                                                           |
| after-app360-request-te.jpg       | Request form fields                     | before-app360-request-te.jpg       | pass                                                                           |
| after-app360-search-en.jpg        | Search page top (bar, chips, heading)   | before-app360-search-en.jpg        | pass                                                                           |
| after-app360-search-te.jpg        | Search page top (bar, chips, heading)   | before-app360-search-te.jpg        | pass                                                                           |
| after-app360f13-home-en.jpg       | Home search (bar, kind chips)           | -                                  | pass                                                                           |
| after-app360f13-home-te.jpg       | Home search (bar, kind chips)           | before-app360f13-home-te.jpg       | pass                                                                           |
| after-app360f13-home-top-en.jpg   | Home top (header, headline, kind chips) | -                                  | pass                                                                           |
| after-app360f13-home-top-te.jpg   | Home top (header, headline, kind chips) | -                                  | pass                                                                           |
| after-app360f13-listing-en.jpg    | Listing top                             | -                                  | pass (sticky price line shortened with an ellipsis at largest font, as before) |
| after-app360f13-listing-te.jpg    | Listing top                             | before-app360f13-listing-te.jpg    | pass (sticky price line shortened with an ellipsis at largest font, as before) |
| after-app360f13-request-en.jpg    | Request form fields                     | -                                  | pass                                                                           |
| after-app360f13-request-te.jpg    | Request form fields                     | -                                  | pass                                                                           |
| after-app360f13-search-en.jpg     | Search page top (bar, chips, heading)   | -                                  | pass                                                                           |
| after-app360f13-search-te.jpg     | Search page top (bar, chips, heading)   | before-app360f13-search-te.jpg     | pass                                                                           |
| after-app411-home-en.jpg          | Home search (bar, kind chips)           | before-app411-home-en.jpg          | pass                                                                           |
| after-app411-home-hi.jpg          | Home search (bar, kind chips)           | -                                  | pass                                                                           |
| after-app411-home-te.jpg          | Home search (bar, kind chips)           | -                                  | pass                                                                           |
| after-app411-home-top-en.jpg      | Home top (header, headline, kind chips) | -                                  | pass                                                                           |
| after-app411-home-top-hi.jpg      | Home top (header, headline, kind chips) | -                                  | pass                                                                           |
| after-app411-home-top-te.jpg      | Home top (header, headline, kind chips) | -                                  | pass                                                                           |
| after-app411-listing-en.jpg       | Listing top                             | before-app411-listing-en.jpg       | pass                                                                           |
| after-app411-listing-hi.jpg       | Listing top                             | -                                  | pass                                                                           |
| after-app411-listing-te.jpg       | Listing top                             | -                                  | pass                                                                           |
| after-app411-request-en.jpg       | Request form fields                     | before-app411-request-en.jpg       | pass                                                                           |
| after-app411-request-hi.jpg       | Request form fields                     | -                                  | pass                                                                           |
| after-app411-request-te.jpg       | Request form fields                     | -                                  | pass                                                                           |
| after-app411-search-en.jpg        | Search page top (bar, chips, heading)   | before-app411-search-en.jpg        | pass                                                                           |
| after-app411-search-hi.jpg        | Search page top (bar, chips, heading)   | -                                  | pass                                                                           |
| after-app411-search-te.jpg        | Search page top (bar, chips, heading)   | -                                  | pass                                                                           |
| after-app411f13-home-en.jpg       | Home search (bar, kind chips)           | before-app411f13-home-en.jpg       | pass                                                                           |
| after-app411f13-home-top-en.jpg   | Home top (header, headline, kind chips) | -                                  | pass                                                                           |
| after-app411f13-listing-en.jpg    | Listing top                             | before-app411f13-listing-en.jpg    | pass                                                                           |
| after-app411f13-request-en.jpg    | Request form fields                     | -                                  | pass                                                                           |
| after-app411f13-search-en.jpg     | Search page top (bar, chips, heading)   | before-app411f13-search-en.jpg     | pass                                                                           |
| after-app480-home-en.jpg          | Home search (bar, kind chips)           | -                                  | pass                                                                           |
| after-app480-home-top-en.jpg      | Home top (header, headline, kind chips) | -                                  | pass                                                                           |
| after-app480-listing-en.jpg       | Listing top                             | -                                  | pass                                                                           |
| after-app480-request-en.jpg       | Request form fields                     | -                                  | pass                                                                           |
| after-app480-search-en.jpg        | Search page top (bar, chips, heading)   | -                                  | pass                                                                           |
| after-app800-home-en.jpg          | Home search (bar, kind chips)           | before-app800-home-en.jpg          | pass (tablet keeps the stacked card)                                           |
| after-app800-home-te.jpg          | Home search (bar, kind chips)           | before-app800-home-te.jpg          | pass (tablet keeps the stacked card)                                           |
| after-app800-home-top-en.jpg      | Home top (header, headline, kind chips) | -                                  | pass (tablet keeps the stacked card)                                           |
| after-app800-home-top-te.jpg      | Home top (header, headline, kind chips) | -                                  | pass (tablet keeps the stacked card)                                           |
| after-app800-listing-en.jpg       | Listing top                             | before-app800-listing-en.jpg       | pass                                                                           |
| after-app800-listing-te.jpg       | Listing top                             | before-app800-listing-te.jpg       | pass                                                                           |
| after-app800-request-en.jpg       | Request form fields                     | -                                  | pass                                                                           |
| after-app800-request-te.jpg       | Request form fields                     | -                                  | pass                                                                           |
| after-app800-search-en.jpg        | Search page top (bar, chips, heading)   | before-app800-search-en.jpg        | pass                                                                           |
| after-app800-search-te.jpg        | Search page top (bar, chips, heading)   | before-app800-search-te.jpg        | pass                                                                           |
| after-app800f13-home-en.jpg       | Home search (bar, kind chips)           | -                                  | pass (tablet keeps the stacked card)                                           |
| after-app800f13-home-top-en.jpg   | Home top (header, headline, kind chips) | -                                  | pass (tablet keeps the stacked card)                                           |
| after-app800f13-listing-en.jpg    | Listing top                             | -                                  | pass                                                                           |
| after-app800f13-request-en.jpg    | Request form fields                     | -                                  | pass                                                                           |
| after-app800f13-search-en.jpg     | Search page top (bar, chips, heading)   | -                                  | pass                                                                           |
| after-web1366-home-en.jpg         | Home search (bar, kind chips)           | before-web1366-home-en.jpg         | pass                                                                           |
| after-web1366-home-hi.jpg         | Home search (bar, kind chips)           | -                                  | pass                                                                           |
| after-web1366-home-te.jpg         | Home search (bar, kind chips)           | -                                  | pass                                                                           |
| after-web1366-listing-en.jpg      | Listing top                             | before-web1366-listing-en.jpg      | pass                                                                           |
| after-web1366-listing-hi.jpg      | Listing top                             | -                                  | pass                                                                           |
| after-web1366-listing-te.jpg      | Listing top                             | -                                  | pass                                                                           |
| after-web1366-request-en.jpg      | Request form fields                     | before-web1366-request-en.jpg      | pass                                                                           |
| after-web1366-request-hi.jpg      | Request form fields                     | -                                  | pass                                                                           |
| after-web1366-request-te.jpg      | Request form fields                     | -                                  | pass                                                                           |
| after-web1366-requestvisit-en.jpg | Request page, visit tab                 | -                                  | pass                                                                           |
| after-web1366-requestvisit-hi.jpg | Request page, visit tab                 | -                                  | pass                                                                           |
| after-web1366-requestvisit-te.jpg | Request page, visit tab                 | -                                  | pass                                                                           |
| after-web1366-search-en.jpg       | Search page top (bar, chips, heading)   | before-web1366-search-en.jpg       | pass                                                                           |
| after-web1366-search-hi.jpg       | Search page top (bar, chips, heading)   | -                                  | pass                                                                           |
| after-web1366-search-te.jpg       | Search page top (bar, chips, heading)   | -                                  | pass                                                                           |
| after-web1920-home-en.jpg         | Home search (bar, kind chips)           | before-web1920-home-en.jpg         | pass                                                                           |
| after-web1920-listing-en.jpg      | Listing top                             | before-web1920-listing-en.jpg      | pass                                                                           |
| after-web1920-request-en.jpg      | Request form fields                     | -                                  | pass                                                                           |
| after-web1920-requestvisit-en.jpg | Request page, visit tab                 | before-web1920-requestvisit-en.jpg | pass                                                                           |
| after-web1920-search-en.jpg       | Search page top (bar, chips, heading)   | before-web1920-search-en.jpg       | pass                                                                           |
| after-web390-home-en.jpg          | Home search (bar, kind chips)           | before-web390-home-en.jpg          | pass                                                                           |
| after-web390-home-hi.jpg          | Home search (bar, kind chips)           | -                                  | pass                                                                           |
| after-web390-home-te.jpg          | Home search (bar, kind chips)           | -                                  | pass                                                                           |
| after-web390-listing-en.jpg       | Listing top                             | before-web390-listing-en.jpg       | pass                                                                           |
| after-web390-listing-hi.jpg       | Listing top                             | -                                  | pass                                                                           |
| after-web390-listing-te.jpg       | Listing top                             | -                                  | pass                                                                           |
| after-web390-request-en.jpg       | Request form fields                     | before-web390-request-en.jpg       | pass                                                                           |
| after-web390-request-hi.jpg       | Request form fields                     | -                                  | pass                                                                           |
| after-web390-request-te.jpg       | Request form fields                     | -                                  | pass                                                                           |
| after-web390-requestvisit-en.jpg  | Request page, visit tab                 | -                                  | pass                                                                           |
| after-web390-requestvisit-hi.jpg  | Request page, visit tab                 | -                                  | pass                                                                           |
| after-web390-requestvisit-te.jpg  | Request page, visit tab                 | -                                  | pass                                                                           |
| after-web390-search-en.jpg        | Search page top (bar, chips, heading)   | before-web390-search-en.jpg        | pass                                                                           |
| after-web390-search-hi.jpg        | Search page top (bar, chips, heading)   | -                                  | pass                                                                           |
| after-web390-search-te.jpg        | Search page top (bar, chips, heading)   | -                                  | pass                                                                           |
| after-web768-home-en.jpg          | Home search (bar, kind chips)           | before-web768-home-en.jpg          | pass                                                                           |
| after-web768-listing-en.jpg       | Listing top                             | before-web768-listing-en.jpg       | pass                                                                           |
| after-web768-request-en.jpg       | Request form fields                     | -                                  | pass                                                                           |
| after-web768-requestvisit-en.jpg  | Request page, visit tab                 | before-web768-requestvisit-en.jpg  | pass                                                                           |
| after-web768-search-en.jpg        | Search page top (bar, chips, heading)   | before-web768-search-en.jpg        | pass                                                                           |
