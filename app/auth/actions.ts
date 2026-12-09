"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { getDatabase } from "@/lib/db/client";
import {
  createPasswordHash,
  createSession,
  destroySession,
  verifyPassword,
} from "@/lib/auth/session";
import { normalizePhoneParts } from "@/lib/messages/phone.mjs";
import {
  buildWelcomeLink,
  createWelcomeToken,
  resolveSiteUrl,
} from "@/lib/auth/welcome-token.mjs";

export type AuthFormState = {
  error?: string;
  success?: string;
  confirmationUrl?: string;
};

function getText(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export async function signUpAction(
  _previousState: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  if (process.env.NODE_ENV !== "development") {
    // Explicit operator decision: public signup stays disabled outside
    // development until the real domain is configured (NEXT_PUBLIC_SITE_URL)
    // and the operator lifts this gate. Activation is the assisted WhatsApp
    // welcome link (an admin sends it after the manual signup), not the mail
    // provider, so the old email-provider gate text no longer applies.
    return {
      error:
        "El registro público todavía no está habilitado. Un administrador activa la cuenta con el enlace de bienvenida que te envía por WhatsApp.",
    };
  }

  const username = getText(formData, "username").toLowerCase();
  const fullName = getText(formData, "fullName");
  const phoneArea = getText(formData, "phoneArea");
  const phoneNumber = getText(formData, "phoneNumber");
  const email = getText(formData, "email").toLowerCase();
  const password = formData.get("password");
  const phone = normalizePhoneParts(phoneArea, phoneNumber);

  if (!/^[a-z0-9_]{3,24}$/.test(username)) {
    return {
      error: "El nick debe tener entre 3 y 24 caracteres: letras, números o guion bajo.",
    };
  }
  if (fullName.length < 2 || fullName.length > 100) {
    return { error: "Ingresá tu nombre y apellido." };
  }
  if (!phone) {
    return {
      error: "Ingresá el código de área y el número sin 15 (ej. 2262 y 217319).",
    };
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Ingresá un correo electrónico válido." };
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return { error: "La contraseña debe tener entre 8 y 128 caracteres." };
  }

  const siteUrl = resolveSiteUrl();
  try {
    const url = new URL("/auth/callback", siteUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("Unsupported site URL protocol.");
    }
  } catch (error) {
    console.error("NEXT_PUBLIC_SITE_URL is invalid.", error);
    return { error: "La dirección del sitio configurada para confirmar el correo no es válida." };
  }

  const profileId = randomUUID();
  const now = new Date();
  const welcomeToken = createWelcomeToken(now);
  const passwordHash = await createPasswordHash(password);
  const database = getDatabase();

  // The global unique index (migration 0005) covers demo and real nicks alike.
  const usernameOwner = await database.execute({
    sql: "SELECT 1 FROM profiles WHERE lower(username) = ? LIMIT 1",
    args: [username],
  });
  if (usernameOwner.rows.length > 0) {
    return { error: "Ese nick ya está en uso. Elegí otro." };
  }

  const transaction = await database.transaction("write");

  try {
    // phone_verified_at is left out on purpose: a new real account is pending
    // until the welcome link (or an assisted admin action) activates it.
    await transaction.execute({
      sql: `INSERT INTO profiles
            (id, username, full_name, phone, role, is_demo, created_at)
            VALUES (?, ?, ?, ?, 'user', 0, ?)`,
      args: [profileId, username, fullName, phone, now.toISOString()],
    });
    await transaction.execute({
      sql: `INSERT INTO auth_accounts
            (profile_id, email, password_hash, email_verified_at, created_at)
            VALUES (?, ?, ?, NULL, ?)`,
      args: [profileId, email, passwordHash, now.toISOString()],
    });
    await transaction.execute({
      sql: `INSERT INTO welcome_tokens
            (id, profile_id, token_hash, expires_at, used_at, sent_at, created_at)
            VALUES (?, ?, ?, ?, NULL, NULL, ?)`,
      args: [
        welcomeToken.id,
        profileId,
        welcomeToken.tokenHash,
        welcomeToken.expiresAt,
        welcomeToken.createdAt,
      ],
    });
    await transaction.commit();
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    const message = errorText(error);
    if (
      message.includes("profiles.username") ||
      message.includes("profiles_username_global")
    ) {
      return { error: "Ese nick ya está en uso. Elegí otro." };
    }
    if (message.includes("auth_accounts.email")) {
      return { error: "Ese correo ya tiene una cuenta. Probá iniciar sesión." };
    }
    console.error("SQLite sign-up failed.", error);
    return { error: "No se pudo completar el registro. Volvé a intentarlo." };
  } finally {
    transaction.close();
  }

  return {
    success:
      "Cuenta creada. Un administrador te va a enviar la bienvenida por WhatsApp. En desarrollo podés abrir el enlace de bienvenida.",
    confirmationUrl: buildWelcomeLink(siteUrl, welcomeToken.token),
  };
}

export async function signInAction(
  _previousState: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  const identifier = getText(formData, "identifier").toLowerCase();
  const password = formData.get("password");

  if (!identifier || identifier.length > 254) {
    return { error: "Ingresá tu nick o correo electrónico." };
  }
  if (typeof password !== "string" || password.length === 0 || password.length > 128) {
    return { error: "Ingresá tu contraseña." };
  }
  if (identifier.includes("@") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)) {
    return { error: "Ingresá un correo electrónico válido." };
  }
  if (!identifier.includes("@") && !/^[a-z0-9_]{3,24}$/.test(identifier)) {
    return { error: "El nick o la contraseña no son correctos." };
  }

  let mustChangePassword = false;
  try {
    const result = await getDatabase().execute({
      sql: `SELECT p.id, a.password_hash, p.phone_verified_at, a.must_change_password
            FROM profiles p
            JOIN auth_accounts a ON a.profile_id = p.id
            WHERE p.is_demo = 0 AND
              (p.username = ? COLLATE NOCASE OR a.email = ? COLLATE NOCASE)
            LIMIT 1`,
      args: [identifier, identifier],
    });
    const account = result.rows[0];
    if (
      !account ||
      typeof account.id !== "string" ||
      typeof account.password_hash !== "string" ||
      !(await verifyPassword(password, account.password_hash))
    ) {
      return { error: "El nick o el correo electrónico no son correctos." };
    }
    // Email is a contact field only: access depends on the assisted WhatsApp
    // activation (phone_verified_at), not on an email confirmation.
    if (account.phone_verified_at === null) {
      return {
        error:
          "Primero activá tu cuenta desde el enlace de bienvenida que te enviamos por WhatsApp.",
      };
    }

    await createSession(account.id);
    mustChangePassword = Number(account.must_change_password) === 1;
  } catch (error) {
    console.error("SQLite sign-in failed.", error);
    return { error: "No se pudo iniciar sesión. Volvé a intentarlo." };
  }

  redirect(mustChangePassword ? "/?cuenta=cambiar-password" : "/");
}

export async function signOutAction() {
  try {
    await destroySession();
  } catch (error) {
    console.error("SQLite sign-out failed.", error);
    redirect("/?cuenta=perfil");
  }
  redirect("/");
}
