# iOS simulator screens, 28 Dec 2026

Demo accounts on the local stack (Demo Tenant, Ramesh K.), Debug dev client unless the row says Release, Xcode 26.6 on
the Intel Mac.
Findings: docs/runbooks/ios-release.md, "Checked on screen".

| Prefix                   | Device and language                                    | What                                                                                                                                 |
| ------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `iphone17-en-t`          | iPhone 17, English                                     | Tenant screens: home, Where, Move-in calendar, Account, Reset password, search, filters, listing, request to book, Bookings & visits |
| `iphone17-en-o`          | iPhone 17, English                                     | Owner screens: Today, Residents, Requests, Bed map, Money, Pending rent, Payment settings, More, Photos, photo editor                |
| `iphone17-en-p`          | iPhone 17, English                                     | Login kept after closing and reopening the app                                                                                       |
| `iphone17-en-e`          | iPhone 17, English                                     | Photo editor: after Discard or Save, leaving owner mode or logging out asks nothing                                                  |
| `iphone17-en-swipe`      | iPhone 17, English                                     | Edge swipe on listing, request to book, resident, Pending rent, Photos (before and after)                                            |
| `iphone17-en-n`, `-u`    | iPhone 17, English                                     | No Get alerts button; UPI pay with no UPI app (message, QR)                                                                          |
| `se-te-t`, `-o`, `-u`    | iPhone SE, Telugu                                      | The same tenant, owner and UPI screens                                                                                               |
| `se-te-xl-s`             | iPhone SE, Telugu, largest accessibility text size     | Short list: home, calendar, search, filters, listing, request to book, UPI pay, Today, Pending rent, photo editor                    |
| `iphone17-hi-s`          | iPhone 17, Hindi                                       | Short list                                                                                                                           |
| `promax-en-s`            | iPhone 17 Pro Max, English                             | Short list                                                                                                                           |
| `iphone17-en-qa`         | iPhone 17, English, against https://qa.nivasgo.com/api | Public screens with no login: home, search, a listing, Account                                                                       |
| `iphone17-rel`, `se-rel` | iPhone 17 and iPhone SE, English, **Release** build    | Login kept after reopening, short tenant and owner pass, no Get alerts, UPI with no UPI app                                          |
