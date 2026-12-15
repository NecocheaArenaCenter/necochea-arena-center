import { NextResponse, type NextRequest } from "next/server";
import { getDatabase } from "@/lib/db/client";
import { createSession } from "@/lib/auth/session";
import { resolveSiteUrl } from "@/lib/auth/welcome-token.mjs";
import {
  PASSWORD_RESET_COOKIE,
  PASSWORD_RESET_TTL_MINUTES,
  validatePasswordResetToken,
} from "@/lib/auth/password-reset";

type RouteContext = { params: Promise<{ token: string }> };

// Email link entry point. A valid token opens a short-lived session and drops
// the raw token into an HttpOnly cookie that the reset form reads on submit.
export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const { token } = await context.params;
    const valid = await validatePasswordResetToken(getDatabase(), token);
    if (!valid) {
      return NextResponse.redirect(new URL("/recuperar?error=invalid", resolveSiteUrl()));
    }

    await createSession(valid.profileId, {
      ttlSeconds: PASSWORD_RESET_TTL_MINUTES * 60,
    });

    const response = NextResponse.redirect(
      new URL("/?cuenta=cambiar-password&reset=1", resolveSiteUrl())
    );
    response.cookies.set(PASSWORD_RESET_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: process.env.NODE_ENV === "production",
      maxAge: PASSWORD_RESET_TTL_MINUTES * 60,
    });
    return response;
  } catch (error) {
    console.error("Password reset link could not be opened.", error);
    return NextResponse.redirect(new URL("/recuperar?error=invalid", resolveSiteUrl()));
  }
}
