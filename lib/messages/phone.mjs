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

// Signup helpers (F22b). The admin gathers the area code and the subscriber
// number separately, so these helpers build the canonical stored value and
// split it back for display.
//
// Area-code table is curated, not exhaustive: it exists to place the space in
// "+54 9 <area> <number>" for the admin UI. It covers Buenos Aires (11),
// CABA surroundings, the main 3-digit codes and the Necochea/Quequén 4-digit
// codes. Unknown prefixes fall back to a 3-digit split. The stored value
// ("+549<area><numero>") is canonical; display is best-effort only.

const AREA_CODES_4 = new Set([
  "2261", "2262", "2264", "2265", "2266", "2267", "2268",
  "2202", "2203", "2221", "2224", "2225", "2226", "2227", "2228",
  "2231", "2232", "2233", "2234", "2235", "2236",
]);

const AREA_CODES_3 = new Set([
  "220", "221", "223", "230", "236", "237", "249",
  "260", "261", "263", "264", "266", "280", "291", "292", "294", "297", "298", "299",
  "341", "342", "343", "345", "348", "349", "351", "353", "358",
  "362", "364", "370", "371", "372", "376", "379", "380", "381", "383", "385", "387", "388", "389",
]);

const NATIONAL_NUMBER_LENGTH = 10;

export function normalizePhoneParts(area, number) {
  if (area === null || area === undefined || number === null || number === undefined) {
    return null;
  }
  const areaDigits = String(area).replace(/\D/g, "");
  const numberDigits = String(number).replace(/\D/g, "");
  if (areaDigits.length < 2 || areaDigits.length > 4) return null;
  if (numberDigits.length < 6 || numberDigits.length > 8) return null;
  if (areaDigits.length + numberDigits.length !== NATIONAL_NUMBER_LENGTH) return null;
  // Area codes never start with 0; all-zero parts are demo placeholders.
  if (areaDigits.startsWith("0")) return null;
  if (/^0+$/.test(areaDigits) || /^0+$/.test(numberDigits)) return null;
  const national = `${areaDigits}${numberDigits}`;
  // Reject 1111111111-style filler numbers.
  if (/^(\d)\1+$/.test(national)) return null;
  return `+${AR_MOBILE_PREFIX_WITH_COUNTRY}${national}`;
}

export function splitStoredPhone(value) {
  if (value === null || value === undefined) return null;
  let digits = String(value).replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);

  if (digits.startsWith(AR_COUNTRY_CODE)) {
    digits = digits.slice(AR_COUNTRY_CODE.length);
    if (digits.startsWith(AR_MOBILE_PREFIX)) digits = digits.slice(1);
  } else if (digits.startsWith("0")) {
    // Legacy local mobile: 0<area>15<number>. Drop the trunk 0 and the 15
    // separator so the national part matches the canonical 10 digits.
    const local = LOCAL_MOBILE_SEPARATOR.exec(digits.slice(1));
    digits = local ? `${local[1]}${local[2]}` : digits.slice(1);
  } else if (digits.startsWith(AR_MOBILE_PREFIX) && digits.length === 11) {
    // Mobile written as 9<area><number> without the country code.
    digits = digits.slice(1);
  }

  const national = digits;
  if (national.length !== NATIONAL_NUMBER_LENGTH) return null;

  const area4 = national.slice(0, 4);
  if (AREA_CODES_4.has(area4)) {
    return { area: area4, number: national.slice(4) };
  }
  const area3 = national.slice(0, 3);
  if (AREA_CODES_3.has(area3)) {
    return { area: area3, number: national.slice(3) };
  }
  if (national.startsWith("11")) {
    return { area: "11", number: national.slice(2) };
  }
  return { area: area3, number: national.slice(3) };
}

export function formatPhoneDisplay(value) {
  const parts = splitStoredPhone(value);
  if (!parts) return String(value ?? "");
  return `+54 9 ${parts.area} ${parts.number}`;
}
