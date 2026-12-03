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

  try {
    const profileId = await consumeEmailVerificationToken(token);
    if (!profileId) {
      return NextResponse.redirect(new URL("/login?error=confirmation", request.url));
    }
    await createSession(profileId);
  } catch (error) {
    console.error("SQLite email confirmation failed.", error);
    return NextResponse.redirect(new URL("/login?error=confirmation", request.url));
  }

  return NextResponse.redirect(new URL("/cuenta", request.url));
}
