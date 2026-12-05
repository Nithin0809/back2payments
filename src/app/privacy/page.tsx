import { PolicyLayout } from "@/components/public-site";

export const metadata = { title: "Privacy — Pay2Unlock", description: "How Pay2Unlock handles account and delivery information." };

export default function PrivacyPage() {
  return (
    <PolicyLayout title="Privacy" intro="Pay2Unlock stores the information needed to create accounts, share previews, review payment submissions, and unlock files.">
      <section><h2>Information we store</h2><p>For freelancers, this can include account name and email, display name, UPI ID and QR image, project details, original files, watermarked previews, link expiry and view activity, payment references, verification decisions, and download records. For clients, it can include the name and transaction reference they submit, plus an optional note.</p></section>
      <section><h2>How information is used</h2><p>We use this information to run the account, display the delivery page, route payment submissions to the freelancer, verify ownership before approval, and issue secure downloads. UPI payments are sent directly to the freelancer; Pay2Unlock does not receive card or UPI payment credentials.</p></section>
      <section><h2>Who can see delivery information</h2><p>A person with a valid private delivery link can see the project description, watermarked previews, price, freelancer payment details, and payment status needed for that delivery. Original files are not publicly listed and are only made available after approval through short-lived download links. Do not share a private link publicly.</p></section>
      <section><h2>Storage and service providers</h2><p>Pay2Unlock uses Supabase for authentication, database, and private file storage, and Vercel for hosting. These providers process information to operate the service. We do not sell client transaction references or uploaded files.</p></section>
      <section><h2>Retention and control</h2><p>Freelancers can revoke or replace delivery links and manage their profile and project files through the dashboard. Data may remain in backups or audit records for a limited period where needed to operate the service or maintain payment verification history. Contact us for privacy questions or account requests.</p></section>
      <section><h2>Contact</h2><p>Email <a href="mailto:allenithin14@gmail.com">allenithin14@gmail.com</a> for privacy requests. For a payment or refund issue, contact the freelancer because payments are made directly to them.</p></section>
    </PolicyLayout>
  );
}
