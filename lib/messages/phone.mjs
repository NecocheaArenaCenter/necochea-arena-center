// Read-time phone normalization for reservation messages (F22).
//
// Stored profile/guest phones stay untouched: this helper only produces the
// digits-only international form the admin uses to open WhatsApp. It accepts
// the common Argentine formats and rejects demo placeholders and garbage.
//
// Output: "549" + 10-digit national mobile number (13 digits), or null.

const AR_COUNTRY_CODE = "54";
const AR_MOBILE_PREFIX = "9";
const AR_MOBILE_PREFIX_WITH_COUNTRY = "549";

// Local mobile numbers are written with a leading 0 and the "15" separator
// between the area code (2-4 digits) and the subscriber number (6-8 digits).
const LOCAL_MOBILE_SEPARATOR = /^(\d{2,4})15(\d{6,8})$/;

function buildMobile(national) {
  if (national.length < 10) return null;
  // Demo fixtures use placeholders such as 000 000 0000; real area codes never
  // start with three zeros.
  if (national.startsWith("000")) return null;
  // Also reject 1111111111-style filler numbers.
  if (/^(\d)\1+$/.test(national)) return null;
  const result = `${AR_MOBILE_PREFIX_WITH_COUNTRY}${national}`;
  if (result.length < 12 || result.length > 13) return null;
  return result;
}

export function normalizePhone(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" && typeof value !== "number") return null;

  let digits = String(value).replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length < 10) return null;

  // International form: +54 9 11 1234-5678 (the mobile "9" is optional).
  if (digits.startsWith(AR_COUNTRY_CODE)) {
    let national = digits.slice(AR_COUNTRY_CODE.length);
    if (national.startsWith(AR_MOBILE_PREFIX)) national = national.slice(1);
    return buildMobile(national);
  }

  // Local form: 011 15 1234-5678 / 0 221 15 123-4567.
  if (digits.startsWith("0")) {
    let national = digits.slice(1);
    const local = LOCAL_MOBILE_SEPARATOR.exec(national);
    if (local) national = `${local[1]}${local[2]}`;
    return buildMobile(national);
  }

  // Mobile without country but with the "9" prefix: 9 11 1234 5678.
  if (digits.startsWith(AR_MOBILE_PREFIX) && digits.length === 11) {
    return buildMobile(digits.slice(1));
  }

  // Bare national number: 11 1234 5678 / 221 123 4567.
  return buildMobile(digits);
}
