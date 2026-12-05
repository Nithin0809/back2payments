import Link from "next/link";
import { Check, HardDrive } from "lucide-react";
import { MarketingFooter, MarketingHeader } from "@/components/public-site";
import { createClient } from "@/lib/supabase/server";

type Plan = {
  plan_key: string;
  name: string;
  monthly_price_inr: number | null;
  storage_limit_bytes: number | string | null;
  description: string;
  is_custom: boolean;
};

export const metadata = {
  title: "Pricing & storage plans — Pay2Unlock",
  description: "Compare Pay2Unlock storage plans. Client UPI payments go directly to the freelancer and are verified manually.",
};

function formatStorage(value: number | string | null) {
  if (value === null) return "Custom storage";
  return `${(Number(value) / 1_000_000_000).toLocaleString("en-IN", { maximumFractionDigits: 1 })} GB storage`;
}

export default async function PricingPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("subscription_plans")
    .select("plan_key,name,monthly_price_inr,storage_limit_bytes,description,is_custom")
    .eq("is_active", true).order("sort_order");
  if (error) console.error("[pricing] Could not load subscription plans:", error.message);
  const previewPlans: Plan[] = [
    { plan_key: "free", name: "Free", monthly_price_inr: 0, storage_limit_bytes: 2_000_000_000, description: "2 GB storage for getting started.", is_custom: false },
    { plan_key: "starter", name: "Starter", monthly_price_inr: 199, storage_limit_bytes: 50_000_000_000, description: "50 GB storage for regular client work.", is_custom: false },
    { plan_key: "pro", name: "Pro", monthly_price_inr: 599, storage_limit_bytes: 200_000_000_000, description: "200 GB storage for frequent deliveries.", is_custom: false },
    { plan_key: "business", name: "Business", monthly_price_inr: null, storage_limit_bytes: null, description: "Custom storage and pricing for teams.", is_custom: true },
  ];
  const isPreview = Boolean(error && process.env.NODE_ENV === "development");
  const plans = (data || (isPreview ? previewPlans : [])) as Plan[];

  return (
    <main className="marketing-shell">
      <MarketingHeader />
      <section className="public-pricing wrap">
        <span className="eyebrow-light">PRICING & STORAGE</span>
        <h1>Room for every stage of your work.</h1>
        <p>Subscriptions pay for Pay2Unlock storage. Client project payments still go directly to you; Pay2Unlock does not deduct a fee from them.</p>
        {error && !isPreview ? <div className="pricing-load-error" role="alert">Plans could not be loaded right now. Please try again later.</div> : (
          <div className="public-plan-grid">
            {plans.map((plan) => (
              <article className={`public-plan-card ${plan.plan_key === "pro" ? "featured" : ""}`} key={plan.plan_key}>
                {plan.plan_key === "pro" && <span className="plan-popular">POPULAR</span>}
                <h2>{plan.name}</h2>
                <div className="public-plan-price">{plan.monthly_price_inr === null ? "Custom" : `₹${Number(plan.monthly_price_inr).toLocaleString("en-IN")}`}<small>{plan.monthly_price_inr === null ? "" : " / month"}</small></div>
                <p className="public-plan-storage"><HardDrive size={16} />{formatStorage(plan.storage_limit_bytes)}</p>
                <p>{plan.description}</p>
                <ul><li><Check size={15} />Private file storage</li><li><Check size={15} />Watermarked client previews</li><li><Check size={15} />Manual UPI payment verification</li></ul>
                {plan.is_custom ? <a className="btn" href="mailto:allenithin14@gmail.com?subject=Pay2Unlock%20Business%20plan">Contact us</a> : <Link className={plan.plan_key === "pro" ? "btn btn-primary" : "btn"} href="/signup">Get started</Link>}
              </article>
            ))}
          </div>
        )}
        {isPreview && <p className="pricing-preview-note" role="status">Development preview: sample plans are shown because the billing database is not connected locally.</p>}
        <div className="notice public-pricing-note">Storage subscriptions are billed monthly via Razorpay Checkout and activate only after a verified Razorpay charge webhook. Client project payments stay separate: they go directly to the freelancer’s UPI account and are verified manually by the freelancer.</div>
      </section>
      <MarketingFooter />
    </main>
  );
}
