# SES production access request for nivasgo.com (draft for Srini)

Sent with `gh workflow run infra.yml -f task=ses-request` (account 338460632709, ap-south-2) after PROD is up and
the nivasgo.com identity shows DKIM verified (`status` task). AWS answers by e-mail within about a day; if it asks
questions, reply in the AWS Support case it opens. Draft only: Srini reviews the text below first.

**Mail type:** Transactional. **Website:** https://nivasgo.com. **Contact language:** English.

**Use case description (the text sent):**

> NivasGo (https://nivasgo.com) is operated by DeepTrics Software Solutions Pvt Ltd. It helps people find beds in
> hostels and paying-guest homes in Telangana and Andhra Pradesh, and helps property owners run them.
>
> We send only transactional e-mail from no-reply@nivasgo.com to people who have an account with us or who asked
> us to contact them: e-mail address verification and password reset links they request, a notice when their
> account is used on a new device, visit and booking updates, rent due reminders and payment receipts for their
> own stay, and replies to support tickets. We send no marketing e-mail and never use bought or rented lists.
>
> Recipients: only addresses that the person typed in and verified by clicking a link we sent. Expected volume:
> under 1,000 e-mails a day at launch (about 100 a day in the first months), with no bulk sends.
>
> Bounces and complaints: the SES configuration set sends bounce, complaint and delivery events to SNS, which
> calls our app; a hard bounce or complaint stops all further e-mail to that address (our own suppression list on
> top of the SES account-level suppression list). People can turn off reminder e-mails in their account settings;
> security e-mails (verification, password reset, new device) cannot be turned off.
>
> Authentication: the nivasgo.com identity uses Easy DKIM, a custom MAIL FROM domain (mail.nivasgo.com with SPF),
> and DMARC. Support and complaints: support@nivasgo.com and grievance@nivasgo.com.

## Before sending, check

- The `status` task shows the nivasgo.com identity verified and DKIM "SUCCESS".
- The app really does what the text says: suppression on hard bounce/complaint
  (`ses-events-subscribe` for PROD) and the reminder opt-out in account settings. If either is not live on PROD,
  change the text instead of sending a claim that is not true.
- Replace `task=ses-request`'s built-in text in `.github/workflows/infra.yml` with the approved text above.
