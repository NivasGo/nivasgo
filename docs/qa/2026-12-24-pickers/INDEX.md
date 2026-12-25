# Custom pickers (2026-12-24)

Seed demo data only, logged out. Web: local stack, each control opened on the home search at 390 (phone: bottom
sheet), 768 (tablet: popover) and 1366 (laptop: popover), English and Telugu. App: Android emulator (Pixel 6),
preview build of this branch.

| Control                | Web shots                            | Checked                                                                                                  |
| ---------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Who's staying (Select) | `web-who-{390,768,1366}-{en,te}.jpg` | chosen row tinted with a check; ArrowDown + Enter picks "Women"; Esc returns focus                       |
| Move in (calendar)     | `web-movein-*`                       | past days disabled (24 of 31 in Dec), today ringed, quick picks inside; field then reads "Wed, 30 Dec"   |
| Budget                 | `web-budget-*`                       | range chips + custom Min ₹ / Max ₹; min ≥ max refused with a reason                                      |
| City (header)          | `web-city-*`                         | Hyderabad, Vijayawada, Visakhapatnam choosable; a city with no places reads "Coming soon", not choosable |
| Focus ring             | `web-focus-*`                        | Tab onto Budget: rounded ring in the focus colour, none on a click                                       |

No sideways scroll at any size (scrollWidth = viewport). App: `app-{en,te}-{city,who,budget,sort}.png`,
`app-en-{calendar,movein}.png` (tinted check rows, segmented Who on home, budget chips, calendar sheet, Coming soon
city: a 0-listing city was added to the local DB for this shot; the seed has none). The calendar shot predates the
fix that shows no day chosen while "Any time" is selected.
