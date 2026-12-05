import Link from "next/link";
import { ArrowLeft, Check, FileLock2, Mail, QrCode, ShieldCheck } from "lucide-react";
import { MarketingFooter, MarketingHeader, SUPPORT_EMAIL } from "@/components/public-site";

export const metadata = {
  title: "Client delivery demo — Pay2Unlock",
  description: "See a sample Pay2Unlock client preview and payment flow. This demo does not collect a payment.",
};

export default function ClientDemo() {
  return (
    <main className="marketing-shell">
      <MarketingHeader />
      <section className="demo-page wrap">
        <Link className="text-link" href="/"><ArrowLeft size={15} /> Back to home</Link>
        <div className="demo-banner"><ShieldCheck size={17} /> SAMPLE ONLY · NO PAYMENT IS COLLECTED</div>
        <article className="demo-client-card">
          <span className="eyebrow-light">PRIVATE CLIENT DELIVERY</span>
          <div className="demo-from">From Mira Studio</div>
          <h1>Product film · Koru Coffee</h1>
          <p className="demo-muted">Final edit and social cutdowns for your product launch. Review the preview below before payment.</p>
          <div className="demo-preview"><div className="demo-preview-scene"><span className="demo-sun"/><span className="demo-cup"/><span className="demo-table"/></div><span className="demo-watermark">PREVIEW ONLY · MIRA STUDIO</span><span className="demo-play"><span /></span><span className="demo-preview-caption">WATERMARKED SAMPLE FRAME</span></div>
          <div className="demo-files"><FileLock2 size={17} /><div><strong>2 original files after approval</strong><span>Product-film-final.mp4 · Social-cutdowns.zip</span></div></div>
          <div className="demo-price"><span>Amount due</span><strong>₹8,000</strong></div>
          <div className="demo-payment"><div className="demo-payment-icon"><QrCode size={21}/></div><div><strong>Pay the freelancer directly via UPI</strong><p>In a real delivery, the freelancer’s QR code and UPI ID appear here. Confirm the amount in your UPI app before paying.</p></div></div>
          <div className="demo-reference"><strong>After payment, submit the transaction reference</strong><p>Find the UTR or reference number in your UPI app’s transaction details. The freelancer checks it in their bank app.</p><div className="demo-input">Your name</div><div className="demo-input">UPI transaction reference</div><button type="button" disabled><Check size={15}/> Demo only — submission disabled</button></div>
          <div className="demo-status"><span className="status-dot"/> Waiting for Mira Studio to confirm. Response time can vary; return to this link to check the status.</div>
          <div className="demo-help"><Mail size={16}/><p>For payment or refund questions, contact the freelancer. For website help, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p></div>
        </article>
        <p className="demo-disclaimer">This is illustrative sample content. The example studio, project, UPI details, and files are not real.</p>
      </section>
      <MarketingFooter />
    </main>
  );
}
