# QA emails: exact subject + body (en + te)

Rendered with the worker's own steps (`notify` → `drain` → layout) from `app/notifications/catalog.py`, sample values; links and references masked (`XXXXXXXX`). The HTML files are the same email as it shows in a mail app.

## 01-verify-email · `account.verify_email` · en

**Subject:** Verify your email for NivasGo

```text
Hi Srinivas,

Please confirm that this is your email address for NivasGo.

The button works once, for 24 hours. If you didn't sign up to NivasGo, ignore this email.

Verify email: https://qa.nivasgo.com/…/XXXXXXXX

--
You got this email because of your NivasGo account or a request you made on NivasGo. Replies to this address are not read.
Need help? Contact us: https://qa.nivasgo.com/contact
```

## 01-verify-email · `account.verify_email` · te

**Subject:** NivasGo కోసం మీ ఇమెయిల్‌ను ధృవీకరించండి

```text
నమస్తే Srinivas,

ఇది NivasGo కోసం మీ ఇమెయిల్ చిరునామా అని నిర్ధారించండి.

ఈ బటన్ 24 గంటల పాటు, ఒక్కసారి మాత్రమే పనిచేస్తుంది. మీరు NivasGoలో సైన్ అప్ చేయకపోతే, ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు.

ఇమెయిల్ ధృవీకరించండి: https://qa.nivasgo.com/…/XXXXXXXX

--
మీ NivasGo ఖాతా లేదా NivasGoలో మీరు చేసిన అభ్యర్థన వల్ల ఈ ఇమెయిల్ వచ్చింది. ఈ చిరునామాకు జవాబులు చేరవు.
సహాయం కావాలా? మమ్మల్ని సంప్రదించండి: https://qa.nivasgo.com/contact
```

## 02-password-reset · `account.password_reset` · en

**Subject:** Reset your NivasGo password

```text
Hi Srinivas,

We got a request to reset your NivasGo password.

The button works once, for 30 minutes. If you didn't ask for this, ignore this email; your password stays the same.

Reset password: https://qa.nivasgo.com/…/XXXXXXXX

--
You got this email because of your NivasGo account or a request you made on NivasGo. Replies to this address are not read.
Need help? Contact us: https://qa.nivasgo.com/contact
```

## 02-password-reset · `account.password_reset` · te

**Subject:** మీ NivasGo పాస్‌వర్డ్ రీసెట్ చేయండి

```text
నమస్తే Srinivas,

మీ NivasGo పాస్‌వర్డ్ రీసెట్ చేయమని మాకు అభ్యర్థన వచ్చింది.

ఈ బటన్ 30 నిమిషాల పాటు, ఒక్కసారి మాత్రమే పనిచేస్తుంది. మీరు అడగకపోతే ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు; మీ పాస్‌వర్డ్ మారదు.

పాస్‌వర్డ్ రీసెట్ చేయండి: https://qa.nivasgo.com/…/XXXXXXXX

--
మీ NivasGo ఖాతా లేదా NivasGoలో మీరు చేసిన అభ్యర్థన వల్ల ఈ ఇమెయిల్ వచ్చింది. ఈ చిరునామాకు జవాబులు చేరవు.
సహాయం కావాలా? మమ్మల్ని సంప్రదించండి: https://qa.nivasgo.com/contact
```

## 03-visit-requested · `visit.requested` · en

**Subject:** New visit request

```text
Hi Srinivas,

Priya wants to visit Sri Sai Girls PG.

When: Sun, 20 Dec, 6:00 PM

Confirm the time or suggest another one in NivasGo.

See the request: https://qa.nivasgo.com/…/XXXXXXXX

--
You got this email because of your NivasGo account or a request you made on NivasGo. Replies to this address are not read.
Need help? Contact us: https://qa.nivasgo.com/contact
```

## 03-visit-requested · `visit.requested` · te

**Subject:** కొత్త సందర్శన అభ్యర్థన

