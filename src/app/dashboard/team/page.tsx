import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { isSubscriptionActive } from "@/lib/entitlements";
import TeamPanel from "./team-panel";

export const metadata = { title: "Team workspace — Pay2Unlock" };

export default async function TeamPage() {
  const { supabase, user } = await requireUser();
  const admin = createAdminClient();
  const { data: profile } = await supabase.from("freelancer_profiles").select("plan,subscription_status,subscription_expiry").eq("user_id", user.id).maybeSingle();
  const isBusinessOwner = profile?.plan === "business" && isSubscriptionActive(profile);
  const { data: ownerId } = isBusinessOwner ? { data: null } : await admin.rpc("active_business_team_owner", { p_member_user_id: user.id });
  const { data: plan } = isBusinessOwner ? await admin.from("subscription_plans").select("team_accounts").eq("plan_key", "business").maybeSingle()
    : ownerId ? await admin.from("subscription_plans").select("team_accounts").eq("plan_key", "business").maybeSingle() : { data: null };
  return <main className="content"><div className="pagehead"><div><h1>Team workspace</h1><p>Share delivery overview with invited teammates. Original files and payment decisions remain controlled by the freelancer account owner.</p></div></div><TeamPanel enabled={Boolean(isBusinessOwner || (ownerId && plan?.team_accounts))} owner={isBusinessOwner} email={user.email || ""} /></main>;
}
