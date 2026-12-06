import { NextResponse, type NextRequest } from "next/server";
import {
  consumeEmailVerificationToken,
  createSession,
} from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token");
  if (!token) {
    return NextResponse.redirect(new URL("/login?error=confirmation", request.url));
  }

  let mustChangePassword = false;

  try {
    const verification = await consumeEmailVerificationToken(token);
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
