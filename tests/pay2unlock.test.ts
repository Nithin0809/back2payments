import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createInitialDatabase, installMockSupabase } from "./mock-supabase";
import { getEffectiveAccountEntitlements, isSubscriptionActive } from "@/lib/entitlements";
import { getPaidPlanConfig } from "@/lib/subscriptions/razorpay";
import { newToken, tokenHash } from "@/lib/security";
import { POST as submitPayment } from "@/app/api/payments/submit/route";
import { POST as verifyPayment } from "@/app/api/payments/verify/route";
import { POST as razorpayWebhook } from "@/app/api/webhooks/razorpay/route";
import { POST as requestSubscription } from "@/app/api/subscriptions/request/route";
import { POST as createDelivery } from "@/app/api/deliveries/route";
import { POST as requestUploadUrl } from "@/app/api/storage/upload-url/route";
import { POST as sendReminder } from "@/app/api/deliveries/remind/route";
import { POST as createDownloadGrant, GET as streamDownload } from "@/app/api/downloads/route";
import { PUT as updatePlanAdmin } from "@/app/api/admin/plans/route";
import { POST as finalizePreview } from "@/app/api/deliveries/files/preview/route";
import { POST as createApiKey } from "@/app/api/account/api-keys/route";
import { PUT as updateProfile } from "@/app/api/profile/route";
import { GET as listApiDeliveries } from "@/app/api/v1/deliveries/route";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const PROJECT_A = "33333333-3333-4333-8333-333333333333";
const FILE_A = "44444444-4444-4444-8444-444444444444";
const LINK_A = "55555555-5555-4555-8555-555555555555";
const REQ_A = "66666666-6666-4666-8666-666666666666";
const SUB_A = "77777777-7777-4777-8777-777777777777";

