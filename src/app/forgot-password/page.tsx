import type { Metadata } from "next";
import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import AuthForm from "@/app/auth-form";
import ThemeToggle from "@/components/theme-toggle";

export const metadata: Metadata = {
  title: "Reset your password — Pay2Unlock",
  description: "Request a secure email link to reset your Pay2Unlock password.",
};

export default function ForgotPassword() {
  return <main className="auth-shell"><aside className="auth-aside auth-recovery-aside">
    <div className="auth-brand-row"><Link className="brand" href="/"><span className="brandmark"><LockKeyhole size={16}/></span>pay2unlock</Link><ThemeToggle /></div>
    <div className="auth-aside-copy"><span className="eyebrow">ACCOUNT RECOVERY</span><h1>Get back to your work.</h1><p>We’ll email a secure link if an account matches the address you enter.</p></div>
    <span className="trust">Password reset links are short-lived and single-use.</span>
  </aside><section className="auth-main"><div className="auth-box"><h2>Forgot your password?</h2><p>Enter your account email and we’ll send a reset link.</p><AuthForm mode="forgot" /></div></section></main>;
}
