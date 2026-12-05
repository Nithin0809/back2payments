import { createBrowserClient } from "@supabase/ssr";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export function createClient(options?: { rememberMe?: boolean }) {
  if (options?.rememberMe === undefined) return createBrowserClient(url, key);

  return createBrowserClient(url, key, {
    // Keep the auth cookie in sync with the same SSR cookie name, while
    // allowing sign-in to choose a browser-session cookie or a persistent one.
    isSingleton: false,
    cookieOptions: options.rememberMe ? { maxAge: 60 * 60 * 24 * 365 } : {},
  });
}
