// Type declarations for phone.mjs (shared runtime module).
export function normalizePhone(value: string | number | null | undefined): string | null;
export function normalizePhoneParts(
  area: string | number | null | undefined,
  number: string | number | null | undefined
): string | null;
export function splitStoredPhone(
  value: string | number | null | undefined
): { area: string; number: string } | null;
export function formatPhoneDisplay(value: string | number | null | undefined): string;
