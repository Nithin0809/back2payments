"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Clock3, HardDrive, LoaderCircle, ShieldCheck, TriangleAlert } from "lucide-react";
import { formatMoney } from "@/lib/utils";

const GB = 1_000_000_000;

type RazorpayCheckoutResponse = {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
};
type RazorpayCheckoutOptions = {
  key: string;
  subscription_id: string;
  name: string;
  description: string;
  prefill?: { email?: string };
  theme?: { color: string };
  modal?: { ondismiss?: () => void };
  handler: (response: RazorpayCheckoutResponse) => void | Promise<void>;
};
type RazorpayCheckoutError = { error?: { description?: string; reason?: string } };
type RazorpayCheckoutInstance = { open: () => void; on: (event: "payment.failed", callback: (event: RazorpayCheckoutError) => void) => void };

declare global {
  interface Window { Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayCheckoutInstance }
}

function loadRazorpayCheckout() {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.head.append(script);
  });
}

export type BillingPlan = {
  plan_key: string;
  name: string;
  monthly_price_inr: number | null;
  storage_limit_bytes: number | string | null;
  description: string;
  is_custom: boolean;
  sort_order: number;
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
  team_accounts: boolean;
  api_access: boolean;
};
export type BillingSubscription = {
  id: string;
  plan_key: string;
  status: string;
  monthly_price_inr: number;
  storage_limit: number | string;
  started_at: string | null;
  expires_at: string | null;
  created_at: string;
  cancel_at_period_end?: boolean;
  pending_plan_key?: string | null;
  scheduled_change_at?: string | null;
};
export type BillingCharge = {
  id: string;
  provider_payment_id: string;
  amount_inr: number;
  currency: string;
  status: string;
  created_at: string;
};
type Profile = {
  plan: string;
  storage_limit: number | string;
  storage_used: number | string;
  subscription_status: string;
  subscription_started_at: string | null;
  subscription_expiry: string | null;
  subscription_grace_expires_at: string | null;
  payment_status: string;
  subscription_cancel_at_period_end?: boolean;
} | null;

