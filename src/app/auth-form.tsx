"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { createClient } from "@/lib/supabase/browser";
import { Button } from "@/components/ui/button";

type AuthMode = "login" | "signup" | "forgot" | "reset";

export default function AuthForm({
  mode,
  initialNotice = "",
  redirectAfterAuth = "/dashboard",
}: {
  mode: AuthMode;
  initialNotice?: string;
  redirectAfterAuth?: string;
}) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(initialNotice);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [confirmationEmail, setConfirmationEmail] = useState("");
  const router = useRouter();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    setConfirmationEmail("");

    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") || "").trim();
    const password = String(form.get("password") || "");
    const supabase = createClient(mode === "login" ? { rememberMe } : undefined);

    if (mode === "forgot") {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
      });
      setBusy(false);
      if (resetError) {
        setError(resetError.message);
        return;
      }
      setNotice("If an account uses that email, a password reset link is on its way. Check your inbox and spam folder.");
      return;
    }

    if (mode === "reset") {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      setBusy(false);
      if (updateError) {
        setError(updateError.message);
        return;
      }
      router.replace("/login?password=updated");
      router.refresh();
      return;
    }

    if (mode === "signup") {
      const confirmation = String(form.get("confirm_password") || "");
      if (password !== confirmation) {
        setBusy(false);
        setError("Those passwords do not match. Please check both fields.");
        return;
      }
      if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(password)) {
        setBusy(false);
        setError("Use at least 8 characters with an uppercase letter, a lowercase letter, and a number.");
        return;
      }
    }

    const result = mode === "signup"
      ? await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: form.get("name") },
            emailRedirectTo: `${window.location.origin}/auth/callback${redirectAfterAuth !== "/dashboard" ? `?next=${encodeURIComponent(redirectAfterAuth)}` : ""}`,
          },
        })
      : await supabase.auth.signInWithPassword({ email, password });

    setBusy(false);
    if (result.error) {
      const message = result.error.message.toLowerCase();
      const code = "code" in result.error && typeof result.error.code === "string" ? result.error.code : "";
      if (mode === "login" && (code === "email_not_confirmed" || message.includes("email not confirmed"))) {
        setConfirmationEmail(email);
        setError("Confirm your email address before logging in. Check your inbox for the confirmation link.");
      } else {
        setError(mode === "login" && message.includes("invalid")
          ? "Email or password is incorrect. Try again or reset your password."
          : result.error.message);
      }
      return;
    }
    if (mode === "signup" && !result.data.session) {
      setNotice("Account created. Confirm your email using the link we sent, then sign in to continue.");
      return;
    }

    router.push(redirectAfterAuth);
    router.refresh();
  }

  async function continueWithGoogle() {
    setBusy(true);
    setError("");
    const supabase = createClient({ rememberMe });
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback${redirectAfterAuth !== "/dashboard" ? `?next=${encodeURIComponent(redirectAfterAuth)}` : ""}` },
    });
    if (oauthError) {
      setBusy(false);
      setError(oauthError.message.includes("not enabled")
        ? "Google sign-in is not enabled for this Supabase project yet. You can still use email and password."
        : oauthError.message);
    }
  }

  async function resendConfirmation() {
    setBusy(true);
    setError("");
    const { error: resendError } = await createClient().auth.resend({ type: "signup", email: confirmationEmail });
    setBusy(false);
    if (resendError) {
      setError(resendError.message.toLowerCase().includes("rate")
        ? "A confirmation email was sent recently. Wait a little before requesting another."
        : resendError.message);
      return;
    }
    setNotice("A new confirmation link has been sent. Check your inbox and spam folder.");
    setConfirmationEmail("");
  }

  const isSignup = mode === "signup";
  const isLogin = mode === "login";
  const isForgot = mode === "forgot";
  const passwordLabel = mode === "reset" ? "New password" : "Password";

  return (
    <form className="auth-form" onSubmit={submit}>
      {isSignup && <div className="form-group">
        <label className="label" htmlFor="auth-name">Your name</label>
        <input className="input" id="auth-name" name="name" required autoComplete="name" maxLength={100} placeholder="Alex Morgan" disabled={busy} />
      </div>}

      {mode !== "reset" && <div className="form-group">
        <label className="label" htmlFor="auth-email">Email address</label>
        <input className="input" id="auth-email" name="email" type="email" required autoComplete="email" maxLength={254} placeholder="you@example.com" disabled={busy} />
      </div>}

      {mode !== "forgot" && <div className="form-group">
        <div className="auth-label-row">
          <label className="label" htmlFor="auth-password">{passwordLabel}</label>
          {isLogin && <Link href="/forgot-password" className="inline-link">Forgot password?</Link>}
        </div>
        <div className="auth-password-wrap">
          <input
            className="input"
            id="auth-password"
            name="password"
            type={showPassword ? "text" : "password"}
            minLength={isSignup || mode === "reset" ? 8 : undefined}
            pattern={isSignup || mode === "reset" ? "(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,}" : undefined}
            title={isSignup || mode === "reset" ? "At least 8 characters, with an uppercase letter, lowercase letter, and number." : undefined}
            required
            autoComplete={isLogin ? "current-password" : mode === "reset" ? "new-password" : "new-password"}
            placeholder={isSignup || mode === "reset" ? "At least 8 characters" : "Your password"}
            disabled={busy}
          />
          <button type="button" className="password-visibility" onClick={() => setShowPassword((shown) => !shown)} aria-label={showPassword ? "Hide password" : "Show password"} title={showPassword ? "Hide password" : "Show password"}>
            {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
        {(isSignup || mode === "reset") && <p className="auth-hint">Use 8 or more characters, including an uppercase letter, a lowercase letter, and a number.</p>}
      </div>}

      {(isSignup || mode === "reset") && <div className="form-group">
        <label className="label" htmlFor="auth-confirm-password">Confirm password</label>
        <input className="input" id="auth-confirm-password" name="confirm_password" type={showPassword ? "text" : "password"} minLength={8} required autoComplete="new-password" placeholder="Enter the same password again" disabled={busy} />
      </div>}

      {isLogin && <label className="auth-check-row">
        <input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} disabled={busy} />
        <span>Keep me signed in on this device</span>
      </label>}

      {isSignup && <>
        <label className="auth-check-row auth-terms-row">
          <input type="checkbox" name="terms" required disabled={busy} />
          <span>I agree to the <Link href="/terms" target="_blank" rel="noreferrer">Terms</Link> and have read the <Link href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</Link>.</span>
        </label>
        <p className="auth-hint">After email confirmation, add your UPI ID or QR in Settings before creating your first delivery.</p>
      </>}

      {notice && <div className="auth-notice" role="status">{notice}</div>}
      {error && <div className="alert" role="alert">{error}</div>}
      {confirmationEmail && <button type="button" className="auth-resend" onClick={resendConfirmation} disabled={busy}>Resend confirmation email</button>}

      <Button disabled={busy} style={{ width: "100%", marginTop: 6 }}>
        {busy ? "Please wait…" : isSignup ? "Create account" : isLogin ? "Log in" : isForgot ? "Send reset link" : "Save new password"}
      </Button>

      {(isLogin || isSignup) && <>
        <div className="auth-divider"><span>or</span></div>
        <button type="button" className="auth-google" onClick={continueWithGoogle} disabled={busy}>
          <GoogleMark /> Continue with Google
        </button>
        <p className="auth-provider-note">Google sign-in is available when enabled in the connected Supabase project.</p>
      </>}

      <div className="auth-foot">
        {isSignup ? <>Already have an account? <Link className="inline-link" href="/login">Log in</Link></>
          : isLogin ? <>New to Pay2Unlock? <Link className="inline-link" href="/signup">Create an account</Link></>
            : <>Remembered it? <Link className="inline-link" href="/login">Back to log in</Link></>}
      </div>
    </form>
  );
}

function GoogleMark() {
  return <svg aria-hidden="true" viewBox="0 0 48 48" width="17" height="17"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5Z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.6 2.9-2.2 5.3-4.6 6.9l7.3 5.7c4.3-4 7-9.9 7-17.1Z"/><path fill="#FBBC05" d="M10.4 28.6a14.5 14.5 0 0 1 0-9.2l-7.8-6.1a24 24 0 0 0 0 21.4l7.8-6.1Z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.8-5.8l-7.3-5.7c-2 1.3-4.7 2.1-8.5 2.1-6.3 0-11.7-4.2-13.6-9.9l-7.8 6.1C6.5 42.6 14.6 48 24 48Z"/></svg>;
}
