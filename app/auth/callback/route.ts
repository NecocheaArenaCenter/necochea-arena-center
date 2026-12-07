import { NextResponse, type NextRequest } from "next/server";
import { getDatabase } from "@/lib/db/client";
import {
  consumeEmailVerificationToken,
  createSession,
} from "@/lib/auth/session";
import { consumeWelcomeToken } from "@/lib/auth/welcome";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token");
  if (!token) {
    return NextResponse.redirect(new URL("/login?error=confirmation", request.url));
  }

  let mustChangePassword = false;

  try {
    // The assisted WhatsApp welcome link is the normal activation path. The
    // legacy email token is kept as a fallback so links already sent still work.
    const verification =
      (await consumeWelcomeToken(getDatabase(), token)) ??
      (await consumeEmailVerificationToken(token));
    if (!verification) {
      return NextResponse.redirect(new URL("/login?error=confirmation", request.url));
    }
    await createSession(verification.profileId);
    mustChangePassword = verification.mustChangePassword;
  } catch (error) {
    console.error("SQLite email confirmation failed.", error);
    return NextResponse.redirect(new URL("/login?error=confirmation", request.url));
  }

  const destination = mustChangePassword ? "/?cuenta=cambiar-password" : "/";
  return NextResponse.redirect(new URL(destination, request.url));
}
