import { PolicyLayout } from "@/components/public-site";

export const metadata = { title: "Terms — Pay2Unlock", description: "Terms for using Pay2Unlock." };

export default function TermsPage() {
  return (
    <PolicyLayout title="Terms of use" intro="These terms explain how Pay2Unlock works for freelancers and their clients.">
      <section><h2>What Pay2Unlock does</h2><p>Pay2Unlock lets freelancers share a private delivery page, show watermarked preview files, collect payment directly through UPI, review a transaction reference, and unlock original downloads after approval.</p></section>
      <section><h2>Payments and verification</h2><p>UPI payments go directly from the client to the freelancer. Pay2Unlock does not process, hold, settle, or automatically verify these payments, and cannot deduct a platform fee from them. The freelancer is responsible for checking their bank or UPI account before approving a payment submission.</p></section>
      <section><h2>Freelancer responsibilities</h2><p>Freelancers must have the rights to upload and share their files, provide accurate prices and payment details, review transaction references fairly, and handle client questions about their work, payment, and any refund they choose to provide.</p></section>
      <section><h2>Client responsibilities</h2><p>Clients should verify the recipient and amount before sending a UPI payment. A submitted transaction reference or screenshot is not proof that funds arrived. Contact the freelancer directly about payment or refund questions.</p></section>
      <section><h2>Private links and files</h2><p>Delivery links are intended to be shared only with the client. Anyone who has a valid private link may view its preview. Original files remain locked until payment approval and are served through short-lived download links. Watermarks reduce casual reuse but cannot prevent every screenshot or recording.</p></section>
      <section><h2>Availability and contact</h2><p>We may update or suspend parts of the service to maintain or improve it. For Pay2Unlock website support, contact <a href="mailto:allenithin14@gmail.com">allenithin14@gmail.com</a>. These terms are a plain-language product notice and should be reviewed by qualified counsel for your business needs.</p></section>
    </PolicyLayout>
  );
}
