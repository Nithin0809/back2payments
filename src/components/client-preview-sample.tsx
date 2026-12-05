import { ArrowRight, FileLock2, Play } from "lucide-react";

export default function ClientPreviewSample({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`product-shot${compact ? " product-shot-compact" : ""}`} aria-label="Example client delivery page">
      <div className="product-shot-bar"><span /><span /><span /><b>pay2unlock.app / client-preview</b></div>
      <div className="sample-client-card">
        <div className="sample-kicker">PRIVATE CLIENT DELIVERY <span>EXAMPLE</span></div>
        <div className="sample-project-line"><div><h2>Product film · Koru Coffee</h2><p>Final edit and social cutdowns for your launch.</p></div><span className="sample-seller">From Mira Studio</span></div>
        <div className="sample-preview-frame"><div className="sample-scene"><i /><i /><i /></div><div className="sample-watermark">PREVIEW ONLY</div><span className="sample-play"><Play size={21} fill="currentColor" /></span></div>
        <div className="sample-bottom"><div><span>AMOUNT DUE</span><strong>₹8,000</strong></div><span className="sample-payment">Pay with UPI <ArrowRight size={14} /></span></div>
        <div className="sample-note"><FileLock2 size={15} /> Original files stay private until payment is confirmed.</div>
      </div>
    </div>
  );
}
