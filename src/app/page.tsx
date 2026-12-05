import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Check, ShieldCheck, Smartphone, Upload, WalletCards } from "lucide-react";
import { MarketingFooter, MarketingHeader } from "@/components/public-site";
import ClientPreviewSample from "@/components/client-preview-sample";

export const metadata: Metadata = {
  title: "Pay2Unlock — Deliver the work. Unlock when paid.",
  description: "Share a watermarked client preview, accept UPI directly, confirm the payment yourself, and then release the original files.",
};

export default function Home() {
  return (
    <main className="marketing-shell">
      <MarketingHeader />
      <section className="hero-section wrap">
        <div className="hero-copy">
          <span className="eyebrow-light">A CLEARER CLIENT HANDOFF</span>
          <h1>Deliver the work.<br /><span>Unlock when paid.</span></h1>
          <p>Share a watermarked preview. Your client pays you directly by UPI. After you confirm the payment in your bank app, the original files unlock.</p>
          <Link href="/signup" className="btn btn-primary hero-cta">Create free account <ArrowRight size={17} /></Link>
          <div className="hero-proof"><ShieldCheck size={16} /> Private originals · You verify every payment</div>
        </div>
        <ClientPreviewSample />
      </section>

      <section className="problem-band">
        <div className="wrap problem-inner"><span>THE PROBLEM</span><h2>You delivered the files. The client disappeared.</h2><p>Keep the final files private while the client reviews a preview and completes payment.</p></div>
      </section>

      <section id="how-it-works" className="marketing-section wrap">
        <div className="section-heading"><span className="eyebrow-light">THREE SIMPLE STEPS</span><h2>A clearer handoff for every project.</h2></div>
        <div className="steps-light">
          <article><span className="step-icon"><Upload size={19} /></span><span className="step-number">01</span><h3>Upload your deliverables</h3><p>Add the original files, project details, price, UPI ID or QR, and expiry. Pay2Unlock creates a private link.</p></article>
          <article><span className="step-icon"><Smartphone size={19} /></span><span className="step-number">02</span><h3>Client pays through UPI</h3><p>Your client views the watermarked preview, pays you directly, then submits the UPI transaction reference.</p></article>
          <article><span className="step-icon"><WalletCards size={19} /></span><span className="step-number">03</span><h3>You approve, they download</h3><p>Check the payment in your bank app. Approve the submitted reference to unlock short-lived original file downloads.</p></article>
        </div>
      </section>

      <section className="demo-band">
        <div className="wrap demo-inner"><div><span className="eyebrow-light">SEE THE CLIENT VIEW</span><h2>Know what your client sees before you share.</h2><p>Open a sample delivery page with a watermarked preview, UPI instructions, and payment reference form. It’s a demo, so no payment is collected.</p></div><Link href="/demo" className="btn btn-secondary">See the client preview <ArrowRight size={16} /></Link></div>
      </section>

      <section id="pricing" className="marketing-section wrap pricing-section">
        <div className="section-heading"><span className="eyebrow-light">SIMPLE PRICING</span><h2>No cut from your client’s UPI payment.</h2><p>Start with 2 GB of storage. Upgrade when your delivery library needs more room.</p></div>
        <div className="pricing-card-light"><div className="pricing-main"><span>FREE STORAGE PLAN</span><strong>₹0</strong><p>2 GB storage to create delivery links and collect direct UPI payments.</p></div><ul><li><Check size={16} />No Pay2Unlock fee deducted from direct UPI transfers</li><li><Check size={16} />Payment goes directly to the freelancer</li><li><Check size={16} />Manual bank-app verification</li><li><Check size={16} />Private originals and expiring download links</li></ul><p className="pricing-footnote">Paid storage plans are available. Your bank or UPI app may have its own charges; Pay2Unlock does not collect or hold client payments.</p><Link href="/pricing" className="inline-pricing-link">Compare storage plans <ArrowRight size={15} /></Link></div>
      </section>

      <section className="faq-section">
        <div className="wrap faq-layout"><div><span className="eyebrow-light">GOOD TO KNOW</span><h2>Clear answers before you start.</h2><p>Built by Nithin, a video editor, to make the preview-to-payment-to-download handoff easier for independent creators.</p></div><div className="faq-list">
          <details><summary>Does the client need an account?</summary><p>No. Anyone with the private delivery link can open the client page.</p></details>
          <details><summary>Does Pay2Unlock verify UPI automatically?</summary><p>No. UPI payments go directly to the freelancer. They check their bank app and approve or reject the transaction reference.</p></details>
          <details><summary>Can clients download before approval?</summary><p>No. Original files stay in private storage until the freelancer approves payment.</p></details>
          <details><summary>What if there is a refund or payment issue?</summary><p>Contact the freelancer directly about a UPI payment or refund. Pay2Unlock does not collect the payment or issue refunds. For site help, email <a href="mailto:allenithin14@gmail.com">allenithin14@gmail.com</a>.</p></details>
          <details><summary>Can a preview be screen-recorded?</summary><p>Watermarks and preview limits reduce casual reuse, but browser-based tools cannot completely prevent screenshots or screen recording.</p></details>
        </div></div>
      </section>
      <MarketingFooter />
    </main>
  );
}
