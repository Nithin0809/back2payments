import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import SupportPanel from "./support-panel";

export const metadata = { title: "Support — Pay2Unlock" };

export default async function SupportPage() {
  const { supabase, user } = await requireUser();
  const admin = createAdminClient();
  const { data: profile } = await supabase.from("freelancer_profiles").select("plan").eq("user_id", user.id).maybeSingle();
  const { data: plan } = profile?.plan ? await admin.from("subscription_plans").select("priority_support").eq("plan_key", profile.plan).maybeSingle() : { data: null };
  return <main className="content"><div className="pagehead"><div><h1>Support</h1><p>Send a request and track its status from your account.</p></div></div><SupportPanel priority={Boolean(plan?.priority_support)} /></main>;
}