function jsonReq(url: string, method: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function signWebhook(body: string, secret: string) {
  return createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

test("expired delivery links reject payment submissions and download grants", async () => {
  const db = createInitialDatabase();
  const rawToken = newToken();
  db.projects.push({ id: PROJECT_A, owner_id: USER_A, title: "Film", price: 1500, currency: "INR", status: "active" });
  db.payment_requests.push({ id: REQ_A, project_id: PROJECT_A, amount: 1500, currency: "INR", status: "open" });
  db.files.push({ id: FILE_A, project_id: PROJECT_A, owner_id: USER_A, name: "film.mp4", mime_type: "video/mp4", storage_path: `${USER_A}/${PROJECT_A}/film.mp4`, size_bytes: 1024 });
  db.delivery_links.push({
    id: LINK_A,
    project_id: PROJECT_A,
    token_hash: tokenHash(rawToken),
    is_active: true,
    expires_at: new Date(Date.now() - 60_000).toISOString(),
  });
  installMockSupabase(db, null);

  const payRes = await submitPayment(
    jsonReq("http://localhost/api/payments/submit", "POST", {
      token: rawToken,
      payer_name: "Client One",
      reference: "UTR12345678",
    }),
  );
  assert.equal(payRes.status, 410);

  const dlRes = await createDownloadGrant(
    jsonReq("http://localhost/api/downloads", "POST", { token: rawToken, file_id: FILE_A }),
  );
  assert.equal(dlRes.status, 410);

  // Unexpired link works.
  db.delivery_links[0].expires_at = new Date(Date.now() + 3600_000).toISOString();
  const okPay = await submitPayment(
    jsonReq("http://localhost/api/payments/submit", "POST", {
      token: rawToken,
      payer_name: "Client One",
      reference: "UTR12345678",
    }),
  );
  assert.equal(okPay.status, 200);
});

test("duplicate Razorpay webhooks are idempotent and dynamic plan pricing is respected", async () => {
  process.env.RAZORPAY_WEBHOOK_SECRET = "test_webhook_secret_123456";
  process.env.RAZORPAY_STARTER_PLAN_ID = "plan_starter_test";
  process.env.RAZORPAY_PRO_PLAN_ID = "plan_pro_test";
  process.env.RAZORPAY_KEY_ID = "rzp_test_key";
  process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";

  const db = createInitialDatabase();
  // Simulate admin updating Starter price to 249 INR in DB.
  const starterPlan = db.subscription_plans.find((p) => p.plan_key === "starter")!;
  starterPlan.monthly_price_inr = 249;

  db.freelancer_profiles.push({
    user_id: USER_A,
    plan: "free",
    storage_limit: 2_000_000_000,
    storage_used: 0,
    subscription_status: "active",
    payment_status: "not_required",
  });
  db.freelancer_subscriptions.push({
    id: "sub-row-1",
    user_id: USER_A,
    plan_key: "starter",
    status: "pending",
    monthly_price_inr: 249,
    storage_limit: 50_000_000_000,
    provider: "razorpay",
    provider_subscription_id: "sub_rzp_1",
  });
  installMockSupabase(db, { id: USER_A, email: "a@example.com" });

  const resolved = await getPaidPlanConfig(globalThis.__pay2unlockSupabaseMock!.createAdminClient() as never, "starter");
  assert.equal(resolved?.monthlyPriceInr, 249);

  const payload = JSON.stringify({
    event: "subscription.charged",
    created_at: Math.floor(Date.now() / 1000),
    payload: {
      subscription: { entity: { id: "sub_rzp_1", plan_id: "plan_starter_test", current_start: 1764900000, current_end: 1767500000 } },
      payment: { entity: { id: "pay_rzp_1", subscription_id: "sub_rzp_1", amount: 24900, currency: "INR" } },
    },
  });

  const badSig = await razorpayWebhook(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: { "x-razorpay-signature": "0".repeat(64), "x-razorpay-event-id": "evt_1" },
      body: payload,
    }),
  );
  assert.equal(badSig.status, 401);

  const first = await razorpayWebhook(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: { "x-razorpay-signature": signWebhook(payload, process.env.RAZORPAY_WEBHOOK_SECRET), "x-razorpay-event-id": "evt_1" },
      body: payload,
    }),
  );
  assert.equal(first.status, 200);
  assert.equal(db.freelancer_profiles[0].plan, "starter");
  assert.equal(db.freelancer_profiles[0].payment_status, "paid");
  assert.equal(db.subscription_payment_events.length, 1);

  const duplicate = await razorpayWebhook(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: { "x-razorpay-signature": signWebhook(payload, process.env.RAZORPAY_WEBHOOK_SECRET), "x-razorpay-event-id": "evt_1" },
      body: payload,
    }),
  );
  assert.equal(duplicate.status, 200);
  const dupJson = await duplicate.json();
  assert.equal(dupJson.duplicate, true);
  assert.equal(db.subscription_payment_events.length, 1);
});

