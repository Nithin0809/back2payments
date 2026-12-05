# Pay2Unlock

A Next.js App Router MVP for private creator deliveries, direct UPI payments, manual payment verification, and time-limited original downloads.

## Requirements

- Node.js 20.9 or newer
- A Supabase project with email authentication enabled

## Local setup

1. Copy `.env.example` to `.env.local` and fill in the Supabase URL, anon key, and service role key. The service role key is server-only; never expose it as a `NEXT_PUBLIC_` variable or commit it.
2. In the Supabase SQL editor, run pending migrations in timestamp order. The current Razorpay integration requires `supabase/migrations/202612050004_plan_entitlements.sql` and `supabase/migrations/202612050005_razorpay_subscriptions.sql`. Deploy the matching application code with the migrations; the entitlement migration tightens direct table writes so authenticated writes must use validated server routes.
3. In Supabase Authentication, enable email/password and email confirmation. Set the Site URL to your production app URL and allow `http://localhost:3000/auth/callback`, `http://localhost:3000/reset-password`, and your matching production callback/reset URLs. Password recovery returns through `/auth/callback?next=/reset-password`.
4. Optional Google sign-in: enable Google under Supabase Authentication → Providers, add the Supabase callback URL shown there to the Google OAuth client, and allow your app's `/auth/callback` URLs in Supabase Authentication → URL Configuration. The Google button reports a clear setup message until the provider is enabled.
5. Run `npm install`, `npm run dev`, then open `http://localhost:3000`.

## Implemented flows

- Supabase email/password registration and sign-in, email confirmation guidance and resend, password reset, and optional Google OAuth
- Freelancer dashboard, delivery list and detail, transaction verification, analytics, profile and UPI settings
- Multiple private file uploads, with per-plan file caps up to 5 GB; allowed types: PDF, JPEG, PNG, WebP, MP4, QuickTime, ZIP
- Cryptographically random 256-bit delivery tokens; only SHA-256 hashes are stored
- Client UPI QR generated from the freelancer's UPI ID and the exact INR amount
- Client transaction reference submission; freelancer must verify against their bank app
- Approval and audit are performed server-side and download authorization checks the owner's approval
- Server-authorized download proxy streams original files from private storage without exposing storage URLs; downloads are counted after full transfer
- Delivery link revocation and link replacement
- Counts for link opens, payment references, and completed downloads
- Platform fee ledger is separate from UPI and never suggests fees are automatically deducted
- Storage plans: Free (2 GB), Starter (50 GB), Pro (200 GB), and configurable Business pricing/storage
- Actual usage is derived from verified private Supabase Storage and Cloudflare R2 object metadata for originals, generated previews, and the freelancer's QR image
- Quotas are enforced by a database trigger on storage writes as well as a friendly delivery upload preflight; users cannot edit their plan or quota through the profile API
- Billing page shows current/available storage and warns at 80%; plan entitlements are configured in the admin plan editor
- Razorpay subscription checkout and HMAC-verified webhooks activate/renew subscriptions; project UPI payments remain separate and manually verified by the freelancer
- Subscription cancellation and paid plan downgrades are scheduled at the billing boundary; provider charge events update entitlements
- Failed recurring charges are recorded; halted subscriptions enter a seven-day recovery grace period, then new uploads remain paused and existing files are preserved
- Business workspaces support email invitations, revocation, read-only delivery summaries, and team activity logs; team members cannot approve payments or access originals
- Support requests are stored as account tickets and prioritized by plan in the admin support queue

## Notes and production hardening

Image uploads produce a resolution-limited, watermarked JPEG preview. Pro and Business browsers generate a short muted, watermarked video sample where the browser supports MediaRecorder; other browsers fall back to a watermarked sample frame. Browser screen recording and screenshots cannot be completely prevented.

