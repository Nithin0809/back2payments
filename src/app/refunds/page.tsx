import { PolicyLayout } from "@/components/public-site";

export const metadata = { title: "Refund policy — Pay2Unlock", description: "How payment and refund questions are handled on Pay2Unlock." };

export default function RefundPolicyPage() {
  return (
    <PolicyLayout title="Payments and refunds" intro="Pay2Unlock uses direct UPI payments between clients and freelancers. It does not collect or hold the project payment.">
      <section><h2>Who receives the payment?</h2><p>The UPI amount goes directly to the freelancer. Pay2Unlock does not process that transfer, control the recipient’s bank account, or issue refunds from it.</p></section>
      <section><h2>How to request a refund</h2><p>Contact the freelancer who received the payment and explain the issue. Any refund decision and transfer must be handled directly between the client and freelancer, subject to their agreement and applicable rules.</p></section>
      <section><h2>Payment verification or file access problem</h2><p>If you paid but the delivery is still locked, submit the UPI transaction reference on the delivery page and contact the freelancer. They must confirm the funds in their bank app before approving the payment and unlocking originals.</p></section>
      <section><h2>Pay2Unlock website support</h2><p>For a broken link or technical issue, email <a href="mailto:allenithin14@gmail.com">allenithin14@gmail.com</a>. Pay2Unlock can help with the site but cannot reverse a UPI payment or decide a dispute between a client and freelancer.</p></section>
    </PolicyLayout>
  );
}
