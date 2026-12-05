"use client";

import { useState } from "react";
import { Bell, LoaderCircle } from "lucide-react";

export default function RemindButton({ projectId }: { projectId: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function send() {
    setBusy(true); setMessage(""); setError("");
    const response = await fetch("/api/deliveries/remind", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project_id: projectId }) });
    const result = await response.json().catch(() => ({}));
    setBusy(false);
    if (!response.ok) { setError(result.error || "Could not send reminder."); return; }
    setMessage("Reminder email sent.");
  }
  return <div className="reminder-action"><button className="btn btn-sm" onClick={send} disabled={busy}>{busy ? <LoaderCircle size={14} className="spin" /> : <Bell size={14} />} Send payment reminder</button>{message&&<span role="status">{message}</span>}{error&&<span className="danger" role="alert">{error}</span>}</div>;
}
