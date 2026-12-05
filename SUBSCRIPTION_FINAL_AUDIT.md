# Pay2Unlock subscription implementation audit

**Audit date:** 2026-12-05  
**Scope:** Local application code and build checks. No Supabase migration or Vercel deployment was performed.

**Statuses:** `PASS` = implemented in the local application. `FAIL` = incomplete or not verified in the connected/live environment.

## Feature report

| Feature | Frontend | Backend | Database | Security | Test |
|---|---|---|---|---|---|
| Free, Starter, Pro catalog and file/storage/link/expiry limits | PASS | PASS | FAIL | PASS | FAIL |
| Actual Supabase/R2 usage accounting and upload quotas | PASS | PASS | FAIL | PASS | FAIL |
| Watermarked still/image previews | PASS | PASS | FAIL | PASS | FAIL |
| Pro/Business playable watermarked video sample clips (browser MediaRecorder, fallback to sample frame) | PASS | PASS | FAIL | PASS | FAIL |
| Starter+ payment reminder emails | PASS | PASS | FAIL | PASS | FAIL |
| Download limits, access codes, private download proxy and tracking | PASS | PASS | FAIL | PASS | FAIL |
| Starter earnings and Pro detailed analytics from database events | PASS | PASS | FAIL | PASS | FAIL |
| Pro+ client activity tracking | PASS | PASS | FAIL | PASS | FAIL |
| Starter branding removal and Pro/Business client branding | PASS | PASS | FAIL | PASS | FAIL |
| Razorpay recurring checkout, signed webhook activation, charge history and retries | PASS | PASS | FAIL | PASS | FAIL |
| Period-end Razorpay downgrade, cancellation and seven-day recovery grace | PASS | PASS | FAIL | PASS | FAIL |
| Business configurable storage/file/seat limits and API keys | PASS | PASS | FAIL | PASS | FAIL |
| Business email invitations, revocation, read-only shared delivery workspace and activity logs | PASS | PASS | FAIL | PASS | FAIL |
| Support ticket creation and admin queue; paid priority tickets sorted first | PASS | PASS | FAIL | PASS | FAIL |
| Automated custom-price Business subscription activation | FAIL | FAIL | FAIL | FAIL | FAIL |

Database columns, tables, policies and functions are included in the local migration, so the Database column is `FAIL` until that migration is applied and verified in the connected Supabase project.

## Implemented locally

- Server and database boundaries enforce per-plan quotas, file sizes, link counts, active links, expiry, access-code and download-limit rules.
- Large R2 uploads use signed multipart operations. Storage usage comes from private objects and server-side reservations.
- Downloads use an authenticated application proxy. The browser never receives a private storage URL; complete transfers are logged.
- Payment reminders send through Resend and are recorded. Team invites use expiring random tokens, require the invited account email, and can be revoked.
- Team access is deliberately read-only: teammates can see shared delivery summaries and activity logs, but cannot access originals, upload files, revoke links, or approve payments.
- Support requests are stored as account tickets. Pro/Business priority tickets are marked and sorted ahead of standard tickets in the admin queue.
- Razorpay checkout activates only after a signed webhook. Failed provider charges are recorded. Downgrades schedule against the existing subscription at cycle end; verified charge events apply new entitlements.
- The admin plan editor configures Business storage, maximum file size, and team seat count. API keys are hashed and server-checked.
- Pro/Business browsers create short muted watermarked video clips when MediaRecorder is available. Unsupported browsers retain a watermarked still-frame preview.

## Remaining before production launch

1. Apply and verify `supabase/migrations/202612050004_plan_entitlements.sql` against project `zfltfdhjqggdotrrjdjc`. It has not been applied. Deploying only the code would leave required database columns, functions, and policies missing.
2. Configure Razorpay test credentials, Starter/Pro plan IDs, and webhook events. Run checkout, initial charge, renewal, failed payment, halted, cancellation, duplicate delivery, scheduled downgrade, and retry tests.
3. Configure Resend and test invitation, reminder, and support email delivery. Without those environment values, the routes correctly reject sending or preserve support requests in the queue.
4. Test real Free, Starter, and Pro users against upload caps, quota overages, link limits, expiry, access codes, download limits, branding, analytics, and cross-account access.
5. Business plan is a custom quote/contact flow. A verified custom-price activation and invoicing workflow is not implemented.
6. Review the read-only scope of Business team sharing; this build does not grant collaborators original-file access or payment approval.
7. Browser-test playable video previews on supported mobile and desktop browsers; the server/browser build alone does not validate MediaRecorder output or playback codecs.

## Checks run

- `npm run typecheck`: PASS.
- `npm run lint`: PASS, no warnings.
- `npm run build`: PASS after the team, support, and video-preview changes.
- Local production-server smoke: landing, pricing, demo, team-invite, and authenticated team pages returned HTTP 200; unauthenticated team/support/admin-support API requests returned HTTP 401. The local server could not reach Supabase while rendering live pricing data, so database-backed page behavior was not verified.
- Live Supabase migration, account matrix, R2 transfer tests, Razorpay event tests, Resend delivery tests, and browser playback tests: FAIL (not run).

This is a local implementation snapshot and a verification report, not confirmation that the live deployment has these subscription features enabled.
