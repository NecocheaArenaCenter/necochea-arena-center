// Welcome token helpers shared by the Next app and the admin server (F22B).
//
// The assisted welcome link replaces the raw email confirmation as the normal
// activation path: an administrator sends it over WhatsApp, the user opens it
// and the callback marks both phone_verified_at and email_verified_at. This
// module is free of server-only and of Next imports so the admin tooling can
// import it too.

import { createHash, randomBytes, randomUUID } from "node:crypto";

// Seven days is long enough for an administrator to send the assisted WhatsApp
// welcome after a manual signup, while staying short for a link that may be
// forwarded inside a chat. A longer TTL would leave a usable activation link
// around indefinitely, a shorter one would expire before the conversation
// happens.
export const WELCOME_TTL_HOURS = 168;

export const WELCOME_TEMPLATE_KEY = "bienvenida";

export const WELCOME_FALLBACK_BODY =
  "\u00a1Hola {nick}! Creaste una cuenta en Necochea Arena Center. Apret\u00e1 este link para terminar el armado: {link}. Necochea Arena Center \u00b7 {sitio}";

export const DEFAULT_SITE_URL = "http://localhost:3000";

export function hashWelcomeToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function createWelcomeToken(now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  const createdAt = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + WELCOME_TTL_HOURS * 60 * 60 * 1000
  ).toISOString();

  return {
    id: randomUUID(),
    token,
    tokenHash: hashWelcomeToken(token),
    expiresAt,
    createdAt,
  };
}

export function buildWelcomeLink(siteUrl, token) {
  const url = new URL("/auth/callback", siteUrl);
  url.searchParams.set("token", token);
  return url.toString();
}

export function renderWelcomeBody(template, link, options = {}) {
  const body =
    typeof template === "string" && template.trim() ? template : WELCOME_FALLBACK_BODY;
  // Split/join keeps "$" sequences from being read as replacement patterns.
  let output = body.split("{link}").join(link);
  const nick = typeof options.nick === "string" ? options.nick : "";
  const siteUrl = typeof options.siteUrl === "string" ? options.siteUrl : "";
  if (nick) output = output.split("{nick}").join(nick);
  if (siteUrl) output = output.split("{sitio}").join(siteUrl);
  return output;
}

export function resolveSiteUrl(value = process.env.NEXT_PUBLIC_SITE_URL) {
  const candidate = typeof value === "string" ? value.trim() : "";
  if (!candidate) return DEFAULT_SITE_URL;

  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return DEFAULT_SITE_URL;
    }
    return candidate;
  } catch {
    return DEFAULT_SITE_URL;
  }
}
