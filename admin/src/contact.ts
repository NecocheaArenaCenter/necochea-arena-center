/**
 * vCard contact export (F33). WhatsApp links cannot create phone address-book
 * contacts, so the owner downloads a .vcf and imports it manually into the
 * phone/computer address book. Then WhatsApp Web/Desktop can show the name.
 */
export interface ContactInput {
  fullName?: string | null;
  username?: string | null;
  phone?: string | null;
}

/** Strip formatting and require a plausible international mobile number. */
export function normalizeContactPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, "");
  return /^\d{11,15}$/.test(digits) ? digits : null;
}

export function escapeVCardValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function cleanUsername(username: string | null | undefined): string {
  return (username ?? "").trim().replace(/^@+/, "");
}

function buildStructuredName(fullName: string, username: string): string {
  const name = fullName.trim();
  if (!name) return "N:;" + escapeVCardValue(username) + ";;;";
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return "N:" + escapeVCardValue(parts[0]) + ";;;;";
  const family = parts[parts.length - 1];
  const given = parts.slice(0, -1).join(" ");
  return "N:" + escapeVCardValue(family) + ";" + escapeVCardValue(given) + ";;;";
}

/**
 * Build a VERSION:3.0 vCard with CRLF line endings. Returns null when there is
 * no valid phone (or no display name) so callers can hide the download button.
 */
export function buildContactVCard(input: ContactInput): string | null {
  const phone = normalizeContactPhone(input.phone);
  if (!phone) return null;
  const fullName = (input.fullName ?? "").trim();
  const username = cleanUsername(input.username);
  if (!fullName && !username) return null;

  const fn =
    fullName && username
      ? fullName + " (@" + username + ")"
      : fullName || "@" + username;

  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    "FN:" + escapeVCardValue(fn),
    buildStructuredName(fullName, username),
    "TEL;TYPE=CELL;TYPE=VOICE:+" + phone,
    "END:VCARD",
  ];
  return lines.join("\r\n") + "\r\n";
}

export function contactFileName(username: string | null | undefined): string {
  const safe = cleanUsername(username).replace(/[^A-Za-z0-9._-]/g, "_");
  return "contacto-" + (safe || "perfil") + ".vcf";
}

/** Trigger a browser download of the vCard; returns false if no valid phone. */
export function downloadContact(input: ContactInput): boolean {
  const vcard = buildContactVCard(input);
  if (!vcard) return false;
  const blob = new Blob([vcard], { type: "text/vcard;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = contactFileName(input.username);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}