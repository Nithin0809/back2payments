import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { razorpayRequest, verifyCheckoutSignature } from "@/lib/subscriptions/razorpay";

const bodySchema = z.object({
  razorpay_payment_id: z.string().min(8).max(100),
  razorpay_subscription_id: z.string().min(8).max(100),
  razorpay_signature: z.string().regex(/^[a-f\d]{64}$/i),
});

type ProviderPayment = { id?: string; subscription_id?: string; status?: string };

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in to verify this checkout." }, { status: 401 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Razorpay returned invalid checkout details." }, { status: 400 });
  const { razorpay_payment_id: paymentId, razorpay_subscription_id: subscriptionId, razorpay_signature: signature } = parsed.data;
  if (!verifyCheckoutSignature(paymentId, subscriptionId, signature)) {
    return NextResponse.json({ error: "Razorpay checkout signature could not be verified." }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: subscription, error } = await admin.from("freelancer_subscriptions")
    .select("id,status,user_id,provider_subscription_id").eq("user_id", user.id).eq("provider", "razorpay")
    .eq("provider_subscription_id", subscriptionId).maybeSingle();
  if (error) return NextResponse.json({ error: "Could not find your subscription record." }, { status: 500 });
  if (!subscription) return NextResponse.json({ error: "This checkout does not belong to your account." }, { status: 404 });

  try {
    const payment = await razorpayRequest<ProviderPayment>(`/payments/${encodeURIComponent(paymentId)}`);
    if (payment.id !== paymentId || payment.subscription_id !== subscriptionId) {
      return NextResponse.json({ error: "Razorpay payment does not match this subscription." }, { status: 409 });
    }
  } catch (providerError) {
    console.error("[subscriptions/verify] Could not confirm the callback payment with Razorpay.", providerError);
    return NextResponse.json({ error: "Razorpay could not confirm the checkout yet. Check again in a moment." }, { status: 502 });
  }

  // A valid browser callback is only a receipt. The signed webhook is the sole
  // authority that records charges and changes subscription entitlements.
  return NextResponse.json({ ok: true, status: subscription.status, activation: "awaiting_verified_webhook" });
}