function formatBytes(value: number | string | null | undefined) {
  const bytes = Math.max(0, Number(value || 0));
  if (bytes >= GB) return `${(bytes / GB).toFixed(bytes % GB === 0 ? 0 : 1)} GB`;
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`;
  return `${bytes} B`;
}

function displayDate(value: string | null) {
  return value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
}

function statusStyle(status: string) {
  if (status === "approved" || status === "active") return { background: "#22c55e18", color: "#68dc8a" };
  if (status === "rejected" || status === "expired" || status === "cancelled") return { background: "#ef44441c", color: "#fb8585" };
  return { background: "#f59e0b1c", color: "#facc66" };
}

export default function BillingPanel({
  profile,
  plans,
  subscriptions,
  charges,
  loadError,
}: {
  profile: Profile;
  plans: BillingPlan[];
  subscriptions: BillingSubscription[];
  charges: BillingCharge[];
  loadError: string;
}) {
  const router = useRouter();
  const [selectedKey, setSelectedKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const currentPlan = profile?.plan || "free";
  const currentStatus = profile?.subscription_status || "active";
  const used = Number(profile?.storage_used || 0);
  const limit = Number(profile?.storage_limit || 0);
  const percentage = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const overLimit = used > limit;
  const nearLimit = percentage >= 80;
  const pendingChange = useMemo(() => subscriptions.find((item) => item.status === "active" && Boolean(item.pending_plan_key)), [subscriptions]);
  const selectedPlan = useMemo(() => plans.find((plan) => plan.plan_key === selectedKey), [plans, selectedKey]);
  const activePlan = plans.find((plan) => plan.plan_key === currentPlan);
  const isDowngrade = Boolean(
    currentStatus === "active" &&
    selectedPlan?.monthly_price_inr !== null &&
    selectedPlan?.monthly_price_inr !== undefined &&
    activePlan?.monthly_price_inr !== null &&
    activePlan?.monthly_price_inr !== undefined &&
    selectedPlan.monthly_price_inr < activePlan.monthly_price_inr,
  );

  async function waitForWebhookActivation(targetPlanKey: string, targetPlanName: string) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const statusResponse = await fetch("/api/subscriptions/status", { cache: "no-store" });
      const statusData = await statusResponse.json().catch(() => null);
      if (statusResponse.ok && statusData?.profile?.plan === targetPlanKey && statusData?.profile?.subscription_status === "active") {
        setSuccess(`${targetPlanName} plan is now active.`);
        router.refresh();
        return;
      }
    }
    router.refresh();
  }
  async function startCheckout() {
    if (!selectedPlan) return;
    setBusy(true);
    setError("");
    setSuccess("");
    const response = await fetch(isDowngrade ? "/api/subscriptions/change" : "/api/subscriptions/request", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan_key: selectedPlan.plan_key }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      setBusy(false);
      setError(result.error || "Could not start the subscription checkout.");
      return;
    }
    if (isDowngrade) {
      setBusy(false);
      setSuccess(`${selectedPlan.name} is scheduled to begin at the end of your current billing period. Your present plan remains active until then.`);
      setSelectedKey("");
      router.refresh();
      return;
    }
    if (!result.subscription_id || !result.key_id) {
      setBusy(false);
      setError("Razorpay did not return the details needed to start checkout.");
      return;
    }
    const loaded = await loadRazorpayCheckout();
    if (!loaded || !window.Razorpay) {
      setBusy(false);
      setError("Secure checkout could not load. Check your connection and retry.");
      return;
    }
    try {
      const checkout = new window.Razorpay({
        key: result.key_id,
        subscription_id: result.subscription_id,
        name: "Pay2Unlock",
        description: `${selectedPlan.name} subscription · ${formatMoney(Number(selectedPlan.monthly_price_inr || 0), "INR")}/month`,
        prefill: { email: result.email || undefined },
        theme: { color: "#8B5CF6" },
        modal: { ondismiss: () => setBusy(false) },
        handler: async (checkoutResult) => {
          setError("");
          try {
            const verification = await fetch("/api/subscriptions/verify", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(checkoutResult),
            });
            const verified = await verification.json().catch(() => ({}));
            setBusy(false);
            if (!verification.ok) {
              setError(verified.error || "Checkout completed, but the receipt could not be verified. Contact support before paying again.");
              return;
            }
            setSuccess("Razorpay returned a valid payment receipt. Waiting for the signed payment webhook to activate your plan…");
            setSelectedKey("");
            router.refresh();
            void waitForWebhookActivation(selectedPlan.plan_key, selectedPlan.name);
          } catch {
            setBusy(false);
            setError("Checkout returned successfully, but Pay2Unlock could not verify the receipt right now. Check your billing page before retrying.");
          }
        },
      });
      checkout.on("payment.failed", (event) => {
        setBusy(false);
        setError(event.error?.description || "Razorpay could not complete the payment. Your plan remains unchanged.");
      });
      checkout.open();
    } catch (checkoutError) {
      console.error("[billing] Could not open Razorpay Checkout:", checkoutError);
      setBusy(false);
      setError("Razorpay Checkout could not open. Please retry.");
    }
  }

  async function switchToFree() {
    if (!window.confirm("Switch to Free? Existing files remain stored, but uploads stop if they exceed the Free storage limit.")) return;
    setBusy(true);
    setError("");
    setSuccess("");
    const response = await fetch("/api/subscriptions/free", { method: "POST" });
    const result = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) {
      setError(result.error || "Could not activate the Free plan.");
      return;
    }
    setSuccess("You are on Free. Your existing files remain stored; no files were deleted.");
    setSelectedKey("");
    router.refresh();
  }

  async function cancelPaidPlan(){if(!window.confirm("Cancel the paid plan at the end of this billing period? Features remain active until then."))return;setBusy(true);setError("");setSuccess("");const response=await fetch("/api/subscriptions/cancel",{method:"POST"});const result=await response.json().catch(()=>({}));setBusy(false);if(!response.ok){setError(result.error||"Could not schedule cancellation.");return;}setSuccess("Cancellation is scheduled at period end. Your current plan and files remain available until then.");router.refresh();}

  async function undoScheduledChange(){setBusy(true);setError("");const response=await fetch("/api/subscriptions/change/cancel",{method:"POST"});const result=await response.json().catch(()=>({}));setBusy(false);if(!response.ok){setError(result.error||"Could not cancel the scheduled plan change.");return;}setSuccess("Scheduled plan change cancelled. Your current plan will continue.");router.refresh();}

  return (
    <div className="billing-stack">
      {loadError && <div className="alert" role="alert">{loadError}</div>}
      {error && <div className="alert" role="alert">{error}</div>}
      {success && <div className="notice billing-success" role="status"><Check size={16} />{success}</div>}
      {pendingChange && <div className="billing-warning"><Clock3 size={16} />Plan change to {pendingChange.pending_plan_key} is scheduled for {displayDate(pendingChange.scheduled_change_at || null)}. Your current entitlements stay active until the verified billing change.<button type="button" className="btn btn-sm" disabled={busy} onClick={undoScheduledChange}>Undo change</button></div>}

      <section className="panel storage-panel">
        <div className="billing-section-heading">
          <div><span className="metric-label"><HardDrive size={15} /> Storage usage</span><h2>{formatBytes(used)} <span>of {formatBytes(limit)}</span></h2></div>
          <div className="billing-plan-badge">{currentPlan} plan</div>
        </div>
        <div className="storage-progress" role="progressbar" aria-label="Storage used" aria-valuenow={percentage} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${percentage}%` }} className={overLimit ? "is-over" : nearLimit ? "is-near" : ""} />
        </div>
        <div className="storage-caption"><span>{formatBytes(Math.max(0, limit - used))} available</span><strong>{percentage}% used</strong></div>
        <p className="panel-sub">Usage is measured from private Supabase and Cloudflare storage records. Original files, previews, and your payment QR image count toward the limit.</p>
        {nearLimit && !overLimit && <div className="billing-warning"><TriangleAlert size={16} /> You’ve used at least 80% of your storage. Upgrade before adding more files.</div>}
        {overLimit && <div className="billing-warning is-over"><TriangleAlert size={16} /> Your stored files are above this plan’s limit. Existing files remain available; new uploads are paused until usage is below the limit or you upgrade.</div>}
        {currentStatus === "expired" && (
          <div className="billing-warning is-over"><Clock3 size={16} /> Your subscription is inactive. New uploads are paused. Existing files remain stored; Pay2Unlock does not delete them automatically.</div>
        )}
        {currentPlan !== "free" && currentStatus === "pending" && (
          <div className="billing-warning is-over"><Clock3 size={16} /> A recurring subscription charge needs attention ({profile?.payment_status === "failed" ? "payment failed" : "pending"}). New uploads and paid features are paused during the 7-day recovery period until {displayDate(profile?.subscription_grace_expires_at || null)}. Existing files remain stored.</div>
        )}
        <div className="storage-meta">
          <span>Subscription status <b className="pill" style={statusStyle(currentStatus)}>{currentStatus}</b></span>
          <span>Started {displayDate(profile?.subscription_started_at || null)}</span>
          <span>Expires {displayDate(profile?.subscription_expiry || null)}</span>
          <span>Payment {currentPlan === "free" && profile?.payment_status === "not_required" ? "not required" : profile?.payment_status || "not required"}</span>
        </div>
        {currentPlan!=="free"&&(profile?.subscription_cancel_at_period_end?<div className="billing-warning">Your paid plan is scheduled to cancel at the end of the current billing period ({displayDate(profile?.subscription_expiry || null)}).</div>:<button className="btn" disabled={busy} onClick={cancelPaidPlan}>Cancel paid plan at period end</button>)}
      </section>

      <section className="billing-plans-section">
        <div className="pagehead"><div><h2>Choose a plan</h2><p>Pay2Unlock storage subscriptions are separate from client UPI payments. We never take a cut from those project payments.</p></div></div>
        {plans.length === 0 ? <div className="empty">Subscription plans are not available right now.</div> : (
          <div className="billing-plan-grid">
            {plans.map((plan) => {
              const isCurrent = plan.plan_key === currentPlan && currentStatus === "active";
              const storageText = plan.storage_limit_bytes === null ? "Custom storage" : `${formatBytes(plan.storage_limit_bytes)} storage`;
              return (
                <article className={`billing-plan-card ${selectedKey === plan.plan_key ? "is-selected" : ""}`} key={plan.plan_key}>
                  <div className="billing-plan-card-heading"><h3>{plan.name}</h3>{isCurrent && <span className="pill" style={statusStyle("active")}>Current plan</span>}</div>
                  <div className="billing-plan-price">{plan.monthly_price_inr === null ? "Custom" : <>{formatMoney(Number(plan.monthly_price_inr), "INR")}<small>/ month</small></>}</div>
                  <p>{storageText}</p>
                  <p className="panel-sub">{plan.description}</p>
                  <ul className="billing-entitlements">
                    <li>{formatBytes(plan.max_file_size_bytes)} maximum file size</li>
                    <li>{plan.monthly_delivery_limit ?? "Custom"} delivery links per month · {plan.active_delivery_limit ?? "Unlimited"} active at a time</li>
                    <li>Expiry up to {plan.max_link_expiry_days ? `${plan.max_link_expiry_days} days` : "custom"}</li>
                    <li>{plan.preview_tier === "advanced" ? "Advanced image and video previews" : "Watermarked previews"}</li>
                    {plan.payment_reminders && <li>Payment reminders</li>}{plan.download_tracking && <li>Download tracking</li>}
                    {plan.analytics_tier !== "basic" && <li>{plan.analytics_tier} earnings analytics</li>}{plan.remove_branding && <li>Pay2Unlock branding removed</li>}
                    {plan.custom_branding && <li>Custom branding and logo</li>}{plan.download_controls && <li>Download limits and access controls</li>}
                    {plan.client_activity && <li>Client activity tracking</li>}{plan.team_accounts && <li>Team workspace and logs</li>}{plan.api_access && <li>API access</li>}
                  </ul>
                  {plan.is_custom ? (
                    <a className="btn" href="mailto:allenithin14@gmail.com?subject=Pay2Unlock%20Business%20plan">Ask about Business</a>
                  ) : plan.plan_key === "free" ? (
                    isCurrent ? <button className="btn" disabled>Current plan</button> : currentPlan !== "free" ? <button className="btn" disabled={busy || Boolean(profile?.subscription_cancel_at_period_end)} onClick={cancelPaidPlan}>{profile?.subscription_cancel_at_period_end ? "Downgrade scheduled" : "Switch at period end"}</button> : <button className="btn" disabled={busy} onClick={switchToFree}>Switch to Free</button>
                  ) : (
                    <button className={isCurrent ? "btn" : "btn btn-primary"} disabled={busy} onClick={() => { setSelectedKey(plan.plan_key); setError(""); setSuccess(""); }}>
                      {isCurrent ? "Current plan" : selectedKey === plan.plan_key ? "Selected" : "Choose plan"}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {selectedPlan && (
        <section className="panel subscription-payment-panel">
          <div className="billing-section-heading"><div><h2>{isDowngrade ? `Schedule ${selectedPlan.name}` : `Subscribe to ${selectedPlan.name}`}</h2><p className="panel-sub">{isDowngrade ? "The lower plan starts at the end of the current billing cycle; your existing entitlements remain active until the verified change." : "Razorpay securely handles subscription billing. The plan activates only after a verified successful charge event. Client project payments remain direct UPI to you."}</p></div><strong>{formatMoney(Number(selectedPlan.monthly_price_inr || 0), "INR")} / month</strong></div>
          <button className="btn btn-primary" disabled={busy} onClick={startCheckout}>{busy && <LoaderCircle size={15} className="spin" />}{isDowngrade ? "Schedule plan change" : busy ? "Opening secure checkout…" : "Continue to secure Razorpay checkout"}</button>
          <button className="btn" disabled={busy} onClick={() => setSelectedKey("")}>Cancel</button>
        </section>
      )}

      <section className="panel">
        <h2>Subscription history</h2>
        {subscriptions.length === 0 ? <div className="empty">No subscription history yet.</div> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>PLAN</th><th>PRICE</th><th>STORAGE</th><th>STATUS</th><th>STARTED</th><th>EXPIRES</th></tr></thead>
            <tbody>{subscriptions.map((item) => <tr key={item.id}><td>{item.plan_key}</td><td>{formatMoney(Number(item.monthly_price_inr), "INR")}/mo</td><td>{formatBytes(item.storage_limit)}</td><td><span className="pill" style={statusStyle(item.status)}>{item.status}</span></td><td>{displayDate(item.started_at)}</td><td>{displayDate(item.expires_at)}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>

      <section className="panel">
        <h2>Verified subscription charges</h2>
        {charges.length === 0 ? <div className="empty">No successful subscription charges yet.</div> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>AMOUNT</th><th>PROVIDER PAYMENT</th><th>STATUS</th><th>DATE</th></tr></thead>
            <tbody>{charges.map((charge) => <tr key={charge.id}><td>{formatMoney(Number(charge.amount_inr), charge.currency)}</td><td style={{ fontFamily: "monospace" }}>{charge.provider_payment_id}</td><td><span className="pill" style={statusStyle(charge.status)}>{charge.status}</span></td><td>{displayDate(charge.created_at)}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>
      <div className="notice billing-retention"><ShieldCheck size={16} />When billing expires or a payment fails, new uploads pause during the 7-day recovery period. Existing private files are preserved and never auto-deleted. Existing delivery links continue to enforce their own expiry and payment-approval rules.</div>
    </div>
  );
}
