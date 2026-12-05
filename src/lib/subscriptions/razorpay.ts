import { createHmac, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export const PAID_PLANS = {
  starter: { name: "Starter", monthlyPriceInr: 199, storageLimitBytes: 50_000_000_000, envKey: "RAZORPAY_STARTER_PLAN_ID" },
  pro: { name: "Pro", monthlyPriceInr: 599, storageLimitBytes: 200_000_000_000, envKey: "RAZORPAY_PRO_PLAN_ID" },
} as const;

export type PaidPlanKey = keyof typeof PAID_PLANS;

export function getRazorpayPlanId(planKey: PaidPlanKey) {
  return process.env[PAID_PLANS[planKey].envKey]?.trim() || null;
}

export type ResolvedPaidPlan = {
  planKey: PaidPlanKey;
  name: string;
  monthlyPriceInr: number;
  storageLimitBytes: number;
  razorpayPlanId: string | null;
};

export async function getPaidPlanConfig(admin: SupabaseClient, planKey: PaidPlanKey): Promise<ResolvedPaidPlan | null> {
  const { data: row } = await admin
    .from("subscription_plans")
    .select("plan_key,name,monthly_price_inr,storage_limit_bytes,is_active,is_custom,razorpay_plan_id")
    .eq("plan_key", planKey)
    .maybeSingle();
  if (!row?.is_active || row.is_custom) return null;
  const monthlyPriceInr = Number(row.monthly_price_inr);
  const storageLimitBytes = Number(row.storage_limit_bytes);
  if (!Number.isFinite(monthlyPriceInr) || monthlyPriceInr <= 0 || !Number.isFinite(storageLimitBytes) || storageLimitBytes <= 0) {
    return null;
  }
  return {
    planKey,
    name: row.name || PAID_PLANS[planKey].name,
    monthlyPriceInr,
    storageLimitBytes,
    razorpayPlanId: getRazorpayPlanId(planKey) || row.razorpay_plan_id?.trim() || null,
  };
}

export function getRazorpayCredentials() {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  return keyId && keySecret ? { keyId, keySecret } : null;
}

export function verifyCheckoutSignature(paymentId: string, subscriptionId: string, signature: string) {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret || !/^[a-f\d]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(`${paymentId}|${subscriptionId}`).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export async function razorpayRequest<T = Record<string, unknown>>(
  path: string,
  method: "GET" | "POST" | "PATCH" = "GET",
  body?: unknown,
) {
  const credentials = getRazorpayCredentials();
  if (!credentials) throw new Error("RAZORPAY_NOT_CONFIGURED");
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString("base64")}`,
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: "no-store",
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = data?.error?.description || `Razorpay request failed (${response.status}).`;
    throw new Error(`RAZORPAY_${response.status}:${message}`);
  }
  return data as T;
}
