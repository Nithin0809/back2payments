import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getEffectiveAccountEntitlements } from "@/lib/entitlements";
import SupportPanel from "./support-panel";

export const metadata = { title: "Support — Pay2Unlock" };

export default async function SupportPage() {
  const { user } = await requireUser();
  const admin = createAdminClient();
  const { plan } = await getEffectiveAccountEntitlements(admin, user.id);
  return <main className="content"><div className="pagehead"><div><h1>Support</h1><p>Send a request and track its status from your account.</p></div></div><SupportPanel priority={Boolean(plan?.priority_support)} /></main>;
}
