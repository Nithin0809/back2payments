import { requireUser } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import BillingPanel, { type BillingCharge, type BillingPlan, type BillingSubscription } from "./billing-panel";

type Profile = {
  plan: string;
  storage_limit: number | string;
  storage_used: number | string;
  subscription_status: string;
  subscription_started_at: string | null;
  subscription_expiry: string | null;
  subscription_grace_expires_at: string | null;
  payment_status: string;
  subscription_cancel_at_period_end: boolean;
};

export const metadata = { title: "Plan & storage — Pay2Unlock" };

export default async function BillingPage() {
  const { supabase, user } = await requireUser();
  const admin = createAdminClient();
  await admin.rpc("expire_subscription_if_due", { p_user_id: user.id });

  const [profileResult, plansResult, subscriptionsResult, chargesResult] = await Promise.all([
    supabase.from("freelancer_profiles")
      .select("plan,storage_limit,storage_used,subscription_status,subscription_started_at,subscription_expiry,subscription_grace_expires_at,payment_status,subscription_cancel_at_period_end")
      .eq("user_id", user.id).single(),
    supabase.from("subscription_plans")
      .select("plan_key,name,monthly_price_inr,storage_limit_bytes,description,is_custom,sort_order,max_file_size_bytes,monthly_delivery_limit,active_delivery_limit,max_link_expiry_days,preview_tier,payment_reminders,download_tracking,analytics_tier,remove_branding,custom_branding,download_controls,client_activity,team_accounts,api_access")
      .eq("is_active", true).order("sort_order"),
    supabase.from("freelancer_subscriptions")
      .select("id,plan_key,status,monthly_price_inr,storage_limit,started_at,expires_at,created_at,cancel_at_period_end,pending_plan_key,scheduled_change_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(20),
    supabase.from("subscription_payment_events").select("id,provider_payment_id,amount_inr,currency,status,created_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(20),
  ]);

  if (profileResult.error) console.error("[billing] Could not load freelancer storage profile:", profileResult.error.message);
  if (plansResult.error) console.error("[billing] Could not load subscription plans:", plansResult.error.message);
  if (subscriptionsResult.error) console.error("[billing] Could not load subscription history:", subscriptionsResult.error.message);
  if (chargesResult.error) console.error("[billing] Could not load subscription charges:", chargesResult.error.message);

  return (
    <main className="content">
      <div className="pagehead">
        <div>
          <h1>Plan & storage</h1>
          <p>Manage your Pay2Unlock storage plan and subscription payments.</p>
        </div>
      </div>
      <BillingPanel
        profile={(profileResult.data as Profile | null) ?? null}
        plans={(plansResult.data as BillingPlan[] | null) ?? []}
        subscriptions={(subscriptionsResult.data as BillingSubscription[] | null) ?? []}
        charges={(chargesResult.data as BillingCharge[] | null) ?? []}
        loadError={profileResult.error || plansResult.error || subscriptionsResult.error || chargesResult.error ? "Billing details could not be loaded. Refresh the page or contact support if this continues." : ""}
      />
    </main>
  );
}