The dashboard currently uses Supabase email/password auth and row-level security. Add an email provider, rate limiting/WAF for public endpoints, malware scanning, resumable large uploads, and transactional notification delivery before handling untrusted production traffic. The service role key is used only in server route/page code. Delivery URLs are bearer secrets; share them only with the intended client.

Direct UPI sends funds to the freelancer. Pay2Unlock cannot deduct fees from those transfers. `platform_fees` is a separate tracking ledger for future invoicing/settlement integrations.

## Subscription billing and email setup

- Set `PAY2UNLOCK_ADMIN_EMAILS=allenithin14@gmail.com` in Vercel to enable subscription and support administration. Keep this setting server-only.
- Configure `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_STARTER_PLAN_ID`, and `RAZORPAY_PRO_PLAN_ID` in Vercel for Production, Preview, and Development. These variables are server-only; never expose them through `NEXT_PUBLIC_*`.
- In the Razorpay Test Mode dashboard, create monthly plans matching ₹199 Starter and ₹599 Pro. Put each plan ID into the matching Vercel variable. Register `https://YOUR_DOMAIN/api/webhooks/razorpay` as a Test Mode webhook for `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, and `payment.failed`; copy the generated webhook secret into `RAZORPAY_WEBHOOK_SECRET` in Vercel. Redeploy after setting environment values.
- Razorpay checkout receipts are signature-checked server-side, but they do not activate access. The verified webhook and matching INR charge are required before a plan and storage quota change.
- Configure `RESEND_API_KEY`, `EMAIL_FROM`, `SUPPORT_EMAIL`, and `NEXT_PUBLIC_SITE_URL` for payment reminders, team invitations, and support notifications.
- New accounts start on Free. The database calculates usage from actual Supabase Storage objects, R2 object inventory, and active upload reservations.
- Business limits and team seat counts are configurable in the admin plan editor. Razorpay Business pricing remains a custom contact flow.

## Cloudflare R2 private file storage

Supabase remains responsible for authentication and PostgreSQL. When all five `R2_*` variables are configured, new original files, generated previews, and UPI QR images upload directly to a private R2 bucket using short-lived presigned `PUT` URLs. The server checks uploaded object metadata and file signatures, then promotes objects from temporary keys to final private keys. Previews and approved downloads use short-lived signed `GET` URLs. Upload progress is reported in the browser. If R2 is not configured yet, uploads temporarily use the existing private Supabase buckets; existing Supabase files and client links continue to work after R2 is enabled.

Set these server-only variables in `.env.local` for development and in the Vercel project’s Production, Preview, and Development environments as needed:

```text
R2_ACCOUNT_ID=your-cloudflare-account-id
R2_ACCESS_KEY_ID=your-r2-access-key-id
R2_SECRET_ACCESS_KEY=your-r2-secret-access-key
R2_BUCKET_NAME=your-private-bucket-name
R2_ENDPOINT=https://your-cloudflare-account-id.r2.cloudflarestorage.com
```

Never prefix these values with `NEXT_PUBLIC_`. Keep the bucket private. Use an R2 API token with Object Read and Object Write access scoped to this bucket, and set `R2_ENDPOINT` to `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com` (the S3 API endpoint, not a custom domain or bucket URL). Configure the bucket CORS policy with the exact app origins (for local work, `http://localhost:3000`; add the production and Vercel preview origins you use), methods `GET`, `HEAD`, and `PUT`, and allowed header `Content-Type`. Browser uploads use the exact server-provided URL and signed `Content-Type`; they do not add an Authorization header. Add an R2 lifecycle rule to expire objects under `staging/` after one day; these are abandoned temporary uploads, not customer files. Final object paths use an `r2:` marker in the database, so existing Supabase paths remain readable without moving customer data.

R2 quota reservations and a server-maintained object inventory are recorded in Supabase. The server records storage usage only after checking the object’s R2 metadata; browser-provided usage values are not accepted. Large originals use multipart upload; reservations expire after two hours, and the lifecycle rule cleans up their temporary objects.
