import { NextResponse } from "next/server";

// Legacy manual subscription review is intentionally closed. Paid subscriptions can
// only activate after the server verifies Razorpay's signed webhook.
export async function POST() {
  return NextResponse.json({ error: "Manual subscription approval is disabled. Subscription activation requires a verified Razorpay charge event." }, { status: 410 });
}
