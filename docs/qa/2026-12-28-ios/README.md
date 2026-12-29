# iOS simulator screens, 28 Dec 2026

Demo accounts on the local stack (Demo Tenant, Ramesh K.), Debug dev client unless the row says Release, Xcode 26.6 on
the Intel Mac.
Findings: docs/runbooks/ios-release.md, "Checked on screen".

**Re-shot after the #297 review** (Telugu line height on iOS, Request to book ‹, chips that wrap, UPI message under the
button, Money loss, Notifications on iPhone): every `se-te-*` and `se-te-xl-*` screen, plus the rows marked "review"
below. `zoom-te-*` are the five Telugu headings enlarged: `-before` (clipped), `-after` (fixed), and `-android` (Moto,
same heading; the repo has no Android Telugu owner shots). `zoom-hi-*`: Hindi headings, after. Two-line chips got
rounded corners after the SE Telugu and Hindi largest-size shots were taken (text already wrapped, nothing cut);
`iphone17-en-r01` shows the final shape.

| Prefix                                          | Device and language                                    | What                                                                                                                                                            |
| ----------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `iphone17-en-t`                                 | iPhone 17, English                                     | Tenant screens: home, Where, Move-in calendar, Account, Reset password, search, filters, listing, Bookings & visits (request to book: `-r01`)                   |
| `iphone17-en-o`                                 | iPhone 17, English                                     | Owner screens: Today, Residents, Requests, Bed map, Money, Pending rent, Payment settings, More, Photos, photo editor                                           |
| `iphone17-en-p`                                 | iPhone 17, English                                     | Login kept after closing and reopening the app                                                                                                                  |
| `iphone17-en-e`                                 | iPhone 17, English                                     | Photo editor: after Discard or Save, leaving owner mode or logging out asks nothing                                                                             |
| `iphone17-en-swipe`                             | iPhone 17, English                                     | Edge swipe on listing, request to book, resident, Pending rent, Photos (before and after; taken before the review fixes)                                        |
| `iphone17-en-n`, `-u`                           | iPhone 17, English                                     | UPI pay with no UPI app (message, QR); Notifications: `-n02`                                                                                                    |
| `se-te-t`, `-o`, `-u`                           | iPhone SE, Telugu                                      | The same tenant, owner and UPI screens                                                                                                                          |
| `se-te-xl-s`                                    | iPhone SE, Telugu, largest accessibility text size     | Short list: home, calendar, search, filters, listing, request to book, UPI pay, Today, Pending rent, photo editor                                               |
| `iphone17-hi-s`                                 | iPhone 17, Hindi                                       | Short list                                                                                                                                                      |
| `promax-en-s`                                   | iPhone 17 Pro Max, English                             | Short list                                                                                                                                                      |
| `iphone17-en-r`, `-n02`, `-o04`, `-o06`, `-u03` | iPhone 17, English (review)                            | Request to book with ‹ and wrapped room chips, back to the listing; Notifications on iPhone; Requests decline reasons; Money loss; UPI message under the button |
| `iphone17-hi-r`, `-n02`, `-o04`, `-o06`, `-u03` | iPhone 17, Hindi (review)                              | The same, in Hindi                                                                                                                                              |
| `iphone17-hi-xl-r`, `-n02`                      | iPhone 17, Hindi, largest text size (review)           | Request to book, back to the listing, Notifications                                                                                                             |
| `zoom-`                                         | iPhone SE, Telugu; Moto (Android); iPhone 17, Hindi    | "పాస్‌వర్డ్ రీసెట్ చేయండి", "నివాసితులు", "బాకీ అద్దె", "చెల్లింపు సెట్టింగ్‌లు", "ఫోటోలు": before, after, Android                                                                       |
| `iphone17-en-qa`                                | iPhone 17, English, against https://qa.nivasgo.com/api | Public screens with no login: home, search, a listing, Account                                                                                                  |
| `iphone17-rel`, `se-rel`                        | iPhone 17 and iPhone SE, English, **Release** build    | Login kept after reopening, short tenant and owner pass, no Get alerts, UPI with no UPI app (before the review fixes)                                           |
