import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const requestedPath = request.nextUrl.searchParams.get("next");
      const nextPath = requestedPath === "/reset-password" || (requestedPath?.startsWith("/team/accept?token=") && !requestedPath.startsWith("//")) ? requestedPath : "/dashboard";
      return NextResponse.redirect(new URL(nextPath, request.url));
    }
  }
  return NextResponse.redirect(new URL("/login?error=confirmation", request.url));
}
