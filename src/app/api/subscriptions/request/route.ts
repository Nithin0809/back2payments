import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getPaidPlanConfig, getRazorpayCredentials, type PaidPlanKey, razorpayRequest } from "@/lib/subscriptions/razorpay";

const schema = z.object({ plan_key: z.enum(["starter", "pro"]) });

type RazorpaySubscription = { id?: string; status?: string };

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to start a subscription." }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a supported subscription plan." }, { status: 400 });

  const planKey: PaidPlanKey = parsed.data.plan_key;
  const credentials = getRazorpayCredentials();
  const admin = createAdminClient();
  const [config, { data: profile, error: profileError }] = await Promise.all([
    getPaidPlanConfig(admin, planKey),
    admin.from("freelancer_profiles").select("plan,subscription_status,subscription_expiry").eq("user_id", user.id).maybeSingle(),
  ]);
  if (profileError) return NextResponse.json({ error: "Could not load your subscription details. Please retry." }, { status: 500 });
  if (!config) return NextResponse.json({ error: "This plan is not available for online billing." }, { status: 503 });
  if (!config.razorpayPlanId || !credentials) {
    return NextResponse.json({ error: "Razorpay billing is not fully configured. Please contact support; no payment has been taken." }, { status: 503 });
  }
  if (!profile) return NextResponse.json({ error: "Your freelancer profile is not ready. Complete account setup first." }, { status: 409 });

  const hasActivePaidPlan =
    profile.plan !== "free" &&
    profile.subscription_status === "active" &&
    (!profile.subscription_expiry || new Date(profile.subscription_expiry).getTime() > Date.now());
  if (profile.plan === planKey && hasActivePaidPlan) {
    return NextResponse.json({ error: "This plan is already active on your account." }, { status: 409 });
  }
  const { data: pastDue, error: pastDueError } = await admin.from("freelancer_subscriptions")
    .select("id").eq("user_id", user.id).eq("provider", "razorpay").eq("status", "past_due").limit(1).maybeSingle();
  if (pastDueError) return NextResponse.json({ error: "Could not check for an unresolved subscription." }, { status: 500 });
  if (pastDue) return NextResponse.json({ error: "An existing Razorpay subscription has a failed or overdue payment. Resolve or cancel it before starting another subscription." }, { status: 409 });

  const { data: existing, error: existingError } = await admin.from("freelancer_subscriptions")
    .select("id,provider_subscription_id,status,monthly_price_inr,storage_limit")
    .eq("user_id", user.id).eq("provider", "razorpay").eq("plan_key", planKey).eq("status", "pending")
    .not("provider_subscription_id", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (existingError) return NextResponse.json({ error: "Could not check for an existing checkout." }, { status: 500 });
  if (
    existing?.provider_subscription_id &&
    Number(existing.monthly_price_inr) === config.monthlyPriceInr &&
    Number(existing.storage_limit) === config.storageLimitBytes
  ) {
    try {
      const current = await razorpayRequest<RazorpaySubscription>(`/subscriptions/${encodeURIComponent(existing.provider_subscription_id)}`);
      if (current.id && ["created", "authenticated", "pending"].includes(current.status || "")) {
        return NextResponse.json({ subscription_id: current.id, key_id: credentials.keyId, plan_name: config.name, amount_inr: config.monthlyPriceInr, email: user.email });
      }
    } catch (error) {
      console.warn("[subscriptions/request] Existing Razorpay checkout is no longer available.", error);
    }
  }

  let checkout: RazorpaySubscription;
  try {
    checkout = await razorpayRequest<RazorpaySubscription>("/subscriptions", "POST", {
      plan_id: config.razorpayPlanId,
      total_count: 120,
      quantity: 1,
      customer_notify: 1,
      notes: { user_id: user.id, plan_key: planKey },
    });
  } catch (error) {
    console.error("[subscriptions/request] Razorpay subscription creation failed.", error);
    return NextResponse.json({ error: "Razorpay could not start checkout. Please retry later." }, { status: 502 });
  }
  if (!checkout?.id) return NextResponse.json({ error: "Razorpay returned an invalid subscription response." }, { status: 502 });

  const { error: insertError } = await admin.from("freelancer_subscriptions").insert({
    user_id: user.id,
    plan_key: planKey,
    status: "pending",
    monthly_price_inr: config.monthlyPriceInr,
    storage_limit: config.storageLimitBytes,
    provider: "razorpay",
    provider_subscription_id: checkout.id,
  });
  if (insertError) {
    try { await razorpayRequest(`/subscriptions/${encodeURIComponent(checkout.id)}/cancel`, "POST", { cancel_at_cycle_end: 0 }); }
    catch (cancelError) { console.error("[subscriptions/request] Could not cancel unrecorded Razorpay subscription.", cancelError); }
    console.error("[subscriptions/request] Could not save subscription metadata:", insertError.message);
    return NextResponse.json({ error: "Checkout could not be safely prepared. No plan was activated; please contact support if a Razorpay checkout appeared." }, { status: 500 });
  }
  if (!hasActivePaidPlan) {
    const { error: profileUpdateError } = await admin.from("freelancer_profiles")
      .update({ payment_status: "pending", updated_at: new Date().toISOString() }).eq("user_id", user.id);
    if (profileUpdateError) console.error("[subscriptions/request] Could not update payment status:", profileUpdateError.message);
  }

  return NextResponse.json({ subscription_id: checkout.id, key_id: credentials.keyId, plan_name: config.name, amount_inr: config.monthlyPriceInr, email: user.email });
}
