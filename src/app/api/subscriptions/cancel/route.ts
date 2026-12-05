import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { razorpayRequest } from "@/lib/subscriptions/razorpay";

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) return NextResponse.json({ error: "Subscription cancellation is unavailable until billing is configured." }, { status: 503 });
  const admin = createAdminClient();
  const { data: subscription } = await admin.from("freelancer_subscriptions")
    .select("id,provider_subscription_id,status").eq("user_id", user.id).eq("provider", "razorpay").in("status", ["active", "past_due"])
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!subscription?.provider_subscription_id) return NextResponse.json({ error: "No active Razorpay subscription was found." }, { status: 404 });
  let result: { current_end?: number };
  try {
    result = await razorpayRequest<{ current_end?: number }>(`/subscriptions/${encodeURIComponent(subscription.provider_subscription_id)}/cancel`, "POST", { cancel_at_cycle_end: 1 });
  } catch (error) {
    console.error("[subscriptions/cancel] Razorpay cancellation failed:", error);
    return NextResponse.json({ error: "Razorpay could not schedule cancellation. Your subscription remains unchanged." }, { status: 502 });
  }
  const { error: subscriptionError } = await admin.from("freelancer_subscriptions").update({ cancel_at_period_end: true, updated_at: new Date().toISOString() }).eq("id", subscription.id);
  const { error: profileError } = await admin.from("freelancer_profiles").update({ subscription_cancel_at_period_end: true, updated_at: new Date().toISOString() }).eq("user_id", user.id);
  if (subscriptionError || profileError) {
    console.error("[subscriptions/cancel] Razorpay accepted cancellation but local state did not update:", subscriptionError?.message || profileError?.message);
    return NextResponse.json({ error: "Razorpay scheduled cancellation, but Pay2Unlock could not update the account. Contact support before changing this subscription." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, cancel_at_period_end: true, ends_at: result?.current_end ? new Date(result.current_end * 1000).toISOString() : null });
}
