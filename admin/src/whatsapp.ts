/**
 * Shared WhatsApp Web open helper (F33).
 *
 * Every individual message opens in the same *named* browser tab so repeated
 * clicks replace the chat instead of piling up tabs. A tab opened manually by
 * the user has no name and cannot be adopted; the first click opens the named
 * tab and later clicks reuse it.
 */
export const WHATSAPP_WINDOW_NAME = "nac-whatsapp";

export const WHATSAPP_URL_PREFIX = "https://web.whatsapp.com/send?phone=";

/**
 * Fail closed: only accept 11-15 digits after stripping. The admin server
 * already sends a validated 13-digit AR mobile (or null), so a malformed raw
 * phone can never produce a bogus WhatsApp Web link.
 */
export function normalizeWhatsAppPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, "");
  return /^\d{11,15}$/.test(digits) ? digits : null;
}

export function buildWhatsAppUrl(phone: string | null | undefined, text: string): string | null {
  const digits = normalizeWhatsAppPhone(phone);
  if (!digits) return null;
  return WHATSAPP_URL_PREFIX + digits + "&text=" + encodeURIComponent(text);
}

/** Open a fixed web.whatsapp.com URL in the shared named tab. */
export function openWhatsApp(url: string): Window | null {
  return window.open(url, WHATSAPP_WINDOW_NAME);
}

/**
 * Pre-open the named tab synchronously inside the click gesture (needed by
 * Firefox when the URL is only known after an async server call).
 */
export function preopenWhatsAppTab(): Window | null {
  return window.open("about:blank", WHATSAPP_WINDOW_NAME);
}