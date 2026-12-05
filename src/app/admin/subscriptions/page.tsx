import { requireAdmin } from "@/lib/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import AdminSubscriptionsPanel, { type AdminPlan, type AdminSubscription } from "./panel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Subscription admin — Pay2Unlock" };

export default async function AdminSubscriptionsPage() {
  await requireAdmin();
  const admin = createAdminClient();
  const [plansResult, subscriptionsResult, usersResult] = await Promise.all([
    admin.from("subscription_plans")
      .select("plan_key,name,monthly_price_inr,storage_limit_bytes,description,is_active,is_custom,sort_order,max_file_size_bytes,monthly_delivery_limit,active_delivery_limit,max_link_expiry_days,preview_tier,payment_reminders,download_tracking,analytics_tier,remove_branding,custom_branding,download_controls,client_activity,priority_support,team_accounts,team_seat_limit,api_access")
      .order("sort_order"),
    admin.from("freelancer_subscriptions")
      .select("id,user_id,plan_key,status,monthly_price_inr,storage_limit,started_at,expires_at,created_at")
      .order("created_at", { ascending: false }).limit(100),
    admin.from("users").select("id,email,full_name"),
  ]);

  for (const [label, result] of [["plans", plansResult], ["subscriptions", subscriptionsResult], ["users", usersResult]] as const) {
    if (result.error) console.error(`[admin/subscriptions] Failed to load ${label}:`, result.error.message);
  }
  const users = Object.fromEntries((usersResult.data || []).map((user) => [user.id, { email: user.email || "", full_name: user.full_name || "" }]));

  return (
    <main className="content">
      <div className="pagehead"><div><h1>Subscription administration</h1><p>Configure plan entitlements and review subscription history. Razorpay Test Mode plan IDs are loaded from server environment variables.</p></div></div>
      <AdminSubscriptionsPanel
        plans={(plansResult.data as AdminPlan[] | null) || []}
        subscriptions={(subscriptionsResult.data as AdminSubscription[] | null) || []}
        users={users}
        loadError={[plansResult, subscriptionsResult, usersResult].some((result) => result.error) ? "Some admin records could not be loaded. Refresh the page or review the server logs." : ""}
      />
    </main>
  );
}