```text
నమస్తే Srinivas,

Priya Sri Sai Girls PG చూడాలనుకుంటున్నారు.

సమయం: 20 డిసెం, ఆది, 6:00 PM

NivasGoలో సమయాన్ని నిర్ధారించండి లేదా వేరే సమయం సూచించండి.

అభ్యర్థన చూడండి: https://qa.nivasgo.com/…/XXXXXXXX

--
మీ NivasGo ఖాతా లేదా NivasGoలో మీరు చేసిన అభ్యర్థన వల్ల ఈ ఇమెయిల్ వచ్చింది. ఈ చిరునామాకు జవాబులు చేరవు.
సహాయం కావాలా? మమ్మల్ని సంప్రదించండి: https://qa.nivasgo.com/contact
```

## 04-visit-confirmed · `visit.confirmed` · en

**Subject:** Your visit is confirmed

```text
Hi Priya,

Your visit to Sri Sai Girls PG is confirmed.

When: Sun, 20 Dec, 6:00 PM
Address: Plot 12, Road 3, Madhapur (demo)
Phone: +91 90000 00102

See visit details: https://qa.nivasgo.com/…/XXXXXXXX

--
You got this email because of your NivasGo account or a request you made on NivasGo. Replies to this address are not read.
Need help? Contact us: https://qa.nivasgo.com/contact
```

## 04-visit-confirmed · `visit.confirmed` · te

**Subject:** మీ సందర్శన నిర్ధారించబడింది

```text
నమస్తే Priya,

Sri Sai Girls PG సందర్శన నిర్ధారించబడింది.

సమయం: 20 డిసెం, ఆది, 6:00 PM
చిరునామా: Plot 12, Road 3, Madhapur (demo)
ఫోన్: +91 90000 00102

సందర్శన వివరాలు చూడండి: https://qa.nivasgo.com/…/XXXXXXXX

--
మీ NivasGo ఖాతా లేదా NivasGoలో మీరు చేసిన అభ్యర్థన వల్ల ఈ ఇమెయిల్ వచ్చింది. ఈ చిరునామాకు జవాబులు చేరవు.
సహాయం కావాలా? మమ్మల్ని సంప్రదించండి: https://qa.nivasgo.com/contact
```

## 05-booking-requested · `booking.requested` · en

**Subject:** New request to book

```text
Hi Srinivas,

Priya sent a request to book Sri Sai Girls PG.

Room: Room 101
Move-in: Fri, 1 Jan

Accept or decline it in NivasGo.

Accept: https://qa.nivasgo.com/…/XXXXXXXX
Decline: https://qa.nivasgo.com/…/XXXXXXXX

--
You got this email because of your NivasGo account or a request you made on NivasGo. Replies to this address are not read.
Need help? Contact us: https://qa.nivasgo.com/contact
```

## 05-booking-requested · `booking.requested` · te

**Subject:** కొత్త బుకింగ్ అభ్యర్థన

```text
నమస్తే Srinivas,

Sri Sai Girls PGలో బుక్ చేయడానికి Priya అభ్యర్థన పంపారు.

గది: Room 101
చేరిక: 1 జన, శుక్ర

NivasGoలో అంగీకరించండి లేదా తిరస్కరించండి.

అంగీకరించండి: https://qa.nivasgo.com/…/XXXXXXXX
తిరస్కరించండి: https://qa.nivasgo.com/…/XXXXXXXX

--
మీ NivasGo ఖాతా లేదా NivasGoలో మీరు చేసిన అభ్యర్థన వల్ల ఈ ఇమెయిల్ వచ్చింది. ఈ చిరునామాకు జవాబులు చేరవు.
సహాయం కావాలా? మమ్మల్ని సంప్రదించండి: https://qa.nivasgo.com/contact
```

## 06-booking-accepted · `booking.accepted` · en

**Subject:** Payment due: your bed is held

```text
Hi Priya,

Sri Sai Girls PG accepted your request to book and is holding a bed for you.

Booking amount: ₹9,000
Pay by: Sun, 20 Dec, 6:00 PM

Pay the booking amount by then to confirm your bed.

Pay booking amount: https://qa.nivasgo.com/…/XXXXXXXX

--
You got this email because of your NivasGo account or a request you made on NivasGo. Replies to this address are not read.
Need help? Contact us: https://qa.nivasgo.com/contact
```

## 06-booking-accepted · `booking.accepted` · te

**Subject:** చెల్లింపు బాకీ: మీ బెడ్ ఉంచబడింది