test("failed and cancelled subscriptions downgrade past_due accounts to Free without touching newer active plans", async () => {
  process.env.RAZORPAY_WEBHOOK_SECRET = "test_webhook_secret_123456";
  const db = createInitialDatabase();
  db.freelancer_profiles.push({
    user_id: USER_A,
    plan: "pro",
    storage_limit: 200_000_000_000,
    storage_used: 0,
    subscription_status: "active",
    payment_status: "paid",
  });
  db.freelancer_subscriptions.push({
    id: "sub-pro-1",
    user_id: USER_A,
    plan_key: "pro",
    status: "active",
    monthly_price_inr: 599,
    storage_limit: 200_000_000_000,
    provider: "razorpay",
    provider_subscription_id: "sub_rzp_pro_1",
  });
  installMockSupabase(db, { id: USER_A, email: "a@example.com" });

  // 1. payment.failed puts subscription into past_due and profile into pending/failed.
  const failedBody = JSON.stringify({
    event: "payment.failed",
    created_at: Math.floor(Date.now() / 1000),
    payload: {
      subscription: { entity: { id: "sub_rzp_pro_1" } },
      payment: { entity: { id: "pay_fail_1", subscription_id: "sub_rzp_pro_1", amount: 59900, currency: "INR" } },
    },
  });
  const failedRes = await razorpayWebhook(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: { "x-razorpay-signature": signWebhook(failedBody, process.env.RAZORPAY_WEBHOOK_SECRET), "x-razorpay-event-id": "evt_fail_1" },
      body: failedBody,
    }),
  );
  assert.equal(failedRes.status, 200);
  assert.equal(db.freelancer_subscriptions[0].status, "past_due");
  assert.equal(db.freelancer_profiles[0].subscription_status, "pending");
  assert.equal(db.freelancer_profiles[0].payment_status, "failed");

  // 2. subscription.cancelled on past_due subscription reverts profile to Free.
  const cancelBody = JSON.stringify({
    event: "subscription.cancelled",
    created_at: Math.floor(Date.now() / 1000) + 10,
    payload: { subscription: { entity: { id: "sub_rzp_pro_1" } } },
  });
  const cancelRes = await razorpayWebhook(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: { "x-razorpay-signature": signWebhook(cancelBody, process.env.RAZORPAY_WEBHOOK_SECRET), "x-razorpay-event-id": "evt_cancel_1" },
      body: cancelBody,
    }),
  );
  assert.equal(cancelRes.status, 200);
  assert.equal(db.freelancer_profiles[0].plan, "free");
  assert.equal(db.freelancer_profiles[0].subscription_status, "active");
  assert.equal(db.freelancer_profiles[0].payment_status, "not_required");
  assert.equal(db.freelancer_subscriptions[0].status, "cancelled");

  // 3. Delayed cancellation of an older superseded subscription must NOT downgrade a newer active Pro plan.
  db.freelancer_profiles[0].plan = "pro";
  db.freelancer_profiles[0].subscription_status = "active";
  db.freelancer_profiles[0].payment_status = "paid";
  db.freelancer_subscriptions.push(
    {
      id: "sub-old-superseded",
      user_id: USER_A,
      plan_key: "pro",
      status: "superseded",
      monthly_price_inr: 599,
      storage_limit: 200_000_000_000,
      provider: "razorpay",
      provider_subscription_id: "sub_rzp_old",
    },
    {
      id: "sub-new-active",
      user_id: USER_A,
      plan_key: "pro",
      status: "active",
      monthly_price_inr: 599,
      storage_limit: 200_000_000_000,
      provider: "razorpay",
      provider_subscription_id: "sub_rzp_new",
    },
  );
  const staleCancel = JSON.stringify({
    event: "subscription.cancelled",
    created_at: Math.floor(Date.now() / 1000) + 20,
    payload: { subscription: { entity: { id: "sub_rzp_old" } } },
  });
  const staleCancelRes = await razorpayWebhook(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: { "x-razorpay-signature": signWebhook(staleCancel, process.env.RAZORPAY_WEBHOOK_SECRET), "x-razorpay-event-id": "evt_cancel_old" },
      body: staleCancel,
    }),
  );
  assert.equal(staleCancelRes.status, 200);
  assert.equal(db.freelancer_profiles[0].plan, "pro");
  assert.equal(db.freelancer_profiles[0].subscription_status, "active");
});

