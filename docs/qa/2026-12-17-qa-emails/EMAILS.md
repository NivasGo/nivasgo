# QA emails: exact subject + body (en + te)

Rendered from `app/notifications/catalog.py` with sample values; links masked (`XXXXXXXX`).

## 01-verify-email · `account.verify_email` · en

**Subject:** Verify your email for NivasGo

```text
Verify this email for your NivasGo account: enter XXXXXX (valid 10 minutes) or open https://qa.nivasgo.com/…/XXXXXXXX (valid 24 hours). If you did not sign up to NivasGo or add this email, do not open the link; ignore this email.
```

## 01-verify-email · `account.verify_email` · te

**Subject:** NivasGo కోసం మీ ఇమెయిల్‌ను ధృవీకరించండి

```text
మీ NivasGo ఖాతా కోసం ఈ ఇమెయిల్‌ను ధృవీకరించండి: XXXXXX నమోదు చేయండి (10 నిమిషాలు చెల్లుతుంది) లేదా https://qa.nivasgo.com/…/XXXXXXXX తెరవండి (24 గంటలు చెల్లుతుంది). మీరు NivasGoలో సైన్ అప్ చేయకపోతే లేదా ఈ ఇమెయిల్‌ను జోడించకపోతే, లింక్ తెరవకండి; ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు.
```

## 02-password-reset · `account.password_reset` · en

**Subject:** Reset your NivasGo password

```text
Reset your NivasGo password: https://qa.nivasgo.com/…/XXXXXXXX (valid 30 minutes, once). If you did not ask for it, ignore this email; your password stays the same.
```

## 02-password-reset · `account.password_reset` · te

**Subject:** మీ NivasGo పాస్‌వర్డ్ రీసెట్ చేయండి

```text
మీ NivasGo పాస్‌వర్డ్ రీసెట్ చేయండి: https://qa.nivasgo.com/…/XXXXXXXX (30 నిమిషాలు, ఒక్కసారి చెల్లుతుంది). మీరు అడగకపోతే ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు; మీ పాస్‌వర్డ్ మారదు.
```

## 03-visit-requested · `visit.requested` · en

**Subject:** NivasGo: New visit request

```text
NivasGo: Srinivas wants to visit Sri Sai Girls PG on Sat, 20 Dec, 6:00 PM. Confirm or suggest another time in the NivasGo app.
```

## 03-visit-requested · `visit.requested` · te

**Subject:** NivasGo: కొత్త సందర్శన అభ్యర్థన

```text
NivasGo: Srinivas Sat, 20 Dec, 6:00 PMన Sri Sai Girls PGను చూడాలనుకుంటున్నారు. NivasGo యాప్‌లో నిర్ధారించండి లేదా వేరే సమయం సూచించండి.
```

## 04-visit-confirmed · `visit.confirmed` · en

**Subject:** NivasGo: Your visit is confirmed

```text
NivasGo: Your visit to Sri Sai Girls PG is confirmed for Sat, 20 Dec, 6:00 PM. Address: Plot 12, Road 3, Madhapur (demo). Phone: +91 90000 00102. Details: https://qa.nivasgo.com/…/XXXXXXXX
```

## 04-visit-confirmed · `visit.confirmed` · te

**Subject:** NivasGo: మీ సందర్శన నిర్ధారించబడింది

```text
NivasGo: Sri Sai Girls PG సందర్శన Sat, 20 Dec, 6:00 PMకి నిర్ధారించబడింది. చిరునామా: Plot 12, Road 3, Madhapur (demo). ఫోన్: +91 90000 00102. వివరాలు: https://qa.nivasgo.com/…/XXXXXXXX
```

## 05-booking-requested · `booking.requested` · en

**Subject:** NivasGo: New request to book

```text
NivasGo: Srinivas sent a request to book Sri Sai Girls PG: Room 101, move-in Thu, 1 Jan. Accept or decline in NivasGo.
```

## 05-booking-requested · `booking.requested` · te

**Subject:** NivasGo: కొత్త బుకింగ్ అభ్యర్థన

```text
NivasGo: Sri Sai Girls PGలో బుక్ చేయడానికి Srinivas అభ్యర్థన పంపారు: Room 101, చేరిక Thu, 1 Jan. NivasGoలో అంగీకరించండి లేదా తిరస్కరించండి.
```

## 06-booking-accepted · `booking.accepted` · en

**Subject:** NivasGo: Payment due: your bed is held

```text
NivasGo: Sri Sai Girls PG accepted your request and is holding a bed. Pay the ₹9,000 booking amount by Sat, 20 Dec, 6:00 PM to confirm. Details: https://qa.nivasgo.com/…/XXXXXXXX
```

## 06-booking-accepted · `booking.accepted` · te

**Subject:** NivasGo: చెల్లింపు బాకీ: మీ బెడ్ ఉంచబడింది

```text
NivasGo: Sri Sai Girls PG మీ అభ్యర్థనను అంగీకరించి బెడ్ ఉంచారు. నిర్ధారించడానికి Sat, 20 Dec, 6:00 PM లోపు ₹9,000 బుకింగ్ మొత్తం చెల్లించండి. వివరాలు: https://qa.nivasgo.com/…/XXXXXXXX
```

## 07-rent-due · `rent.due` · en

**Subject:** NivasGo: Rent due on Thu, 1 Jan

```text
Hi Srinivas,

Your rent of ₹9,000 at Sri Sai Girls PG is due on Thu, 1 Jan.

Please pay the owner by UPI or cash, or in the NivasGo app. If you have already paid, you can ignore this email.
```

## 07-rent-due · `rent.due` · te

**Subject:** NivasGo: అద్దె చెల్లించాల్సిన తేదీ Thu, 1 Jan

```text
నమస్తే Srinivas,

Sri Sai Girls PGలో మీ అద్దె ₹9,000. చెల్లించాల్సిన తేదీ: Thu, 1 Jan.

దయచేసి యజమానికి UPI లేదా నగదుతో, లేదా NivasGo యాప్‌లో చెల్లించండి. ఇప్పటికే చెల్లించి ఉంటే ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు.
```

## 08-payment-received-receipt · `payment.receipt` · en

**Subject:** NivasGo: Payment received, receipt RCT/2026-27/00001

```text
₹9,000 was received for Sri Sai Girls PG.

Receipt number: RCT/2026-27/00001

Thank you for paying on NivasGo.
```

## 08-payment-received-receipt · `payment.receipt` · te

**Subject:** NivasGo: చెల్లింపు అందింది, రసీదు RCT/2026-27/00001

```text
Sri Sai Girls PG కోసం ₹9,000 అందింది.

రసీదు సంఖ్య: RCT/2026-27/00001

NivasGoలో చెల్లించినందుకు ధన్యవాదాలు.
```
