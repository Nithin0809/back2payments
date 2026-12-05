import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to view payment history." }, { status: 401 });
  const { data, error } = await supabase.from("subscription_payment_events")
    .select("id,provider_payment_id,amount_inr,currency,status,created_at")
    .eq("user_id", user.id).order("created_at", { ascending: false }).limit(100);
  if (error) {
    console.error("[subscriptions/payments] Could not load payment history:", error.message);
    return NextResponse.json({ error: "Could not load subscription payment history." }, { status: 500 });
  }
  return NextResponse.json({ payments: data || [] });
}
