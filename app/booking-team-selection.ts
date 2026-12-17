import { clampTeamSize } from "@/lib/booking/team-size";

type TeamSelectionListener = (count: number) => void;

let latestTeamSelection: number | null = null;
const listeners = new Set<TeamSelectionListener>();

export function requestTeamSelection(count: number): number {
  const next = clampTeamSize(count);
  latestTeamSelection = next;
  for (const listener of listeners) listener(next);
  return next;
}

export function getLatestTeamSelection(): number | null {
  return latestTeamSelection;
}

export function consumeLatestTeamSelection(): number | null {
  const value = latestTeamSelection;
  latestTeamSelection = null;
  return value;
}

export function clearLatestTeamSelection(): void {
  latestTeamSelection = null;
}

export function subscribeTeamSelection(listener: TeamSelectionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function buildTeamSelectionUrl(pathname: string, search: string, count: number): string {
  const params = new URLSearchParams(search);
  params.set("team", String(clampTeamSize(count)));
  const base = pathname || "/";
  return `${base}?${params.toString()}#calendario`;
}

export function getCalendarScrollBehavior(reduceMotion: boolean): ScrollBehavior {
  return reduceMotion ? "auto" : "smooth";
}
