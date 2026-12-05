import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPaidPlanConfig, razorpayRequest } from "@/lib/subscriptions/razorpay";

const requestSchema = z.object({ plan_key: z.enum(["starter", "pro"]) });

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to change your plan." }, { status: 401 });
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid paid plan." }, { status: 400 });

  const admin = createAdminClient();
  const [{ data: current }, { data: profile }, targetPlan] = await Promise.all([
    admin.from("freelancer_subscriptions").select("id,plan_key,status,provider,provider_subscription_id,monthly_price_inr,cancel_at_period_end,pending_plan_key")
      .eq("user_id", user.id).eq("status", "active").eq("provider", "razorpay").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("freelancer_profiles").select("plan,subscription_expiry").eq("user_id", user.id).maybeSingle(),
    getPaidPlanConfig(admin, parsed.data.plan_key),
  ]);
  const nextPlanId = targetPlan?.razorpayPlanId || null;
  if (!profile || !current?.provider_subscription_id || !targetPlan || !nextPlanId) {
    return NextResponse.json({ error: "A live paid subscription and configured Razorpay plan are required to schedule a plan change." }, { status: 409 });
  }
  if (profile.plan === targetPlan.planKey) return NextResponse.json({ error: "This is already your current plan." }, { status: 409 });
  if (current.pending_plan_key) return NextResponse.json({ error: "A plan change is already scheduled. Cancel it before scheduling another change." }, { status: 409 });
  if (targetPlan.monthlyPriceInr >= Number(current.monthly_price_inr)) {
    return NextResponse.json({ error: "This option is not a downgrade. Choose it through the regular checkout flow." }, { status: 409 });
  }
  if (current.cancel_at_period_end) return NextResponse.json({ error: "This subscription is already scheduled to cancel. Contact support before changing that schedule." }, { status: 409 });

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return NextResponse.json({ error: "Subscription changes are unavailable until Razorpay is configured." }, { status: 503 });
  let providerData;
  try {
    providerData = await razorpayRequest<Record<string, unknown>>(`/subscriptions/${encodeURIComponent(current.provider_subscription_id)}`, "PATCH", { plan_id: nextPlanId, schedule_change_at: "cycle_end", customer_notify: 1 });
  } catch (error) {
    console.error("[subscriptions/change] Provider rejected scheduled plan change:", error);
    return NextResponse.json({ error: "Razorpay could not schedule this change for the current subscription. Your existing plan remains active. Contact support if you need help." }, { status: 409 });
  }

  const providerDate = Number(providerData?.schedule_change_at);
  const effectiveAt = Number.isFinite(providerDate) && providerDate > 0 ? new Date(providerDate * 1000).toISOString() : profile.subscription_expiry || null;
  const { error } = await admin.from("freelancer_subscriptions").update({
    pending_plan_key: targetPlan.planKey,
    pending_monthly_price_inr: targetPlan.monthlyPriceInr,
    pending_storage_limit: targetPlan.storageLimitBytes,
    pending_razorpay_plan_id: nextPlanId,
    scheduled_change_at: effectiveAt,
    updated_at: new Date().toISOString(),
  }).eq("id", current.id);
  if (error) {
    let rolledBack = false;
    try { await razorpayRequest(`/subscriptions/${encodeURIComponent(current.provider_subscription_id)}/cancel_scheduled_changes`, "POST"); rolledBack = true; } catch { /* provider schedule needs reconciliation */ }
    console.error("[subscriptions/change] Provider accepted schedule but local record failed:", error.message);
    return NextResponse.json({ error: rolledBack ? "Could not save the change, so Pay2Unlock cancelled the provider schedule. Your current plan remains unchanged." : "Razorpay accepted the change, but Pay2Unlock could not save or cancel it. Contact support before making another subscription change." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, plan_key: targetPlan.planKey, scheduled_change_at: effectiveAt });
}
