"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Download, LoaderCircle, QrCode } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

type FileItem = { id: string; name: string };

export default function PaymentPanel({
  token,
  files,
  upiId,
  qrImageUrl,
  amount,
  rejected,
  unlocked,
  requiresAccessCode,
}: {
  token: string;
  files: FileItem[];
  upiId?: string | null;
  qrImageUrl?: string | null;
  amount?: number;
  rejected?: boolean;
  unlocked?: boolean;
  requiresAccessCode?: boolean;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [accessCode, setAccessCode] = useState("");
  const router = useRouter();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const response = await fetch("/api/payments/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        token,
        payer_name: form.get("payer_name"),
        reference: form.get("reference"),
        payer_note: form.get("payer_note"),
      }),
    });
    const result = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(result.error);
      return;
    }
    setSent(true);
    router.replace(`/d/${token}?state=submitted`);
  }

  async function download(fileId: string) {
    setBusy(true);
    setError("");
    const response = await fetch("/api/downloads", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, file_id: fileId, access_code: accessCode }),
    });
    const result = await response.json();
    setBusy(false);
    if (!response.ok) {
      setError(result.error);
      return;
    }
    location.assign(result.url);
  }

  if (unlocked) {
    return (
      <div>
        {requiresAccessCode&&<div className="form-group"><label className="label">Delivery access code</label><input className="input" type="password" value={accessCode} onChange={event=>setAccessCode(event.target.value)} maxLength={32} autoComplete="one-time-code"/></div>}
        {files.map((file) => (
          <button key={file.id} disabled={busy} className="btn btn-primary" style={{ width: "100%", marginTop: 11 }} onClick={() => download(file.id)}>
            <Download size={15} /> Download {file.name}
          </button>
        ))}
        {error && <div className="alert">{error}</div>}
        {requiresAccessCode&&<p className="client-muted">Enter the code your freelancer shared with you to download the files.</p>}
      </div>
    );
  }

  if (sent) return <div className="notice">Payment submitted. The freelancer will review your reference.</div>;

  const upiLink = upiId
    ? `upi://pay?pa=${encodeURIComponent(upiId)}&am=${encodeURIComponent(String(amount || 0))}&cu=INR&tn=${encodeURIComponent("Pay2Unlock delivery")}`
    : "";

  return (
    <section style={{ marginTop: 18 }}>
      <h2 style={{ fontSize: 16 }}>1. Pay the exact amount via UPI</h2>
      <p className="client-muted">The payment goes directly to the freelancer. Check the recipient and amount in your UPI app before you pay.</p>
      {rejected && <div className="alert">The previous submission was not confirmed. Double-check the transaction reference and contact the freelancer if needed.</div>}
      <div className="panel client-payment-qr" style={{ marginTop: 14, textAlign: "center" }}>
        <QrCode size={23} color="#c4b5fd" />
        <div className="client-muted" style={{ marginTop: 8 }}>Scan the freelancer’s UPI QR code</div>
        {qrImageUrl ? (
          <div className="payment-qr-image-frame">
            <img className="payment-qr-image-content" src={qrImageUrl} alt="Freelancer UPI payment QR code" />
          </div>
        ) : upiId ? (
          <div style={{ background: "white", width: 168, height: 168, display: "grid", placeItems: "center", margin: "14px auto", borderRadius: 9 }}>
            <QRCodeSVG value={upiLink} size={148} />
          </div>
        ) : null}
        {upiId ? <div style={{ fontSize: 12, color: "#c6c9d2" }}>UPI ID · <strong>{upiId}</strong></div> : null}
        {upiId ? <a className="btn btn-sm" style={{ marginTop: 10 }} href={upiLink}>Open UPI app · ₹{(amount || 0).toLocaleString("en-IN")}</a> : null}
        {!upiId && !qrImageUrl && <div className="notice" style={{ marginTop: 12 }}>The freelancer has not added a UPI ID or QR image yet. Contact them to arrange payment before submitting.</div>}
      </div>
      <form onSubmit={submit} className="panel client-payment-form" style={{ marginTop: 14 }}>
        <h3 style={{ margin: "0 0 12px", fontSize: 14 }}>2. Submit your UPI transaction reference</h3>
        <div className="form-group">
          <label className="label">Your name</label>
          <input className="input" name="payer_name" required minLength={2} maxLength={100} placeholder="Name used in your payment app" />
        </div>
        <div className="form-group">
          <label className="label">UPI transaction reference</label>
          <input className="input" name="reference" required minLength={6} maxLength={40} placeholder="e.g. 402918274631" />
          <p className="client-muted" style={{ margin: "6px 0 0", fontSize: 11 }}>Find the UTR or reference number in the payment details inside your UPI or bank app.</p>
        </div>
        <div className="form-group">
          <label className="label">Note (optional)</label>
          <input className="input" name="payer_note" maxLength={300} placeholder="Anything the freelancer should know" />
        </div>
        <div className="notice">A screenshot is not proof of payment. The freelancer checks their bank app and approves the reference after the money arrives.</div>
        {error && <div className="alert">{error}</div>}
        <button className="btn btn-primary" style={{ width: "100%", marginTop: 14 }} disabled={busy}>
          {busy ? <LoaderCircle size={14} /> : null}Submit payment reference
        </button>
      </form>
    </section>
  );
}
