# Android permissions (release build)

Final list of the merged manifest of the `com.nivasgo.app` release (checked with `aapt2 dump permissions`).
Anything not listed is blocked in `apps/mobile/app.config.ts` (`BLOCKED_PERMISSIONS`) so a library cannot add it back.

| Permission                                                | Why the app needs it                                                                                                                    |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `INTERNET`                                                | Talks to the NivasGo API.                                                                                                               |
| `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`               | Shows the "you are offline" banner instead of failing silently.                                                                         |
| `CAMERA`                                                  | Owner and warden take CCTV-check and move-in photos. Android asks when the camera is first used.                                        |
| `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`          | "Places near me" and "Distance from". Asked only while the app is in use. The position stays on the phone and is never sent to NivasGo. |
| `POST_NOTIFICATIONS` (Android 13+), `VIBRATE`             | Booking, payment and visit notifications. Asked by Android the first time the app registers for notifications.                          |
| `WAKE_LOCK`, `com.google.android.c2dm.permission.RECEIVE` | Added by the notifications library to receive Firebase push messages.                                                                   |

## Removed (blocked)

Draw over other apps (`SYSTEM_ALERT_WINDOW`), read/write storage (photos go through the system picker, so no
storage permission is needed), microphone (`RECORD_AUDIO`), biometric/fingerprint, start at boot
(`RECEIVE_BOOT_COMPLETED`), install referrer, and every vendor launcher-badge permission (Samsung, HTC, Sony, Huawei,
OPPO, Vivo, and similar).

## Play Console

No sensitive permission needs a declaration form: no background location, no SMS or call log, no all-files access,
no accessibility. Location is foreground only. The Data safety answers are in `play-console-answers.md`.
