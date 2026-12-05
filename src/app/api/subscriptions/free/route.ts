import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to change your plan." }, { status: 401 });

  const admin = createAdminClient();
  const { data: profile } = await admin.from("freelancer_profiles").select("plan").eq("user_id", user.id).maybeSingle();
  if (profile?.plan && profile.plan !== "free") {
    const { data: active } = await admin.from("freelancer_subscriptions").select("provider,provider_subscription_id")
      .eq("user_id", user.id).eq("status", "active").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (active?.provider === "razorpay" && active.provider_subscription_id) {
      return NextResponse.json({ error: "Use Cancel plan to schedule your downgrade at the end of the current billing period." }, { status: 409 });
    }
    return NextResponse.json({ error: "A paid plan cannot be downgraded from the browser. Contact support to schedule the change safely." }, { status: 409 });
  }
  const { error } = await admin.rpc("activate_free_subscription", { p_user_id: user.id });
  if (error) return NextResponse.json({ error: "Could not activate the Free plan. Please try again." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
