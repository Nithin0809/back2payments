"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Save } from "lucide-react";
import { formatMoney } from "@/lib/utils";

const GB = 1_000_000_000;

export type AdminPayment = {
  id: string; user_id: string; subscription_id: string; plan_key: string; amount_inr: number;
  storage_limit: number | string; payer_name: string; transaction_reference: string; payer_note: string | null;
  status: string; submitted_at: string; reviewed_at: string | null; review_note: string | null;
};
export type AdminPlan = {
  plan_key: string; name: string; monthly_price_inr: number | null; storage_limit_bytes: number | string | null;
  description: string; is_active: boolean; is_custom: boolean; sort_order: number;
  max_file_size_bytes: number | string | null; monthly_delivery_limit: number | null; active_delivery_limit: number | null;
  max_link_expiry_days: number | null; preview_tier: string;
  payment_reminders: boolean; download_tracking: boolean; analytics_tier: string; remove_branding: boolean;
  custom_branding: boolean; download_controls: boolean; client_activity: boolean; priority_support: boolean;
  team_accounts: boolean; api_access: boolean;
  team_seat_limit: number | null;
};
export type AdminSubscription = {
  id: string; user_id: string; plan_key: string; status: string; monthly_price_inr: number;
  storage_limit: number | string; started_at: string | null; expires_at: string | null; created_at: string;
};

function date(value: string | null) {
  return value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

function PlanEditor({ plan }: { plan: AdminPlan }) {
  const router = useRouter();
  const [name, setName] = useState(plan.name);
  const [price, setPrice] = useState(plan.monthly_price_inr === null ? "" : String(plan.monthly_price_inr));
  const [storageGb, setStorageGb] = useState(plan.storage_limit_bytes === null ? "" : String(Number(plan.storage_limit_bytes) / GB));
  const [maxFileGb, setMaxFileGb] = useState(plan.max_file_size_bytes == null ? "" : String(Number(plan.max_file_size_bytes) / GB));
  const [monthlyLinks, setMonthlyLinks] = useState(plan.monthly_delivery_limit == null ? "" : String(plan.monthly_delivery_limit));
  const [activeLinks, setActiveLinks] = useState(plan.active_delivery_limit == null ? "" : String(plan.active_delivery_limit));
  const [expiryDays, setExpiryDays] = useState(plan.max_link_expiry_days == null ? "" : String(plan.max_link_expiry_days));
  const [features, setFeatures] = useState({payment_reminders:plan.payment_reminders,download_tracking:plan.download_tracking,remove_branding:plan.remove_branding,custom_branding:plan.custom_branding,download_controls:plan.download_controls,client_activity:plan.client_activity,priority_support:plan.priority_support,team_accounts:plan.team_accounts,api_access:plan.api_access});
  const [previewTier, setPreviewTier] = useState(plan.preview_tier);
  const [analyticsTier, setAnalyticsTier] = useState(plan.analytics_tier);
  const [teamSeatLimit, setTeamSeatLimit] = useState(plan.team_seat_limit === null ? "" : String(plan.team_seat_limit));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setMessage(""); setError("");
    const response = await fetch("/api/admin/plans", {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan_key: plan.plan_key, name, monthly_price_inr: price.trim() ? Number(price) : null, storage_limit_bytes: storageGb.trim() ? Math.round(Number(storageGb) * GB) : null, max_file_size_bytes: maxFileGb.trim()?Math.round(Number(maxFileGb)*GB):null, monthly_delivery_limit:monthlyLinks.trim()?Number(monthlyLinks):null, active_delivery_limit:activeLinks.trim()?Number(activeLinks):null, max_link_expiry_days:expiryDays.trim()?Number(expiryDays):null, ...(plan.plan_key === "business" ? { team_seat_limit: teamSeatLimit.trim() ? Number(teamSeatLimit) : null } : {}), preview_tier:previewTier, analytics_tier:analyticsTier, ...features }),
    });
    const result = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) { setError(result.error || "Could not save this plan."); return; }
    setMessage("Saved");
    router.refresh();
  }

  return (
    <form className="admin-plan-editor" onSubmit={save}>
      <h3>{plan.plan_key}</h3>
      <label className="label">Display name<input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={40} required /></label>
      <label className="label">Monthly price (INR)<input className="input" type="number" min="0" step="1" value={price} onChange={(event) => setPrice(event.target.value)} placeholder={plan.plan_key === "business" ? "Leave blank for custom quote" : "Price"} /></label>
      <label className="label">Storage limit (GB)<input className="input" type="number" min="0.1" step="0.1" value={storageGb} onChange={(event) => setStorageGb(event.target.value)} placeholder={plan.plan_key === "business" ? "Leave blank for custom storage" : "Storage"} /></label>
      <label className="label">Maximum file size (GB)<input className="input" type="number" min="0.1" step="0.1" value={maxFileGb} onChange={(event) => setMaxFileGb(event.target.value)} placeholder="Custom" /></label>
      <label className="label">Delivery links per month<input className="input" type="number" min="0" step="1" value={monthlyLinks} onChange={(event) => setMonthlyLinks(event.target.value)} placeholder="Unlimited / custom" /></label>
      <label className="label">Active link limit<input className="input" type="number" min="0" step="1" value={activeLinks} onChange={(event) => setActiveLinks(event.target.value)} placeholder="Unlimited" /></label>
      <label className="label">Maximum link expiry (days)<input className="input" type="number" min="1" step="1" value={expiryDays} onChange={(event) => setExpiryDays(event.target.value)} placeholder="Custom / no cap" /></label>
      {plan.plan_key === "business" && <label className="label">Team seats<input className="input" type="number" min="1" step="1" value={teamSeatLimit} onChange={event=>setTeamSeatLimit(event.target.value)} placeholder="Unlimited" /></label>}
      {plan.plan_key !== "free" && !plan.is_custom && <p className="panel-sub">Razorpay Test Mode plan ID is supplied by the server environment for this paid plan.</p>}
      <label className="label">Preview quality<select className="input" value={previewTier} onChange={(event)=>setPreviewTier(event.target.value)}><option value="basic">Basic</option><option value="advanced">Advanced</option></select></label>
      <label className="label">Analytics level<select className="input" value={analyticsTier} onChange={(event)=>setAnalyticsTier(event.target.value)}><option value="basic">Basic</option><option value="detailed">Detailed</option><option value="advanced">Advanced</option></select></label>
      <div className="admin-entitlements">{Object.entries(features).map(([key,value])=><label key={key}><input type="checkbox" checked={value} onChange={event=>setFeatures(current=>({...current,[key]:event.target.checked}))}/>{key.replaceAll("_"," ")}</label>)}</div>
      <div className="admin-save-row"><button className="btn btn-sm btn-primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={14} /> : <Save size={14} />}Save plan</button>{message && <span className="admin-saved">{message}</span>}{error && <small className="danger">{error}</small>}</div>
    </form>
  );
}

