# Header at phone widths (2026-12-24)

Web home header at 320, 360 and 412px, logged out and logged in (seed account Demo Tenant), English and Telugu, on the
local stack. Each shot was checked for overlapping links and buttons in the header (measured) and by eye.

| Width | Logged out en | Logged out te | Logged in en | Logged in te |
| ----- | ------------- | ------------- | ------------ | ------------ |
| 320   | pass          | pass          | pass         | pass         |
| 360   | pass          | pass          | pass         | pass         |
| 412   | pass          | pass          | pass         | pass         |

- Under 640px the "Hi, name" chip becomes a person icon (still named "Hi, name" for screen readers); under 420px the
  logo shows the mark only. The city name stays whole in both languages.
- 320px English also scrolled sideways by 5px: the hidden Move in quick-picks panel still took width. It is now
  hidden until opened.
- App (`app-header-320-*.jpg`, 320dp): the header has no greeting; the city and language pills wrap under the logo,
  nothing overlaps.
