import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to manage your plan." }, { status: 401 });
  const admin = createAdminClient();
  const { data: subscription, error } = await admin.from("freelancer_subscriptions")
    .select("id,provider_subscription_id,pending_plan_key").eq("user_id", user.id).eq("provider", "razorpay")
    .eq("status", "active").not("pending_plan_key", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) return NextResponse.json({ error: "Could not check the scheduled plan change." }, { status: 500 });
  if (!subscription?.provider_subscription_id || !subscription.pending_plan_key) return NextResponse.json({ error: "There is no scheduled plan change to cancel." }, { status: 404 });
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return NextResponse.json({ error: "Plan changes are unavailable until Razorpay is configured." }, { status: 503 });
  const response = await fetch(`https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(subscription.provider_subscription_id)}/cancel_scheduled_changes`, {
    method: "POST", headers: { authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}` }, cache: "no-store",
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    console.error("[subscriptions/change/cancel] Provider rejected change cancellation:", response.status, detail?.error?.description || "No provider detail");
    return NextResponse.json({ error: "Razorpay could not cancel the scheduled change. Your plan remains unchanged." }, { status: 502 });
  }
  const { error: clearError } = await admin.from("freelancer_subscriptions").update({ pending_plan_key: null, pending_monthly_price_inr: null, pending_storage_limit: null, pending_razorpay_plan_id: null, scheduled_change_at: null, updated_at: new Date().toISOString() }).eq("id", subscription.id);
  if (clearError) return NextResponse.json({ error: "The provider cancelled the scheduled change, but Pay2Unlock could not update its record. Contact support." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