test("active paid subscriber requesting upgrade keeps payment_status paid", async () => {
  process.env.RAZORPAY_KEY_ID = "rzp_test_key";
  process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
  process.env.RAZORPAY_PRO_PLAN_ID = "plan_pro_test";

  const db = createInitialDatabase();
  db.freelancer_profiles.push({
    user_id: USER_A,
    plan: "starter",
    storage_limit: 50_000_000_000,
    storage_used: 0,
    subscription_status: "active",
    subscription_expiry: new Date(Date.now() + 20 * 86400_000).toISOString(),
    payment_status: "paid",
  });
  installMockSupabase(db, { id: USER_A, email: "a@example.com" });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ id: "sub_rzp_upgrade", status: "created" }), { status: 200, headers: { "content-type": "application/json" } });
  try {
    const res = await requestSubscription(jsonReq("http://localhost/api/subscriptions/request", "POST", { plan_key: "pro" }));
    assert.equal(res.status, 200);
    assert.equal(db.freelancer_profiles[0].payment_status, "paid");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("expired paid subscriptions lose paid entitlements and reminders block approved deliveries", async () => {
  const db = createInitialDatabase();
  db.freelancer_profiles.push({
    user_id: USER_A,
    plan: "pro",
    storage_limit: 200_000_000_000,
    storage_used: 0,
    subscription_status: "active",
    subscription_expiry: new Date(Date.now() - 10_000).toISOString(),
    payment_status: "paid",
  });
  db.projects.push({ id: PROJECT_A, owner_id: USER_A, title: "Logo", price: 5000, currency: "INR", status: "active", client_email: "client@example.com" });
  db.payment_requests.push({ id: REQ_A, project_id: PROJECT_A, amount: 5000, currency: "INR", status: "open" });
  db.payment_submissions.push({ id: SUB_A, payment_request_id: REQ_A, delivery_link_id: LINK_A, payer_name: "C", transaction_reference: "UTR999999", status: "approved" });
  installMockSupabase(db, { id: USER_A, email: "a@example.com" });

  assert.equal(isSubscriptionActive(db.freelancer_profiles[0] as never), false);
  const ent = await getEffectiveAccountEntitlements(globalThis.__pay2unlockSupabaseMock!.createAdminClient() as never, USER_A);
  assert.equal(ent.effectivePlanKey, "free");
  assert.equal(ent.plan?.payment_reminders, false);

  const remindExpired = await sendReminder(jsonReq("http://localhost/api/deliveries/remind", "POST", { project_id: PROJECT_A }));
  assert.equal(remindExpired.status, 403);

  // Even when active on Pro, approved payments must block reminders.
  db.freelancer_profiles[0].subscription_expiry = new Date(Date.now() + 86400_000).toISOString();
  const remindApproved = await sendReminder(jsonReq("http://localhost/api/deliveries/remind", "POST", { project_id: PROJECT_A }));
  assert.equal(remindApproved.status, 409);

  // Expired Pro user also cannot set custom branding via /api/profile or create Business API keys.
  db.freelancer_profiles[0].subscription_expiry = new Date(Date.now() - 10_000).toISOString();
  const brandRes = await updateProfile(
    jsonReq("http://localhost/api/profile", "PUT", { display_name: "A", upi_id: "a@upi", brand_name: "Studio A" }),
  );
  assert.equal(brandRes.status, 403);

  db.freelancer_profiles[0].plan = "business";
  const apiKeyCreateRes = await createApiKey(jsonReq("http://localhost/api/account/api-keys", "POST", { name: "CI" }));
  assert.equal(apiKeyCreateRes.status, 403);

  const rawKey = `p2u_${"a".repeat(48)}`;
  db.api_keys.push({ id: "key-1", user_id: USER_A, token_hash: tokenHash(rawKey), scopes: ["deliveries:read"], revoked_at: null, expires_at: null });
  const v1Res = await listApiDeliveries(new Request("http://localhost/api/v1/deliveries", { headers: { authorization: `Bearer ${rawKey}` } }));
  assert.equal(v1Res.status, 403);
});

test("cross-user access restrictions block verification, uploads, reminders, and admin updates", async () => {
  process.env.PAY2UNLOCK_ADMIN_EMAILS = "admin@example.com";
  const db = createInitialDatabase();
  db.freelancer_profiles.push({
    user_id: USER_B,
    plan: "pro",
    storage_limit: 200_000_000_000,
    storage_used: 0,
    subscription_status: "active",
    subscription_expiry: new Date(Date.now() + 86400_000).toISOString(),
  });
  db.projects.push({ id: PROJECT_A, owner_id: USER_A, title: "A Project", price: 1000, currency: "INR", status: "active", client_email: "c@example.com" });
  db.payment_requests.push({ id: REQ_A, project_id: PROJECT_A, amount: 1000, currency: "INR", status: "open" });
  db.payment_submissions.push({ id: SUB_A, payment_request_id: REQ_A, delivery_link_id: LINK_A, payer_name: "C", transaction_reference: "UTR111111", status: "pending" });

  // Signed in as USER_B attempting to access USER_A resources.
  installMockSupabase(db, { id: USER_B, email: "b@example.com" });

  const verifyRes = await verifyPayment(jsonReq("http://localhost/api/payments/verify", "POST", { submission_id: SUB_A, decision: "approved" }));
  assert.equal(verifyRes.status, 403);

  const uploadRes = await requestUploadUrl(
    jsonReq("http://localhost/api/storage/upload-url", "POST", {
      purpose: "original",
      project_id: PROJECT_A,
      name: "hack.pdf",
      content_type: "application/pdf",
      size_bytes: 1000,
    }),
  );
  assert.equal(uploadRes.status, 404);

  const remindRes = await sendReminder(jsonReq("http://localhost/api/deliveries/remind", "POST", { project_id: PROJECT_A }));
  assert.equal(remindRes.status, 404);

  const adminRes = await updatePlanAdmin(
    jsonReq("http://localhost/api/admin/plans", "PUT", { plan_key: "free", name: "Free", monthly_price_inr: 0, storage_limit_bytes: 2_000_000_000 }),
  );
  assert.equal(adminRes.status, 403);
});

test("storage quota and per-file size limits are enforced on deliveries and R2 reservations", async () => {
  const db = createInitialDatabase();
  db.freelancer_profiles.push({
    user_id: USER_A,
    plan: "free",
    storage_limit: 2_000_000_000,
    storage_used: 1_900_000_000,
    subscription_status: "active",
  });
  installMockSupabase(db, { id: USER_A, email: "a@example.com" });

  // Exceeds Free 500 MB per-file limit.
  const oversized = await createDelivery(
    jsonReq("http://localhost/api/deliveries", "POST", {
      title: "Big video",
      price: 1000,
      files: [{ name: "big.mp4", mime_type: "video/mp4", size_bytes: 600_000_000 }],
    }),
  );
  assert.equal(oversized.status, 413);

  // Exceeds remaining storage quota (100 MB left, requesting 200 MB).
  const overQuota = await createDelivery(
    jsonReq("http://localhost/api/deliveries", "POST", {
      title: "Two files",
      price: 1000,
      files: [{ name: "a.zip", mime_type: "application/zip", size_bytes: 200_000_000 }],
    }),
  );
  assert.equal(overQuota.status, 413);

  // R2 reservation RPC rejects exceeding remaining quota too.
  db.projects.push({ id: PROJECT_A, owner_id: USER_A, title: "Small", price: 500, currency: "INR", status: "active" });
  const rpcRes = await (globalThis.__pay2unlockSupabaseMock!.createAdminClient() as {
    rpc: (name: string, args: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
  }).rpc("reserve_r2_storage_upload", {
    p_user_id: USER_A,
    p_storage_path: `r2:${USER_A}/${PROJECT_A}/file.zip`,
    p_staging_key: `staging/${USER_A}/obj1`,
    p_expected_bytes: 200_000_000,
    p_purpose: "original",
  });
  // Since r2_storage_objects is empty in this unit setup, simulate full 1.9 GB in r2_storage_objects:
  assert.equal(rpcRes.error, null);
  db.r2_storage_objects.push({ storage_path: `r2:${USER_A}/${PROJECT_A}/prev.zip`, owner_id: USER_A, purpose: "original", size_bytes: 1_900_000_000 });
  const rpcOver = await (globalThis.__pay2unlockSupabaseMock!.createAdminClient() as {
    rpc: (name: string, args: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
  }).rpc("reserve_r2_storage_upload", {
    p_user_id: USER_A,
    p_storage_path: `r2:${USER_A}/${PROJECT_A}/file2.zip`,
    p_staging_key: `staging/${USER_A}/obj2`,
    p_expected_bytes: 50_000_000,
    p_purpose: "original",
  });
  assert.match(rpcOver.error?.message || "", /PAY2UNLOCK_QUOTA_EXCEEDED/);
});

test("download limits and Range completion accounting work end-to-end", async () => {
  const db = createInitialDatabase();
  const rawToken = newToken();
  db.projects.push({
    id: PROJECT_A,
    owner_id: USER_A,
    title: "Limited Delivery",
    price: 1000,
    currency: "INR",
    status: "active",
    download_limit: 1,
    access_code_hash: null,
  });
  db.files.push({ id: FILE_A, project_id: PROJECT_A, owner_id: USER_A, name: "final.pdf", mime_type: "application/pdf", storage_path: `${USER_A}/${PROJECT_A}/final.pdf`, size_bytes: 5 });
  db.delivery_links.push({ id: LINK_A, project_id: PROJECT_A, token_hash: tokenHash(rawToken), is_active: true, expires_at: null });
  db.payment_requests.push({ id: REQ_A, project_id: PROJECT_A, amount: 1000, currency: "INR", status: "open" });
  db.payment_submissions.push({ id: SUB_A, payment_request_id: REQ_A, delivery_link_id: LINK_A, payer_name: "Buyer", transaction_reference: "UTR888888", status: "approved" });
  installMockSupabase(db, null);

  // 1st grant succeeds.
  const grantRes = await createDownloadGrant(jsonReq("http://localhost/api/downloads", "POST", { token: rawToken, file_id: FILE_A }));
  assert.equal(grantRes.status, 200);
  const { url } = await grantRes.json();

  // Stream with full-file Range: bytes=0- -> 206 bytes 0-4/5 must be marked completed!
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(new Uint8Array([37, 80, 68, 70, 45]), {
      status: 206,
      headers: { "content-type": "application/pdf", "content-range": "bytes 0-4/5", "content-length": "5" },
    });
  try {
    const dlRes = await streamDownload(new Request(`http://localhost${url}`, { headers: { range: "bytes=0-" } }));
    assert.equal(dlRes.status, 206);
    const body = await dlRes.arrayBuffer();
    assert.equal(body.byteLength, 5);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(db.downloads[0].status, "completed");
  assert.ok(db.downloads[0].completed_at);

  // 2nd grant must be blocked at download_limit (429).
  const blockedRes = await createDownloadGrant(jsonReq("http://localhost/api/downloads", "POST", { token: rawToken, file_id: FILE_A }));
  assert.equal(blockedRes.status, 429);

  // Increase limit and verify true partial range (bytes 0-1/5) is recorded as "partial".
  db.projects[0].download_limit = 5;
  const grant2 = await createDownloadGrant(jsonReq("http://localhost/api/downloads", "POST", { token: rawToken, file_id: FILE_A }));
  assert.equal(grant2.status, 200);
  const { url: url2 } = await grant2.json();
  globalThis.fetch = async () =>
    new Response(new Uint8Array([37, 80]), {
      status: 206,
      headers: { "content-type": "application/pdf", "content-range": "bytes 0-1/5", "content-length": "2" },
    });
  try {
    const partialRes = await streamDownload(new Request(`http://localhost${url2}`, { headers: { range: "bytes=0-1" } }));
    assert.equal(partialRes.status, 206);
    await partialRes.arrayBuffer();
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(db.downloads[1].status, "partial");
  assert.equal(db.downloads[1].completed_at, null);
});

test("Supabase fallback preview validation rejects invalid magic bytes", async () => {
  const db = createInitialDatabase();
  db.freelancer_profiles.push({
    user_id: USER_A,
    plan: "pro",
    storage_limit: 200_000_000_000,
    storage_used: 0,
    subscription_status: "active",
    subscription_expiry: new Date(Date.now() + 86400_000).toISOString(),
  });
  db.projects.push({ id: PROJECT_A, owner_id: USER_A, title: "Video", price: 1000, currency: "INR", status: "active" });
  db.files.push({ id: FILE_A, project_id: PROJECT_A, owner_id: USER_A, name: "clip.mp4", mime_type: "video/mp4", storage_path: `${USER_A}/${PROJECT_A}/clip.mp4`, size_bytes: 100 });
  installMockSupabase(db, { id: USER_A, email: "a@example.com" });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]), { status: 206 });
  try {
    const res = await finalizePreview(
      jsonReq("http://localhost/api/deliveries/files/preview", "POST", {
        project_id: PROJECT_A,
        file_id: FILE_A,
        storage_path: `${USER_A}/${PROJECT_A}/bad-preview.jpg`,
        preview_type: "watermarked_image",
      }),
    );
    assert.equal(res.status, 400);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