```text
నమస్తే Priya,

Sri Sai Girls PG మీ బుకింగ్ అభ్యర్థనను అంగీకరించి మీ కోసం బెడ్ ఉంచారు.

బుకింగ్ మొత్తం: ₹9,000
చెల్లించాల్సిన గడువు: 20 డిసెం, ఆది, 6:00 PM

మీ బెడ్ నిర్ధారించడానికి ఆ లోపు బుకింగ్ మొత్తం చెల్లించండి.

బుకింగ్ మొత్తం చెల్లించండి: https://qa.nivasgo.com/…/XXXXXXXX

--
మీ NivasGo ఖాతా లేదా NivasGoలో మీరు చేసిన అభ్యర్థన వల్ల ఈ ఇమెయిల్ వచ్చింది. ఈ చిరునామాకు జవాబులు చేరవు.
సహాయం కావాలా? మమ్మల్ని సంప్రదించండి: https://qa.nivasgo.com/contact
```

## 07-rent-due · `rent.due` · en

**Subject:** Rent due on Fri, 1 Jan

```text
Hi Priya,

Your rent of ₹9,000 at Sri Sai Girls PG is due on Fri, 1 Jan.

Rent period: Fri, 1 Jan – Sun, 31 Jan

Pay with the button below, or pay the owner directly. If you have already paid, ignore this email.

Pay rent: https://qa.nivasgo.com/…/XXXXXXXX

--
You got this email because of your NivasGo account or a request you made on NivasGo. Replies to this address are not read.
Need help? Contact us: https://qa.nivasgo.com/contact
```

## 07-rent-due · `rent.due` · te

**Subject:** అద్దె చెల్లించాల్సిన తేదీ 1 జన, శుక్ర

```text
నమస్తే Priya,

Sri Sai Girls PGలో మీ అద్దె ₹9,000. చెల్లించాల్సిన తేదీ: 1 జన, శుక్ర.

అద్దె కాలం: 1 జన, శుక్ర – 31 జన, ఆది

కింది బటన్‌తో చెల్లించండి, లేదా యజమానికి నేరుగా చెల్లించండి. ఇప్పటికే చెల్లించి ఉంటే ఈ ఇమెయిల్‌ను పట్టించుకోవద్దు.

అద్దె చెల్లించండి: https://qa.nivasgo.com/…/XXXXXXXX

--
మీ NivasGo ఖాతా లేదా NivasGoలో మీరు చేసిన అభ్యర్థన వల్ల ఈ ఇమెయిల్ వచ్చింది. ఈ చిరునామాకు జవాబులు చేరవు.
సహాయం కావాలా? మమ్మల్ని సంప్రదించండి: https://qa.nivasgo.com/contact
```

## 08-payment-received-receipt · `payment.receipt` · en

**Subject:** Payment received: receipt RCT/2026-27/00001

```text
Hi Priya,

We have received your payment of ₹9,000. Thank you.

Date paid: 1 Jan 2027
Paid by: Priya Reddy
Paid to: Sri Sai Hostels (Sri Sai Girls PG)
For: Rent for January 2027
Method: UPI
Reference: PY-XXXXXX
Receipt number: RCT/2026-27/00001

--
You got this email because of your NivasGo account or a request you made on NivasGo. Replies to this address are not read.
Need help? Contact us: https://qa.nivasgo.com/contact
```

## 08-payment-received-receipt · `payment.receipt` · te

**Subject:** చెల్లింపు అందింది: రసీదు RCT/2026-27/00001

```text
నమస్తే Priya,

మీ ₹9,000 చెల్లింపు అందింది. ధన్యవాదాలు.

చెల్లించిన తేదీ: 1 జన 2027
చెల్లించినవారు: Priya Reddy
ఎవరికి: Sri Sai Hostels (Sri Sai Girls PG)
దేనికి: జనవరి 2027 అద్దె
పద్ధతి: UPI
రిఫరెన్స్: PY-XXXXXX
రసీదు సంఖ్య: RCT/2026-27/00001

--
మీ NivasGo ఖాతా లేదా NivasGoలో మీరు చేసిన అభ్యర్థన వల్ల ఈ ఇమెయిల్ వచ్చింది. ఈ చిరునామాకు జవాబులు చేరవు.
సహాయం కావాలా? మమ్మల్ని సంప్రదించండి: https://qa.nivasgo.com/contact
```
