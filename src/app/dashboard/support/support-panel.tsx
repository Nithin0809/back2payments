"use client";

import { useEffect, useState, type FormEvent } from "react";
import { LoaderCircle, Send } from "lucide-react";

type Ticket = { id: string; subject: string; message: string; status: string; priority: boolean; created_at: string };

export default function SupportPanel({ priority }: { priority: boolean }) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function load() {
    const response = await fetch("/api/support", { cache: "no-store" }); const result = await response.json().catch(() => ({}));
    if (!response.ok) setError(result.error || "Could not load requests."); else setTickets(result.requests || []);
  }
  useEffect(() => { void load(); }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    const response = await fetch("/api/support", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subject, message }) });
    const result = await response.json().catch(() => ({})); setBusy(false);
    if (!response.ok) { setError(result.error || "Could not submit this request."); return; }
    setNotice(`Request ${result.ticket_id.slice(0, 8)} recorded${result.notified ? " and sent to support" : ". Support email notification is unavailable; your request is saved in the support queue"}${result.priority ? " as priority support" : ""}.`);
    setSubject(""); setMessage(""); await load();
  }
  return <div className="billing-stack">
    {error && <div className="alert" role="alert">{error}</div>}{notice && <div className="notice" role="status">{notice}</div>}
    <section className="panel"><h2>{priority ? "Priority support request" : "Contact support"}</h2><p className="panel-sub">Your message is stored as a ticket. {priority ? "Your Pro/Business plan marks it priority." : "The support team will review it in order."}</p><form onSubmit={submit}><label className="label">Subject<input className="input" value={subject} onChange={event=>setSubject(event.target.value)} minLength={4} maxLength={120} required disabled={busy}/></label><label className="label">How can we help?<textarea className="input" value={message} onChange={event=>setMessage(event.target.value)} minLength={10} maxLength={5000} rows={5} required disabled={busy}/></label><button className="btn btn-primary" disabled={busy}>{busy?<LoaderCircle size={15} className="spin"/>:<Send size={15}/>}Send request</button></form></section>
    <section className="panel"><h2>Your requests</h2>{tickets.length===0?<div className="empty">No support requests yet.</div>:<div className="table-wrap"><table className="table"><thead><tr><th>SUBJECT</th><th>STATUS</th><th>PRIORITY</th><th>OPENED</th></tr></thead><tbody>{tickets.map(ticket=><tr key={ticket.id}><td>{ticket.subject}</td><td>{ticket.status}</td><td>{ticket.priority?"Priority":"Standard"}</td><td>{new Date(ticket.created_at).toLocaleString("en-IN")}</td></tr>)}</tbody></table></div>}</section>
  </div>;
}
