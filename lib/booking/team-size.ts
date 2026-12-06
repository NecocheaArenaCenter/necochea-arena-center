export const TEAM_SIZE_MIN = 1;
export const TEAM_SIZE_MAX = 6;

export function clampTeamSize(value: string | number | null | undefined): number {
  const parsed = typeof value === "number" ? value : Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) return TEAM_SIZE_MIN;
  return Math.min(TEAM_SIZE_MAX, Math.max(TEAM_SIZE_MIN, Math.round(parsed)));
}
