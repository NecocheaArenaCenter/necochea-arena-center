import type {
  AgentCommandInput,
  AvailabilityPayload,
  BoxDayDetail,
  BoxInfo,
  ClosuresPayload,
  ContactInput,
  ContentPayload,
  CreateUserInput,
  AddPlayerPayload,
  CreateReservationPayload,
  DeleteUserResult,
  Expense,
  ExpenseCategory,
  ExpenseCategoryInput,
  ExpenseInput,
  Game,
  GameInput,
  GamesAnalytics,
  GamesPayload,
  HealthPayload,
  MessageTemplate,
  Overview,
  PcsPayload,
  PilotAgent,
  PilotCommand,
  Platform,
  PlatformInput,
  PricingInput,
  PricingTier,
  Profile,
  RecoveryLinkResult,
  ReservationMessagesPayload,
  ReservationRow,
  ReservationStatus,
  ResetPasswordResult,
  SettingsInput,
  SiteContactRow,
  SiteSettings,
  UpdateUserIdentityInput,
  UpdateUserIdentityResult,
  UpdateUserPhoneInput,
  UpdateUserPhoneResult,
  WelcomePendingRow,
  WelcomeSendResult,
  BuffetProduct,
  BuffetProductInput,
  BuffetReport,
  BuffetReportPeriod,
  BuffetSale,
  BuffetSaleInput,
  BuffetStockInput,
  BuffetStockMovement,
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
    let bodyError: string | null = null;
    try {
      const body = (await response.json()) as {
        error?: string;
        fields?: Record<string, string>;
      };
      if (body.error) bodyError = body.error;
      if (body.fields) fields = body.fields;
    } catch {
      // keep the HTTP status message
    }
    const stalePost =
      response.status === 404 &&
      init.method === "POST" &&
      (!bodyError || bodyError.startsWith("Ruta desconocida"));
    if (stalePost) {
      // Only a genuinely unknown POST route means the running admin is old.
      // Legitimate 404s (missing entity) keep their specific server message.
      message =
        "La ruta no existe en el admin que está corriendo. Reiniciá el admin (npm run admin) y volvé a intentar." +
        (bodyError ? " (" + bodyError + ")" : "");
    } else if (bodyError) {
      message = bodyError;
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

export interface DataVersionPayload {
  signature: string;
  stale?: boolean;
}
export const fetchDataVersion = () => get<DataVersionPayload>("/api/data-version");
export const fetchHealth = () => get<HealthPayload>("/api/health");
export const fetchOverview = (date: string) => get<Overview>(`/api/overview?date=${date}`);
export const fetchReservations = (date: string) =>
  get<ReservationRow[]>(`/api/reservations?date=${date}`);
export const fetchReservationsRange = (from: string, to: string) =>
  get<ReservationRow[]>(`/api/reservations?from=${from}&to=${to}`);
export const fetchPcs = (date: string) => get<PcsPayload>(`/api/pcs?date=${date}`);
export const fetchAgents = () => get<PilotAgent[]>("/api/agents");
export const registerAgent = (payload: {
  id: string;
  display_name?: string;
  hostname?: string;
  ip?: string;
  force?: boolean;
}) => post<{ agent: PilotAgent; token: string }>("/api/agents", payload);
export const sendAgentCommand = (id: string, payload: AgentCommandInput) =>
  post<PilotCommand>(`/api/agents/${encodeURIComponent(id)}/commands`, payload);
export const fetchBoxes = (date: string) => get<BoxInfo[]>(`/api/boxes?date=${date}`);
export const fetchBoxDay = (id: string, date: string) =>
  get<BoxDayDetail>(`/api/boxes/${encodeURIComponent(id)}/day?date=${date}`);
export const fetchGames = () => get<GamesPayload>("/api/games");
export const fetchGamesAnalytics = (days = 30) =>
  get<GamesAnalytics>(`/api/analytics/games?days=${days}`);
export const fetchPricing = () => get<PricingTier[]>("/api/pricing");
export const fetchProfiles = () => get<Profile[]>("/api/profiles");
export const fetchPendingWelcomes = () => get<WelcomePendingRow[]>("/api/welcome/pending");
export const fetchSettings = () => get<SiteSettings>("/api/settings");
export const fetchMessageTemplates = () => get<MessageTemplate[]>("/api/messages");
export const fetchReservationMessages = (id: string) =>
  get<ReservationMessagesPayload>(`/api/reservations/${encodeURIComponent(id)}/messages`);
export const updateMessageTemplate = (key: string, body: string) =>
  post<MessageTemplate>(`/api/messages/${encodeURIComponent(key)}`, { body });
export const resetMessageTemplate = (key: string) =>
  post<MessageTemplate>(`/api/messages/${encodeURIComponent(key)}/reset`, {});
export const createRecoveryLink = (id: string) =>
  post<RecoveryLinkResult>(`/api/users/${encodeURIComponent(id)}/recovery-link`, {});
export const fetchAvailability = (
  date: string,
  start: string,
  duration: number,
  teamSize?: number
) => {
  const params = new URLSearchParams({ date, start, duration: String(duration) });
  if (teamSize !== undefined) params.set("teamSize", String(teamSize));
  return get<AvailabilityPayload>(`/api/availability?${params.toString()}`);
};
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

export const updateReservationStatus = (id: string, status: ReservationStatus) =>
  post<ReservationRow>(`/api/reservations/${encodeURIComponent(id)}/status`, { status });

export const cancelReservation = (id: string, reason?: string | null) =>
  post<ReservationRow>(
    `/api/reservations/${encodeURIComponent(id)}/cancel`,
    reason ? { reason } : {}
  );

export const addReservationPlayer = (id: string, payload: AddPlayerPayload) =>
  post<ReservationRow>(`/api/reservations/${encodeURIComponent(id)}/players`, payload);

export const createPlatform = (payload: PlatformInput) =>
  post<Platform>("/api/platforms", payload);
export const updatePlatform = (id: string, payload: Partial<PlatformInput>) =>
  post<Platform>(`/api/platforms/${encodeURIComponent(id)}`, payload);
export const createGame = (payload: GameInput) => post<Game>("/api/games", payload);
export const updateGame = (id: string, payload: Partial<GameInput>) =>
  post<Game>(`/api/games/${encodeURIComponent(id)}`, payload);
export const archiveGame = (id: string) =>
  post<Game>(`/api/games/${encodeURIComponent(id)}/archive`, {});
export const updatePricing = (playerCount: number, payload: PricingInput) =>
  post<PricingTier>(`/api/pricing/${playerCount}`, payload);
export const upsertContact = (payload: ContactInput) =>
  post<SiteContactRow>("/api/contacts", payload);
export const updateContact = (id: string, payload: Partial<ContactInput>) =>
  post<SiteContactRow>(`/api/contacts/${encodeURIComponent(id)}`, payload);
export const setContactActive = (id: string, active: boolean) =>
  post<SiteContactRow>(
    `/api/contacts/${encodeURIComponent(id)}/${active ? "activate" : "deactivate"}`,
    {}
  );
export const reorderContacts = (order: string[]) =>
  post<SiteContactRow[]>("/api/contacts/reorder", { order });

export const updateSettings = (payload: SettingsInput) =>
  post<SiteSettings>("/api/settings", payload);

export const fetchExpenseCategories = () =>
  get<ExpenseCategory[]>("/api/expense-categories");
export const createExpenseCategory = (payload: ExpenseCategoryInput) =>
  post<ExpenseCategory>("/api/expense-categories", payload);
export const updateExpenseCategory = (id: string, payload: Partial<ExpenseCategoryInput>) =>
  post<ExpenseCategory>(`/api/expense-categories/${encodeURIComponent(id)}`, payload);
export const reorderExpenseCategories = (order: string[]) =>
  post<ExpenseCategory[]>("/api/expense-categories/reorder", { order });

export const fetchExpenses = (from: string, to: string) =>
  get<Expense[]>(`/api/expenses?from=${from}&to=${to}`);
export const createExpense = (payload: ExpenseInput) =>
  post<Expense>("/api/expenses", payload);
export const updateExpense = (id: string, payload: Partial<ExpenseInput>) =>
  post<Expense>(`/api/expenses/${encodeURIComponent(id)}`, payload);
export const deleteExpense = (id: string) =>
  post<{ id: string; deleted: boolean }>(`/api/expenses/${encodeURIComponent(id)}/delete`, {});

export const createUser = (payload: CreateUserInput) =>
  post<Profile>("/api/users", payload);

export const deleteUser = (id: string) =>
  post<DeleteUserResult>(`/api/users/${encodeURIComponent(id)}/delete`, {});

export const updateUserPhone = (id: string, payload: UpdateUserPhoneInput) =>
  post<UpdateUserPhoneResult>(`/api/users/${encodeURIComponent(id)}/phone`, payload);

export const updateUserIdentity = (id: string, payload: UpdateUserIdentityInput) =>
  post<UpdateUserIdentityResult>(`/api/users/${encodeURIComponent(id)}/identity`, payload);

export const resetUserPassword = (id: string) =>
  post<ResetPasswordResult>(`/api/users/${encodeURIComponent(id)}/reset-password`, {});

export const sendWelcome = (id: string) =>
  post<WelcomeSendResult>(`/api/welcome/${encodeURIComponent(id)}/send`, {});

// F43: Buffet MVP

export const fetchBuffetProducts = (includeArchived = true) =>
  get<BuffetProduct[]>(`/api/buffet/products?include_archived=${includeArchived ? "1" : "0"}`);

export const createBuffetProduct = (payload: BuffetProductInput) =>
  post<BuffetProduct>("/api/buffet/products", payload);

export const updateBuffetProduct = (
  id: string,
  payload: Partial<BuffetProductInput> & { is_active?: 0 | 1 }
) => post<BuffetProduct>(`/api/buffet/products/${encodeURIComponent(id)}`, payload);

export const adjustBuffetStock = (id: string, payload: BuffetStockInput) =>
  post<{ product: BuffetProduct; movement: BuffetStockMovement }>(
    `/api/buffet/products/${encodeURIComponent(id)}/stock`,
    payload
  );

export const fetchBuffetSales = (date?: string) =>
  get<BuffetSale[]>(
    date ? `/api/buffet/sales?date=${encodeURIComponent(date)}` : "/api/buffet/sales"
  );

export const createBuffetSale = (payload: BuffetSaleInput) =>
  post<BuffetSale>("/api/buffet/sales", payload);

export const voidBuffetSale = (id: string, reason?: string) =>
  post<BuffetSale>(
    `/api/buffet/sales/${encodeURIComponent(id)}/void`,
    reason ? { reason } : {}
  );

export const fetchBuffetReport = (period: BuffetReportPeriod = "today") =>
  get<BuffetReport>(`/api/buffet/report?period=${period}`);