"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDatabase } from "@/lib/db/client";
import { createSession, getCurrentProfile } from "@/lib/auth/session";
import {
  PASSWORD_RESET_COOKIE,
  buildPasswordResetEmail,
  buildPasswordResetRequestState,
  completePasswordReset,
  createPasswordResetRequest,
  type PasswordResetRequestResult,
} from "@/lib/auth/password-reset";
import { sendMail } from "@/lib/mail/provider";

export type ForgotPasswordState = {
  success?: string;
  error?: string;
  resetUrl?: string;
};

export type ResetPasswordState = {
  ok?: boolean;
  success?: string;
  error?: string;
  fieldErrors?: { new_password?: string; repeat_password?: string };
};

const INVALID_LINK_ERROR = "El enlace no es válido o venció. Pedí uno nuevo.";

function getText(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function getRaw(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function resolveSiteUrl(): URL {
  const configured = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
  try {
    const url = new URL(configured);
    if (url.protocol === "http:" || url.protocol === "https:") return url;
  } catch {
    // Fall through to the local default.
  }
  return new URL("http://localhost:3000");
}

function buildResetUrl(siteUrl: URL, token: string) {
  return new URL(`/recuperar/${encodeURIComponent(token)}`, siteUrl).toString();
}

// Requests are enumeration-safe: every non-empty identifier returns the same
// generic success text, including database errors, unknown accounts, unverified
// accounts and rate-limited requests.
export async function requestPasswordResetAction(
  _previousState: ForgotPasswordState,
  formData: FormData
): Promise<ForgotPasswordState> {
  const identifier = getText(formData, "identifier").toLowerCase();
  if (!identifier || identifier.length > 254) {
    return { error: "Ingresá tu nick o correo electrónico." };
  }

  const isDevelopment = process.env.NODE_ENV === "development";
  const siteUrl = resolveSiteUrl();
  // A decoy is random and never stored. It keeps the presence of the developer
  // link from revealing whether the account exists.
  const decoyResetUrl = buildResetUrl(siteUrl, randomBytes(32).toString("base64url"));
  let realResetUrl: string | undefined;
  let result: PasswordResetRequestResult = { created: false };

  try {
    const database = getDatabase();
    result = await createPasswordResetRequest(database, identifier);

    if (result.created && result.token && result.email) {
      realResetUrl = buildResetUrl(siteUrl, result.token);
      const message = await buildPasswordResetEmail(database, {
        nick: result.username ?? identifier,
        resetUrl: realResetUrl,
        siteUrl: siteUrl.origin,
      });
      await sendMail({
        to: result.email,
        subject: message.subject,
        text: message.body,
      });
    }
  } catch (error) {
    console.error("Password reset request failed.", error);
    result = { created: false };
  }

  return buildPasswordResetRequestState(result, {
    isDevelopment,
    realResetUrl,
    decoyResetUrl,
  });
}

// The email link already opened a short-lived session and stored the raw token
// in an HttpOnly cookie. On success the reset cookie is removed and a full
// session is issued.
export async function completePasswordResetAction(
  _previousState: ResetPasswordState,
  formData: FormData
): Promise<ResetPasswordState> {
  const profile = await getCurrentProfile();
  if (!profile) {
    return { error: "Tu sesión venció. Volvé a abrir el enlace de recuperación." };
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(PASSWORD_RESET_COOKIE)?.value;
  if (!token) {
    return { error: INVALID_LINK_ERROR };
  }

  let result;
  try {
    result = await completePasswordReset(getDatabase(), token, {
      newPassword: getRaw(formData, "new_password"),
      repeatPassword: getRaw(formData, "repeat_password"),
      expectedProfileId: profile.id,
    });
  } catch (error) {
    console.error("Password reset completion failed.", error);
    return { error: "No se pudo restablecer la contraseña. Volvé a intentarlo." };
  }

  if (!result.ok) {
    // A token error means the link is unusable, so drop the now-meaningless
    // cookie. Field errors keep it so the user can correct the password.
    if (Object.keys(result.fieldErrors).length === 0) {
      cookieStore.delete(PASSWORD_RESET_COOKIE);
    }
    return { error: result.error, fieldErrors: result.fieldErrors };
  }

  cookieStore.delete(PASSWORD_RESET_COOKIE);
  await createSession(result.profileId);
  revalidatePath("/");
  redirect("/?cuenta=perfil");
}
