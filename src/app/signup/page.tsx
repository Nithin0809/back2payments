import type { Metadata } from "next";
import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import AuthForm from "@/app/auth-form";
import ClientPreviewSample from "@/components/client-preview-sample";
import ThemeToggle from "@/components/theme-toggle";

export const metadata: Metadata = {
  title: "Create your account — Pay2Unlock",
  description: "Create a Pay2Unlock account to share watermarked previews and release client files after manual UPI payment confirmation.",
};

export default async function Signup({ searchParams }: { searchParams?: Promise<{ next?: string }> }) {
  const params = await searchParams;
  const redirectAfterAuth = params?.next?.startsWith("/team/accept?token=") && !params.next.startsWith("//") ? params.next : "/dashboard";
  return <main className="auth-shell"><aside className="auth-aside">
    <div className="auth-brand-row"><Link className="brand" href="/"><span className="brandmark"><LockKeyhole size={16}/></span>pay2unlock</Link><ThemeToggle /></div>
    <div className="auth-aside-copy"><span className="eyebrow">BUILT FOR INDEPENDENT CREATORS</span><h1>Good work deserves a clear handoff.</h1><p>Share a watermarked preview, receive UPI directly, and unlock the original files after you confirm payment.</p></div>
    <ClientPreviewSample compact />
    <span className="trust">No Pay2Unlock fee is deducted from direct UPI payments.</span>
  </aside><section className="auth-main"><div className="auth-box"><h2>Create your account</h2><p>Set up your workspace and confirm your email to continue.</p><AuthForm mode="signup" redirectAfterAuth={redirectAfterAuth}/></div></section></main>;
}
