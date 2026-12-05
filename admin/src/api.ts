import type {
  BoxInfo,
  ClosuresPayload,
  ContentPayload,
  GamesPayload,
  HealthPayload,
  Overview,
  Profile,
  ReservationRow,
} from "./types";

async function get<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep the HTTP status message
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

export const fetchHealth = () => get<HealthPayload>("/api/health");
export const fetchOverview = (date: string) => get<Overview>(`/api/overview?date=${date}`);
export const fetchReservations = (date: string) =>
  get<ReservationRow[]>(`/api/reservations?date=${date}`);
export const fetchBoxes = (date: string) => get<BoxInfo[]>(`/api/boxes?date=${date}`);
export const fetchGames = () => get<GamesPayload>("/api/games");
export const fetchProfiles = () => get<Profile[]>("/api/profiles");
export const fetchContent = (includeDemo = false) =>
  get<ContentPayload>(`/api/content?includeDemo=${includeDemo ? "1" : "0"}`);
export const fetchClosuresRange = (from: string, to: string) =>
  get<ClosuresPayload>(`/api/closures?from=${from}&to=${to}`);
export const fetchClosuresMonth = (month: string) =>
  get<ClosuresPayload>(`/api/closures?month=${month}`);