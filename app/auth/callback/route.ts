import { NextResponse, type NextRequest } from "next/server";
import { resolveSiteUrl } from "@/lib/auth/welcome-token.mjs";

// Legacy entry point for welcome links already sent. It must stay database-free:
// link previews and bots can request it, so it only redirects to the
// confirmation page that consumes the token on an explicit form submit.
export function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token");
  const siteUrl = resolveSiteUrl();
  if (!token) {
    return NextResponse.redirect(new URL("/login?error=confirmation", siteUrl));
  }

  return NextResponse.redirect(
    new URL("/auth/welcome?token=" + encodeURIComponent(token), siteUrl)
  );
}
