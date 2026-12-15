"use server";

import { redirect } from "next/navigation";
import { getDatabase } from "@/lib/db/client";
import { consumeEmailVerificationToken, createSession } from "@/lib/auth/session";
import { consumeWelcomeToken } from "@/lib/auth/welcome";

// The GET page only renders the confirmation; this action is the single point
// that consumes the token and opens the session.
export async function activateWelcomeAction(formData: FormData) {
  const rawToken = formData.get("token");
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!token) {
    redirect("/login?error=confirmation");
  }

  let destination = "/login?error=confirmation";
  try {
    const verification =
      (await consumeWelcomeToken(getDatabase(), token)) ??
      (await consumeEmailVerificationToken(token));
    if (verification) {
      await createSession(verification.profileId);
      destination = verification.mustChangePassword ? "/?cuenta=cambiar-password" : "/";
    }
  } catch (error) {
    console.error("SQLite welcome activation failed.", error);
  }

  redirect(destination);
}
