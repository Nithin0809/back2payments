"use client";

import { useEffect, useState } from "react";

type Request = { id: string; email: string; plan_key: string; priority: boolean; subject: string; message: string; status: string; created_at: string };
const states = ["open", "in_progress", "resolved", "closed"];

export default function AdminSupportPanel() {
  const [requests, setRequests] = useState<Request[]>([]); const [error, setError] = useState(""); const [busy, setBusy] = useState("");
  async function load() { const response = await fetch("/api/admin/support", { cache: "no-store" }); const result = await response.json().catch(() => ({})); if (!response.ok) setError(result.error || "Could not load queue."); else setRequests(result.requests || []); }
  useEffect(() => { void load(); }, []);
  async function update(id: string, status: string) { setBusy(id); setError(""); const response = await fetch("/api/admin/support", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, status }) }); const result = await response.json().catch(() => ({})); setBusy(""); if (!response.ok) { setError(result.error || "Could not update ticket."); return; } await load(); }
  return <section className="panel">{error&&<div className="alert">{error}</div>}{requests.length===0?<div className="empty">No support requests yet.</div>:<div className="table-wrap"><table className="table"><thead><tr><th>REQUEST</th><th>ACCOUNT</th><th>PLAN</th><th>PRIORITY</th><th>STATUS</th><th>OPENED</th></tr></thead><tbody>{requests.map(item=><tr key={item.id}><td><strong>{item.subject}</strong><p className="panel-sub" style={{whiteSpace:"pre-wrap",maxWidth:440}}>{item.message}</p></td><td><a className="inline-link" href={`mailto:${encodeURIComponent(item.email)}`}>{item.email}</a></td><td>{item.plan_key}</td><td>{item.priority?"Priority":"Standard"}</td><td><select className="input" value={item.status} disabled={busy===item.id} onChange={event=>void update(item.id,event.target.value)}>{states.map(state=><option key={state}>{state}</option>)}</select></td><td>{new Date(item.created_at).toLocaleString("en-IN")}</td></tr>)}</tbody></table></div>}</section>;
}
