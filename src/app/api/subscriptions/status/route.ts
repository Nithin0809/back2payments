import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to check your subscription." }, { status: 401 });
  const admin = createAdminClient();
  await admin.rpc("expire_subscription_if_due", { p_user_id: user.id });
  const [{ data: profile, error: profileError }, { data: subscription, error: subscriptionError }] = await Promise.all([
    admin.from("freelancer_profiles").select("plan,storage_limit,storage_used,subscription_status,subscription_expiry,payment_status").eq("user_id", user.id).maybeSingle(),
    admin.from("freelancer_subscriptions").select("id,plan_key,status,started_at,expires_at,cancel_at_period_end").eq("user_id", user.id)
      .eq("provider", "razorpay").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (profileError || subscriptionError) return NextResponse.json({ error: "Could not load your subscription status." }, { status: 500 });
  return NextResponse.json({ profile, subscription });
}
