export type TeammateOption = {
  username: string;
};

/**
 * Filters public invite options by username only (case-insensitive), excluding
 * the organizer and already-selected teammates. Full names are never used.
 */
export function filterTeammateOptions<T extends TeammateOption>(
  options: readonly T[],
  query: string,
  exclude: readonly string[],
  limit = 8
): T[] {
  const needle = query.trim().toLowerCase();
  const excluded = new Set(exclude.map((name) => name.toLowerCase()));
  const matches: T[] = [];

  for (const option of options) {
    const username = option.username.toLowerCase();
    if (excluded.has(username)) continue;
    if (needle && !username.includes(needle)) continue;
    matches.push(option);
    if (matches.length >= limit) break;
  }

  return matches;
}
