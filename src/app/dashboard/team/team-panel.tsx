"use client";

import { useEffect, useState, type FormEvent } from "react";
import { LoaderCircle, UserPlus, Users } from "lucide-react";

type Member = { id: string; invited_email: string; role: string; status: string; invited_at: string; accepted_at: string | null; invite_expires_at: string | null };
type Activity = { id: string; action: string; created_at: string; metadata: Record<string, string> };
type Project = { id: string; title: string; price: number; currency: string; status: string; created_at: string; files: { id: string; name: string; size_bytes: number }[]; delivery_links: { is_active: boolean; expires_at: string | null; view_count: number }[]; payment_requests: { status: string; payment_submissions: { status: string }[] }[] };

export default function TeamPanel({ enabled, owner, email }: { enabled: boolean; owner: boolean; email: string }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    const [teamResponse, workspaceResponse] = await Promise.all([fetch("/api/team", { cache: "no-store" }), fetch("/api/team/workspace", { cache: "no-store" })]);
    const team = await teamResponse.json().catch(() => ({}));
    const workspace = await workspaceResponse.json().catch(() => ({}));
    if (!teamResponse.ok || !workspaceResponse.ok) { setError(team.error || workspace.error || "Could not load team workspace."); return; }
    setMembers(team.members || []); setActivity(team.activity || []); setProjects(workspace.projects || []);
  }
  useEffect(() => { if (enabled) void load(); }, [enabled]);

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    const response = await fetch("/api/team", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: inviteEmail }) });
    const result = await response.json().catch(() => ({})); setBusy(false);
    if (!response.ok) { setError(result.error || "Could not invite this teammate."); return; }
    setNotice("Invitation email sent. It expires in seven days and must be accepted by the invited email account."); setInviteEmail(""); await load();
  }
  async function revoke(id: string) {
    setBusy(true); setError("");
    const response = await fetch("/api/team", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ member_id: id }) });
    const result = await response.json().catch(() => ({})); setBusy(false);
    if (!response.ok) { setError(result.error || "Could not remove teammate."); return; }
    setNotice("Teammate access revoked."); await load();
  }

  if (!enabled) return <section className="panel"><h2>Business team workspace</h2><p className="panel-sub">Team invitations and shared workspaces are available on an active Business plan.</p><a className="btn btn-primary" href="mailto:allenithin14@gmail.com?subject=Pay2Unlock%20Business%20workspace">Ask about Business</a></section>;
  return <div className="billing-stack">
    {error && <div className="alert" role="alert">{error}</div>}{notice && <div className="notice" role="status">{notice}</div>}
    <section className="panel"><h2><Users size={17} /> Shared delivery overview</h2><p className="panel-sub">This workspace shows delivery summaries, view counts and payment status. It never provides originals, private storage URLs, or permission to approve payments.</p>{projects.length===0?<div className="empty">No deliveries in this shared workspace yet.</div>:<div className="table-wrap"><table className="table"><thead><tr><th>DELIVERY</th><th>FILES</th><th>PRICE</th><th>VIEWS</th><th>PAYMENT</th></tr></thead><tbody>{projects.map(project=>{const links=project.delivery_links||[];const requests=project.payment_requests||[];const paid=requests.some(item=>(item.payment_submissions||[]).some(sub=>sub.status==="approved"));return <tr key={project.id}><td>{project.title}</td><td>{project.files?.length||0}</td><td>{new Intl.NumberFormat("en-IN",{style:"currency",currency:project.currency||"INR",maximumFractionDigits:0}).format(Number(project.price))}</td><td>{links.reduce((sum,item)=>sum+Number(item.view_count||0),0)}</td><td>{paid?"Approved":"Awaiting payment"}</td></tr>})}</tbody></table></div>}</section>
    {owner&&<section className="panel"><h2><UserPlus size={17} /> Invite teammates</h2><p className="panel-sub">Invited people must sign in with the invited email. They receive read-only delivery summaries; you keep file and payment control.</p><form className="toolbar" onSubmit={invite}><input className="input" type="email" value={inviteEmail} onChange={event=>setInviteEmail(event.target.value)} placeholder="teammate@example.com" required maxLength={254} disabled={busy}/><button className="btn btn-primary" disabled={busy}>{busy?<LoaderCircle size={15} className="spin"/>:"Send invite"}</button></form>{members.length===0?<div className="empty">No teammates yet.</div>:<div className="table-wrap"><table className="table"><thead><tr><th>EMAIL</th><th>STATUS</th><th>INVITED</th><th /></tr></thead><tbody>{members.map(member=><tr key={member.id}><td>{member.invited_email}</td><td>{member.status}</td><td>{new Date(member.invited_at).toLocaleDateString("en-IN")}</td><td>{member.status!=="revoked"&&<button className="btn btn-sm" disabled={busy} onClick={()=>void revoke(member.id)}>Revoke</button>}</td></tr>)}</tbody></table></div>}</section>}
    <section className="panel"><h2>Team activity log</h2>{activity.length===0?<div className="empty">Team activity will appear here.</div>:<div className="table-wrap"><table className="table"><thead><tr><th>ACTIVITY</th><th>DETAILS</th><th>TIME</th></tr></thead><tbody>{activity.map(item=><tr key={item.id}><td>{item.action.replaceAll("_"," ")}</td><td>{item.metadata?.email||"Workspace"}</td><td>{new Date(item.created_at).toLocaleString("en-IN")}</td></tr>)}</tbody></table></div>}</section>
    <p className="panel-sub">Signed in as {email}. Team members cannot upload, revoke deliveries, or confirm payments from this read-only workspace.</p>
  </div>;
}
