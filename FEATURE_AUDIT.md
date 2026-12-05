# Subscription feature implementation audit

## Phase 1 — Current state

| Feature | Current state | Gap |
|---|---|---|
| Plan definitions | Storage and price only in Supabase | No persisted per-plan operational entitlements |
| Storage quota | Server DB trigger plus R2 reservations | No per-plan file-size cap; quota preflight is not enough on its own |
| Monthly delivery links | No monthly counter/limit | Link creation has no plan limit |
| Active delivery links | No plan limit | Link rotation has no atomic limit check |
| Expiry tiers | Link can be 0/7/30/90 days | No plan policy enforcement |
| Image preview watermark | Browser generates resized, watermarked image | Client controlled; no protected processing pipeline |
| Video preview | Browser extracts a watermarked still frame | Not a playable watermarked video preview |
| Reminders | No email provider or scheduler | Not implemented |
| Download tracking | Counts signed URL issuance | Does not prove transfer completion |
| Earnings analytics | Views/downloads/payment rows only | No plan gating or complete paid-earnings metrics |
| Branding | Fixed Pay2Unlock brand on delivery page | No paid branding settings |
| Download access controls | Private token and payment approval | No configurable download caps/access code |
| Razorpay billing | Manual UPI subscription verification | No recurring provider/webhooks/cancellation lifecycle |
| Business | Plan card only | No configurable business limits, teams, API, or team logs |

## Implementation checklist

- [ ] Persist all plan entitlements in `subscription_plans` and read them centrally.
- [ ] Enforce per-file size and storage quota on upload reservation and storage writes.
- [ ] Atomically enforce monthly and active link limits and expiry ceilings.
- [ ] Replace manual platform UPI subscription activation with verified Razorpay webhooks.
- [ ] Add subscription cancellation, failed-payment grace, and period-end downgrade behavior.
- [ ] Gate paid dashboard features and calculate analytics from recorded events.
- [ ] Make branding, reminders, download limits, and access controls real end to end.
- [ ] Implement a secure multipart path for files larger than the single PUT threshold.
- [ ] Implement Business custom limits, team workspace, activity audit, and API access.
- [ ] Test all plan limits, bypass attempts, upload/download flows, and webhook events.

The audit found manual project UPI payments are separate from subscription billing and must remain separate.
