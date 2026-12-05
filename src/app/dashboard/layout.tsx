import DashboardNav from "./nav";
import { requireUser } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requireUser();
  const admin = createAdminClient();
  const { error } = await admin.rpc("expire_subscription_if_due", { p_user_id: user.id });
  if (error) console.error("[dashboard] Subscription expiry check failed:", error.message);

  return (
    <div className="dashboard">
      <DashboardNav email={user.email || "Creator"} isAdmin={isAdminEmail(user.email)} />
      <div className="mainarea">
        <header className="topbar"><span>Creator workspace</span><span>Private files · Secure handoff</span></header>
        {children}
      </div>
    </div>
  );
}
