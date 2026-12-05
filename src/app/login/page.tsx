import type { Metadata } from "next";
import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import AuthForm from "@/app/auth-form";
import ClientPreviewSample from "@/components/client-preview-sample";
import ThemeToggle from "@/components/theme-toggle";

export const metadata: Metadata = {
  title: "Log in — Pay2Unlock",
  description: "Log in to manage client previews, verify direct UPI payments, and release original files.",
};

export default async function Login({ searchParams }: { searchParams?: Promise<{ error?: string; password?: string; next?: string }> }) {
  const params = await searchParams;
  const initialNotice = params?.password === "updated"
    ? "Password updated. You can now log in with your new password."
    : params?.error === "confirmation"
      ? "That email link could not be completed. Request a fresh link or contact support if it keeps happening."
      : "";

  return <main className="auth-shell"><aside className="auth-aside">
    <div className="auth-brand-row"><Link className="brand" href="/"><span className="brandmark"><LockKeyhole size={16}/></span>pay2unlock</Link><ThemeToggle /></div>
    <div className="auth-aside-copy"><span className="eyebrow">PAYMENT CONFIRMED. FILE UNLOCKED.</span><h1>Your best work deserves a better handoff.</h1><p>Share a watermarked preview. Confirm payment in your bank app. Then let your client download the original files.</p></div>
    <ClientPreviewSample compact />
    <span className="trust">Secure storage · Manual UPI confirmation · You stay in control</span>
  </aside><section className="auth-main"><div className="auth-box"><h2>Welcome back</h2><p>Sign in to manage your deliveries and payments.</p><AuthForm mode="login" initialNotice={initialNotice} redirectAfterAuth={safeNext(params?.next)}/></div></section></main>;
}

function safeNext(value?: string) { return value?.startsWith("/team/accept?token=") && !value.startsWith("//") ? value : "/dashboard"; }
