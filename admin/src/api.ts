import type {
  BoxInfo,
  ClosuresPayload,
  ContentPayload,
  CreateReservationPayload,
  GamesPayload,
  HealthPayload,
  Overview,
  PricingTier,
  Profile,
  ReservationRow,
  SiteSettings,
} from "./types";

export class ApiError extends Error {
  readonly status: number;
  readonly fields: Record<string, string> | null;

  constructor(status: number, message: string, fields?: Record<string, string> | null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields ?? null;
  }
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(url, { ...init, headers });
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    let fields: Record<string, string> | null = null;
    try {
      const body = (await response.json()) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (body.error) message = body.error;
      if (body.fields) fields = body.fields;
    } catch {
      // keep the HTTP status message
    }
    throw new ApiError(response.status, message, fields);
  }
  return (await response.json()) as T;
}

function get<T>(url: string): Promise<T> {
  return request<T>(url);
}

function post<T>(url: string, body: unknown): Promise<T> {
  return request<T>(url, { method: "POST", body: JSON.stringify(body) });
}

export const fetchHealth = () => get<HealthPayload>("/api/health");
export const fetchOverview = (date: string) => get<Overview>(`/api/overview?date=${date}`);
export const fetchReservations = (date: string) =>
  get<ReservationRow[]>(`/api/reservations?date=${date}`);
export const fetchBoxes = (date: string) => get<BoxInfo[]>(`/api/boxes?date=${date}`);
export const fetchGames = () => get<GamesPayload>("/api/games");
export const fetchPricing = () => get<PricingTier[]>("/api/pricing");
export const fetchProfiles = () => get<Profile[]>("/api/profiles");
export const fetchSettings = () => get<SiteSettings>("/api/settings");
export const fetchContent = (includeDemo = false) =>
  get<ContentPayload>(`/api/content?includeDemo=${includeDemo ? "1" : "0"}`);
export const fetchClosuresRange = (from: string, to: string) =>
  get<ClosuresPayload>(`/api/closures?from=${from}&to=${to}`);
export const fetchClosuresMonth = (month: string) =>
  get<ClosuresPayload>(`/api/closures?month=${month}`);

export const createReservation = (payload: CreateReservationPayload) =>
  post<ReservationRow>("/api/reservations", payload);

export const approveReservationPayment = (id: string, proofReference?: string | null) =>
  post<ReservationRow>(
    `/api/reservations/${encodeURIComponent(id)}/approve-payment`,
    proofReference ? { proof_reference: proofReference } : {}
  );

export const completeReservation = (id: string) =>
  post<ReservationRow>(`/api/reservations/${encodeURIComponent(id)}/complete`, {});