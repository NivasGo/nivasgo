# A. Login screen (app + web), 2026-12-10

Before/after on the Android emulator (Pixel 6, release APK; density set so the width is 360 and about 390 dp) and on web /login at 360 and 390, English and Telugu.
App: `before/app-{360,390}-*`, `after/app-{360,390}-*` (1 default, 2 Log in tapped empty, 3 Email, 4 Email tapped empty, 5 owner mode, 6 Telugu email, 7 Telugu mobile tapped empty).
Web: `before|after/web-{360,390}-{en,te}-{1-mobile,2-email}.png` (the round "N" in web "after" shots is the Next dev-server badge).
Not reproduced: content flush against the left edge. On the emulator the old screen already had 16 dp margins; the padding is now 20 dp.
