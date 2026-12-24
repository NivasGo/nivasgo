# Round 2: search card, listing, home and search page on phones (demo data only)

Taken 2026-12-24 on the local stack (branch fix/components-round2). Web: Chromium at 360x640, 412x915, 768x1024 and
1366x768. App: emulator nivasgo_pixel6 at 360x640 dp, 411 dp (typical phone) and 800 dp (tablet), normal font.
Each shot was opened and checked for: price on one line, photo ratio (4:3, or 16:10 on short screens), first card
fully above the tab bar (phones), Search button on the first Home screen, nothing cut off.

| Shot                                | Check                                                                                             | Result          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- | --------------- |
| web-home-w360-en / -te              | Search button on the first screen, city in the header, Popular row fades                          | pass            |
| web-home-w412-en / -te, w768, w1366 | as above; full form                                                                               | pass            |
| web-search-w360-en                  | folded bar = heading + count, one chip row, price one line, 16:10 photo, first card fully visible | pass            |
| web-search-w360-te                  | as above (first card on this data fits; a card with more facts measured 32 px under the tab bar)  | pass (see note) |
| web-search-w412-en / -te            | first card fully visible, price one line, 4:3 photo                                               | pass            |
| web-search-w768-en / -te            | folded bar, chips in one row with a fade (Show map in the row)                                    | pass            |
| web-search-w1366-en / -te           | full bar, chips in one row with a fade                                                            | pass            |
| web-listing-w360 / w412 en, te      | photo first full width, Share + Shortlist icons on it, then name, price, rating; no breadcrumb    | pass            |
| web-listing-w768 / w1366            | breadcrumb and Share / Shortlist buttons (not a phone)                                            | pass            |
| app-home-360x640-en / -te           | Search button on the first screen (smaller headline on short phones)                              | pass            |
| app-home-411 / -800 en, te          | Search button on the first screen                                                                 | pass            |
| app-search-360x640-en               | price one line, 16:10 photo; last facts line (about one line) under the tab bar                   | FAIL            |
| app-search-360x640-te               | as above, about two lines under the tab bar                                                       | FAIL            |
| app-search-411-en / -te             | first card fully visible, price one line, 4:3 photo                                               | pass            |
| app-search-800-en / -te             | first card fully visible                                                                          | pass            |
| app-listing-*                       | photo first, Share + Shortlist icons on the photo, name, rating, price                            | pass            |

Note: at 360x640 every fact on the card is kept and the photo stays at least 16:10, so how much of the first card
fits depends on how many facts it has. The remaining failures are the app at 360x640 (one line in English, two in
Telugu) and the web in Telugu for a card with many facts.
