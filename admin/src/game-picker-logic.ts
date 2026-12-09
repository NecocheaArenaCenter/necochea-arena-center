// Pure ordering helpers for the reservation game picker (F26). Keeping this
// logic outside the React component makes it unit-testable: the first id is the
// primary game (position 0), adding dedupes, and removing the primary promotes
// the next selection automatically.
export function setPrimaryGame(value: readonly string[], id: string | null): string[] {
  if (!id) return value.slice(1);
  if (value[0] === id) return [...value];
  return [id, ...value.filter((existing) => existing !== id)];
}

export function addGame(value: readonly string[], id: string): string[] {
  if (!id || value.includes(id)) return [...value];
  return [...value, id];
}

export function removeGame(value: readonly string[], id: string): string[] {
  return value.filter((existing) => existing !== id);
}