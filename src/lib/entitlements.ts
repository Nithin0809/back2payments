import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type SubscriptionProfileState = {
  plan: string;
  subscription_status: string;
  subscription_expiry?: string | null;
  subscription_grace_expires_at?: string | null;
};

export type PlanEntitlementsRow = {
  plan_key: string;
  max_file_size_bytes: number | string | null;
  monthly_delivery_limit: number | null;
  active_delivery_limit: number | null;
  max_link_expiry_days: number | null;
  preview_tier: string;
  payment_reminders: boolean;
  download_tracking: boolean;
  analytics_tier: string;
  remove_branding: boolean;
  custom_branding: boolean;
  download_controls: boolean;
  client_activity: boolean;
  priority_support: boolean;
  team_accounts: boolean;
  team_seat_limit: number | null;
  api_access: boolean;
};

const ENTITLEMENT_COLUMNS =
  "plan_key,max_file_size_bytes,monthly_delivery_limit,active_delivery_limit,max_link_expiry_days,preview_tier,payment_reminders,download_tracking,analytics_tier,remove_branding,custom_branding,download_controls,client_activity,priority_support,team_accounts,team_seat_limit,api_access";

export function isSubscriptionActive(profile: SubscriptionProfileState | null | undefined, nowMs = Date.now()) {
  if (!profile) return false;
  if (profile.plan === "free") return profile.subscription_status === "active";
  if (profile.subscription_status !== "active") return false;
  return !profile.subscription_expiry || new Date(profile.subscription_expiry).getTime() > nowMs;
}

export async function getEffectiveAccountEntitlements(admin: SupabaseClient, userId: string) {
  const { data: profile } = await admin
    .from("freelancer_profiles")
    .select("plan,subscription_status,subscription_expiry,subscription_grace_expires_at")
    .eq("user_id", userId)
    .maybeSingle();

  const active = isSubscriptionActive(profile as SubscriptionProfileState | null);
  const effectivePlanKey = active && profile?.plan ? profile.plan : "free";
  const { data: plan } = await admin
    .from("subscription_plans")
    .select(ENTITLEMENT_COLUMNS)
    .eq("plan_key", effectivePlanKey)
    .eq("is_active", true)
    .maybeSingle();

  return {
    profile: profile as SubscriptionProfileState | null,
    active,
    effectivePlanKey,
    plan: plan as PlanEntitlementsRow | null,
  };
}
