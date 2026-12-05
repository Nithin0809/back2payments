"use client";

import Link from "next/link";
import { useState } from "react";

export default function TeamAccept({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const next = `/team/accept?token=${encodeURIComponent(token)}`;
  async function accept() {
    setBusy(true); setError("");
    const response = await fetch("/api/team", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
    const result = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) { setError(result.error || "Could not accept this invitation."); return; }
    setDone(true);
  }
  if (!token || token.length < 40) return <><h1>Invitation link is incomplete</h1><p className="panel-sub">Ask the workspace owner to send a new invitation.</p></>;
  return <>
    <span className="eyebrow">BUSINESS WORKSPACE INVITATION</span>
    <h1>{done ? "You’re in" : "Join a Pay2Unlock team"}</h1>
    <p className="panel-sub">{done ? "Your teammate access is active. Open the shared workspace from the dashboard navigation." : "Sign in using the email address that received this invite, then accept to view the shared workspace."}</p>
    {error && <div className="alert" role="alert">{error}</div>}
    {!done && <div className="toolbar"><Link className="btn" href={`/login?next=${encodeURIComponent(next)}`}>Log in</Link><Link className="btn btn-primary" href={`/signup?next=${encodeURIComponent(next)}`}>Create account</Link><button className="btn" disabled={busy} onClick={accept}>{busy ? "Accepting…" : "I’m signed in — accept invite"}</button></div>}
    {done && <Link className="btn btn-primary" href="/dashboard/team">Open shared workspace</Link>}
  </>;
}
