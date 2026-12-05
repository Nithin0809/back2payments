import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const admin = createAdminClient();
  const { data: owner } = await admin.from("freelancer_profiles").select("user_id,plan,subscription_status,subscription_expiry")
    .eq("user_id", user.id).eq("plan", "business").eq("subscription_status", "active").maybeSingle();
  let ownerId = owner && (!owner.subscription_expiry || new Date(owner.subscription_expiry) > new Date()) ? owner.user_id : null;
  if (!ownerId) {
    const { data } = await admin.rpc("active_business_team_owner", { p_member_user_id: user.id });
    ownerId = typeof data === "string" ? data : null;
  }
  if (!ownerId) return NextResponse.json({ error: "An active Business workspace is required." }, { status: 403 });
  const { data: projects, error } = await admin.from("projects")
    .select("id,title,price,currency,status,created_at,files(id,name,size_bytes),delivery_links(is_active,expires_at,view_count),payment_requests(status,payment_submissions(status))")
    .eq("owner_id", ownerId).order("created_at", { ascending: false }).limit(200);
  if (error) return NextResponse.json({ error: "Could not load the shared workspace." }, { status: 500 });
  if (user.id !== ownerId) {
    const { error: activityError } = await admin.from("business_team_activity").insert({ owner_id: ownerId, actor_user_id: user.id, action: "workspace_viewed", metadata: {} });
    if (activityError) console.error("[team/workspace] Could not record view:", activityError.message);
  }
  return NextResponse.json({ projects: projects || [] });
}