export default function AdminSubscriptionsPanel({
  plans, subscriptions, users, loadError,
}: {
  plans: AdminPlan[]; subscriptions: AdminSubscription[];
  users: Record<string, { email: string; full_name: string }>;
  loadError: string;
}) {
  return (
    <div className="admin-billing-stack">
      {loadError && <div className="alert" role="alert">{loadError}</div>}
      <div className="notice">Subscription plans activate only from verified Razorpay webhook events. Client project UPI payments remain separate and are verified by the freelancer.</div>
      <section className="panel">
        <div className="toolbar"><div><h2>Plan configuration</h2><p className="panel-sub">Changes apply to new subscription requests. Existing subscriptions keep their purchased quota until their next verified plan change.</p></div></div>
        <div className="admin-plan-grid">{plans.map((plan) => <PlanEditor plan={plan} key={plan.plan_key} />)}</div>
      </section>
      <section className="panel">
        <h2>Subscription history</h2>
        {subscriptions.length === 0 ? <div className="empty">No subscriptions to show yet.</div> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>FREELANCER</th><th>PLAN</th><th>MONTHLY</th><th>STORAGE</th><th>STATUS</th><th>STARTED</th><th>EXPIRES</th></tr></thead><tbody>
            {subscriptions.map((item) => <tr key={item.id}><td>{users[item.user_id]?.email || item.user_id.slice(0, 8)}</td><td>{item.plan_key}</td><td>{formatMoney(Number(item.monthly_price_inr), "INR")}</td><td>{(Number(item.storage_limit) / GB).toLocaleString("en-IN", { maximumFractionDigits: 1 })} GB</td><td><span className={`pill admin-status-${item.status}`}>{item.status}</span></td><td>{date(item.started_at)}</td><td>{date(item.expires_at)}</td></tr>)}
          </tbody></table></div>
        )}
      </section>
    </div>
  );
}
