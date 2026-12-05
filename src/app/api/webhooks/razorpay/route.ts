import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getRazorpayPlanId, PAID_PLANS, razorpayRequest } from "@/lib/subscriptions/razorpay";

export const runtime = "nodejs";

type Entity = { id?: string; subscription_id?: string; status?: string; amount?: number; currency?: string; current_start?: number; current_end?: number; plan_id?: string; notes?: Record<string, string>; cancel_at_cycle_end?: boolean };
type EventPayload = { event?: string; created_at?: number; payload?: { subscription?: { entity?: Entity }; payment?: { entity?: Entity } } };

export async function POST(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const signature = request.headers.get("x-razorpay-signature") || "";
  const eventId = request.headers.get("x-razorpay-event-id") || "";
  if (!secret || !/^[a-f0-9]{64}$/i.test(signature) || !eventId || eventId.length > 200) {
    return NextResponse.json({ error: "Webhook is not configured or signed correctly." }, { status: 400 });
  }
  const raw = await request.text();
  const expected = createHmac("sha256", secret).update(raw, "utf8").digest();
  const received = Buffer.from(signature, "hex");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  let event: EventPayload;
  try { event = JSON.parse(raw) as EventPayload; }
  catch { return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 }); }
  if (!event.event) return NextResponse.json({ error: "Webhook event name is missing." }, { status: 400 });

  const admin = createAdminClient();
  const eventCreatedAt = event.created_at && Number.isFinite(event.created_at) ? new Date(event.created_at * 1000).toISOString() : null;
  const { error: insertError } = await admin.from("razorpay_webhook_events").insert({ event_id: eventId, event_type: event.event, payload: event, event_created_at: eventCreatedAt });
  if (insertError?.code === "23505") {
    const { data: prior, error: priorError } = await admin.from("razorpay_webhook_events").select("processed_at").eq("event_id", eventId).maybeSingle();
    if (priorError) return NextResponse.json({ error: "Could not check webhook delivery status." }, { status: 500 });
    if (prior?.processed_at) return NextResponse.json({ received: true, duplicate: true });
    const { error: retryError } = await admin.from("razorpay_webhook_events").update({ event_type: event.event, payload: event, event_created_at: eventCreatedAt }).eq("event_id", eventId);
    if (retryError) return NextResponse.json({ error: "Could not prepare webhook retry." }, { status: 500 });
  } else if (insertError) {
    console.error("[razorpay/webhook] Could not persist verified event:", insertError.message);
    return NextResponse.json({ error: "Could not persist webhook event." }, { status: 500 });
  }

  const remoteSubscription = event.payload?.subscription?.entity;
  const remotePayment = event.payload?.payment?.entity;
  const remoteSubscriptionId = remoteSubscription?.id || remotePayment?.subscription_id;
  const { data: subscription, error: subscriptionLookupError } = remoteSubscriptionId
    ? await admin.from("freelancer_subscriptions").select("id,user_id,plan_key,monthly_price_inr,storage_limit,status,pending_plan_key,pending_monthly_price_inr,pending_storage_limit,pending_razorpay_plan_id,failure_count,last_provider_event_at").eq("provider", "razorpay").eq("provider_subscription_id", remoteSubscriptionId).maybeSingle()
    : { data: null };
  if (subscriptionLookupError) return NextResponse.json({ error: "Could not find the matching subscription." }, { status: 500 });
  if (subscription && eventCreatedAt && subscription.last_provider_event_at && event.event !== "subscription.charged" && event.event !== "subscription.activated" && new Date(eventCreatedAt).getTime() < new Date(subscription.last_provider_event_at).getTime()) {
    const { error: staleError } = await admin.from("razorpay_webhook_events").update({ processed_at: new Date().toISOString() }).eq("event_id", eventId);
    if (staleError) return NextResponse.json({ error: "Could not finalize an older subscription event." }, { status: 500 });
    return NextResponse.json({ received: true, stale: true });
  }

  if (event.event === "subscription.charged") {
    const changedToScheduledPlan = Boolean(subscription?.pending_plan_key && subscription.pending_razorpay_plan_id && (remoteSubscription?.plan_id === subscription.pending_razorpay_plan_id || (!remoteSubscription?.plan_id && Number(remotePayment?.amount) === Number(subscription.pending_monthly_price_inr) * 100)));
    const chargedPlanKey = changedToScheduledPlan ? subscription?.pending_plan_key : subscription?.plan_key;
    const expectedAmount = changedToScheduledPlan ? subscription?.pending_monthly_price_inr : subscription?.monthly_price_inr;
    if (!subscription || !chargedPlanKey || !remotePayment?.id || remotePayment.currency !== "INR" || Number(remotePayment.amount) !== Number(expectedAmount) * 100) {
      await markEventFailed(admin, eventId);
      return NextResponse.json({ error: "Charge does not match a pending Pay2Unlock subscription." }, { status: 400 });
    }
    const plan = chargedPlanKey === "starter" ? PAID_PLANS.starter : chargedPlanKey === "pro" ? PAID_PLANS.pro : null;
    const expectedRazorpayPlanId = chargedPlanKey === "starter" || chargedPlanKey === "pro" ? getRazorpayPlanId(chargedPlanKey) : null;
    const { data: planRow } = await admin.from("subscription_plans").select("is_active").eq("plan_key", chargedPlanKey).maybeSingle();
    if (!plan || !planRow?.is_active || !expectedRazorpayPlanId || remoteSubscription?.plan_id !== expectedRazorpayPlanId) {
      await markEventFailed(admin, eventId);
      return NextResponse.json({ error: "Razorpay plan does not match the active Pay2Unlock plan configuration." }, { status: 400 });
    }
    if (Number(expectedAmount) !== plan.monthlyPriceInr) {
      return NextResponse.json({ error: "Saved subscription price does not match the configured plan. Contact support." }, { status: 409 });
    }
    const start = remoteSubscription?.current_start ? new Date(remoteSubscription.current_start * 1000).toISOString() : new Date().toISOString();
    const end = remoteSubscription?.current_end ? new Date(remoteSubscription.current_end * 1000).toISOString() : new Date(Date.now() + 30 * 86400000).toISOString();
    const { error: chargeError } = await admin.from("subscription_payment_events").upsert({
      subscription_id: subscription.id, user_id: subscription.user_id,
      provider_payment_id: remotePayment.id, amount_inr: expectedAmount,
      currency: "INR", status: "captured",
    }, { onConflict: "provider_payment_id" });
    if (chargeError) {
      return NextResponse.json({ error: "Could not save subscription charge." }, { status: 500 });
    }
    if (eventCreatedAt && subscription.last_provider_event_at && new Date(eventCreatedAt).getTime() < new Date(subscription.last_provider_event_at).getTime()) {
      const { error: stalePaymentEventError } = await admin.from("razorpay_webhook_events").update({ processed_at: new Date().toISOString() }).eq("event_id", eventId);
      if (stalePaymentEventError) return NextResponse.json({ error: "Could not finalize the older charge event." }, { status: 500 });
      return NextResponse.json({ received: true, stale: true });
    }
    const { data: previous } = await admin.from("freelancer_subscriptions").select("id,provider,provider_subscription_id").eq("user_id",subscription.user_id).eq("status","active").neq("id",subscription.id);
    for(const item of previous||[]){
      if(item.provider==="razorpay"&&item.provider_subscription_id){
        const cancelled=await cancelPreviousRazorpaySubscription(item.provider_subscription_id);
        if(!cancelled)return NextResponse.json({error:"The verified charge was saved, but the previous subscription could not be cancelled yet. Razorpay will retry this event."},{status:503});
      }else return NextResponse.json({error:"A previous subscription requires support before this plan can activate."},{status:503});
    }
    const { error: supersedeError } = await admin.from("freelancer_subscriptions").update({status:"superseded",updated_at:new Date().toISOString()}).eq("user_id",subscription.user_id).eq("status","active").neq("id",subscription.id);
    if(supersedeError)return NextResponse.json({error:"Could not safely switch the previous subscription."},{status:500});
    const { error: subscriptionError } = await admin.from("freelancer_subscriptions").update({ status: "active", plan_key: chargedPlanKey, monthly_price_inr: expectedAmount, storage_limit: plan.storageLimitBytes, pending_plan_key: null, pending_monthly_price_inr: null, pending_storage_limit: null, pending_razorpay_plan_id: null, scheduled_change_at: null, started_at: start, expires_at: end, grace_expires_at: new Date(new Date(end).getTime() + 7 * 86400000).toISOString(), billing_period_start: start, billing_period_end: end, last_payment_id: remotePayment.id, failure_count: 0, last_provider_event_at: eventCreatedAt || new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", subscription.id);
    if(subscriptionError)return NextResponse.json({error:"Could not activate the verified subscription. Razorpay will retry this event."},{status:500});
    const { error: profileError } = await admin.from("freelancer_profiles").update({ plan: chargedPlanKey, storage_limit: plan.storageLimitBytes, subscription_status: "active", subscription_started_at: start, subscription_expiry: end, subscription_grace_expires_at: new Date(new Date(end).getTime() + 7 * 86400000).toISOString(), billing_period_start: start, billing_period_end: end, subscription_cancel_at_period_end: false, payment_status: "paid", updated_at: new Date().toISOString() }).eq("user_id", subscription.user_id);
    if (profileError) {
      return NextResponse.json({ error: "Could not activate the verified subscription. Razorpay will retry this event." }, { status: 500 });
    }
  } else if (event.event === "subscription.activated" && subscription) {
    // The signed activation notification is recorded, but entitlements still
    // change only on subscription.charged after amount/currency/plan checks.
    // The signed event itself is retained in the webhook audit table.
  } else if (event.event === "payment.failed" && subscription && remotePayment?.id && Number.isFinite(Number(remotePayment.amount))) {
    const { error: paymentError } = await admin.from("subscription_payment_events").upsert({
      subscription_id: subscription.id, user_id: subscription.user_id, provider_payment_id: remotePayment.id,
      amount_inr: Math.round(Number(remotePayment.amount) / 100), currency: remotePayment.currency || "INR", status: "failed",
    }, { onConflict: "provider_payment_id" });
    const grace = new Date(Date.now() + 7 * 86400000).toISOString();
    const { error: countError } = await admin.from("freelancer_subscriptions").update({ status: "past_due", grace_expires_at: grace, failure_count: Number(subscription.failure_count || 0) + 1, last_provider_event_at: eventCreatedAt || new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", subscription.id);
    const { error: profileError } = await admin.from("freelancer_profiles").update({ subscription_status: "pending", subscription_grace_expires_at: grace, payment_status: "failed", updated_at: new Date().toISOString() }).eq("user_id", subscription.user_id).eq("plan", subscription.plan_key);
    if (paymentError || countError || profileError) return NextResponse.json({ error: "Could not record the failed subscription payment." }, { status: 500 });
  } else if (event.event === "subscription.halted" && subscription) {
    const grace = new Date(Date.now() + 7 * 86400000).toISOString();
    const {error:subError}=await admin.from("freelancer_subscriptions").update({ status: "past_due", grace_expires_at: grace, failure_count: 1, last_provider_event_at: eventCreatedAt || new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", subscription.id);
    const {error:profileError}=await admin.from("freelancer_profiles").update({ subscription_status: "pending", subscription_grace_expires_at: grace, payment_status: "failed", updated_at: new Date().toISOString() }).eq("user_id", subscription.user_id);
    if(subError||profileError)return NextResponse.json({error:"Could not record the halted subscription. Razorpay will retry this event."},{status:500});
  } else if ((event.event === "subscription.cancelled" || event.event === "subscription.completed") && subscription) {
    const {data:profile,error:profileLookupError}=await admin.from("freelancer_profiles").select("plan").eq("user_id",subscription.user_id).maybeSingle();
    if(profileLookupError)return NextResponse.json({error:"Could not verify the account's current plan."},{status:500});
    // A delayed cancellation webhook from an old plan must not downgrade a newer active plan.
    if(profile?.plan===subscription.plan_key&&subscription.status==="active"){
      const {error}=await admin.rpc("activate_free_subscription", { p_user_id: subscription.user_id });
      if(error)return NextResponse.json({error:"Could not apply the cancellation. Razorpay will retry this event."},{status:500});
      if (event.event === "subscription.completed") {
        const { error: completedError } = await admin.from("freelancer_subscriptions").update({ status: "completed", last_provider_event_at: eventCreatedAt || new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", subscription.id);
        if (completedError) return NextResponse.json({ error: "Could not record the completed subscription." }, { status: 500 });
      }
    } else {
      const terminalStatus = event.event === "subscription.completed" ? "completed" : "cancelled";
      const {error}=await admin.from("freelancer_subscriptions").update({status:terminalStatus,last_provider_event_at:eventCreatedAt || new Date().toISOString(),updated_at:new Date().toISOString()}).eq("id",subscription.id);
      if(error)return NextResponse.json({error:"Could not record the older subscription cancellation."},{status:500});
      if (event.event === "subscription.completed" && profile?.plan === subscription.plan_key) {
        const { error: freeError } = await admin.rpc("activate_free_subscription", { p_user_id: subscription.user_id });
        if (freeError) return NextResponse.json({ error: "The completed subscription was recorded, but the Free plan could not be applied." }, { status: 500 });
      }
    }
  } else if (event.event === "subscription.pending" && subscription) {
    const {error}=await admin.from("freelancer_subscriptions").update({ status: "past_due", failure_count: Number(subscription.failure_count || 0) + 1, last_provider_event_at:eventCreatedAt || new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", subscription.id);
    if(error)return NextResponse.json({error:"Could not record the pending subscription. Razorpay will retry this event."},{status:500});
  }

  const {error:processedError}=await admin.from("razorpay_webhook_events").update({ processed_at: new Date().toISOString() }).eq("event_id", eventId);
  if(processedError)return NextResponse.json({error:"Webhook was handled, but its receipt could not be finalized."},{status:500});
  return NextResponse.json({ received: true });
}

async function markEventFailed(admin: ReturnType<typeof createAdminClient>, eventId: string) {
  await admin.from("razorpay_webhook_events").update({ processed_at: new Date().toISOString() }).eq("event_id", eventId);
}

async function cancelPreviousRazorpaySubscription(subscriptionId:string){
  try { await razorpayRequest(`/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,"POST",{cancel_at_cycle_end:0}); return true; }
  catch(error){if(/already cancelled|already halted|is not active/i.test(String(error)))return true;console.error("[razorpay/webhook] Previous subscription cancellation failed:",error);return false;}
}
