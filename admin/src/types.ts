export type Screen =
  | "dashboard"
  | "reservations"
  | "calendar"
  | "boxes"
  | "games"
  | "content"
  | "users"
  | "closures"
  | "messages"
  | "buffet";

export type ReservationStatus =
  | "pending_payment"
  | "reserved"
  | "occupied"
  | "completed"
  | "cancelled";

export type BoxState = "free" | "occupied" | "maintenance";

export interface ReservationRow {
  id: string;
  date: string;
  start_time: string;
  end_time: string;
  duration_hours: number;
  status: ReservationStatus;
  payment_status: string;
  payment_method: string | null;
  visibility: string;
  hourly_price_ars: number;
  total_price_ars: number;
  extras_total_ars: number;
  final_amount_ars: number | null;
  source: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
  end_date: string;
  confirmed_by: string | null;
  confirmed_at: string | null;
  confirmation_source: string | null;
  proof_reference: string | null;
  organizer: string;
  organizer_name: string;
  players: string[];
  boxes: string[];
  games: ReservationGame[];
  allocation?: AllocationSummary;
  roster: RosterSlot[];
  events: ReservationEventRow[];
}

export interface AllocationSummary {
  boxes: string[];
  contiguous: boolean;
  warning: string | null;
}

export interface RosterSlot {
  position: number;
  profile_id: string | null;
  name: string | null;
  guest_name: string | null;
  phone?: string | null;
  attendance_status: string | null;
}

export interface ReservationGame {
  id: string;
  title: string;
  is_active: number;
  position: number;
}

export interface ReservationEventRow {
  id: string;
  type: string;
  actor_profile_id: string | null;
  actor_role: string | null;
  message: string | null;
  created_at: string;
  read_at: string | null;
}

export type AddPlayerPayload =
  | { position: number; kind: "registered"; username: string }
  | { position: number; kind: "guest"; guest_name: string; guest_phone?: string };
export interface BoxWindow {
  reservation_id: string;
  start_time: string;
  end_time: string;
  status: ReservationStatus;
  payment_status: string;
  organizer: string;
}

export interface MaintenanceWindow {
  maintenance_id: string;
  start_time: string;
  end_time: string;
}

export interface BoxInfo {
  id: string;
  side: "A" | "B";
  number: number;
  state: BoxState;
  windows: BoxWindow[];
  maintenance: MaintenanceWindow[];
}

export interface BoxDayDetail {
  date: string;
  box: { id: string; side: "A" | "B"; number: number };
  state: BoxState;
  free: boolean;
  reservations: ReservationRow[];
  maintenance: MaintenanceWindow[];
}

export type PcState = "free" | "in_use" | "maintenance" | "offline";
export type PcAgentStatus = "not_configured" | "online" | "offline";

export interface PcAgent {
  status: PcAgentStatus;
  online: boolean;
  last_seen: string | null;
  note: string;
}

export interface PcSession {
  reservation_id: string;
  date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  status: ReservationStatus;
  payment_status: string;
  organizer: string;
}

export type PcNextReservation = PcSession;

export interface PcControlAction {
  id: string;
  label: string;
}

export interface PcControls {
  enabled: false;
  requires_agent: true;
  note: string;
  actions: PcControlAction[];
}

export interface PcInfo {
  id: string;
  side: "A" | "B";
  number: number;
  state: PcState;
  schedule_state: PcState;
  agent: PcAgent;
  current_session: PcSession | null;
  next_reservations: PcNextReservation[];
  maintenance: Array<{ start_time: string; end_time: string }>;
  controls: PcControls;
}

export type PilotAgentState = "idle" | "locked" | "warning" | "rebooting";
export type PcCommandType = "status" | "lock" | "unlock" | "warning" | "ping" | "reboot";
export type PcCommandStatus = "pending" | "sent" | "acked" | "failed";

export interface PilotCommand {
  id: string;
  type: PcCommandType;
  status: PcCommandStatus;
  payload: Record<string, unknown>;
  issued_at: string;
  delivered_at: string | null;
  acked_at: string | null;
  attempts: number;
  error: string | null;
}

export interface PilotControls {
  enabled: boolean;
  note: string;
  actions: PcControlAction[];
}

/** Pilot agent attached to the spare PC (`pilot` key of GET /api/pcs). */
export interface PilotAgent {
  agent_id: string;
  registered: boolean;
  online: boolean;
  display_name: string | null;
  hostname: string | null;
  ip: string | null;
  state: PilotAgentState | null;
  locked: boolean;
  agent_mode: "tray" | "service" | null;
  version: string | null;
  uptime_seconds: number | null;
  last_seen: string | null;
  last_seen_age_seconds: number | null;
  pending_commands: number;
  commands: PilotCommand[];
  controls: PilotControls;
  note: string;
}

export type PcPilot = PilotAgent;

export interface AgentCommandInput {
  type: PcCommandType;
  payload?: Record<string, unknown>;
  idempotency_key?: string;
}

export interface PcsPayload {
  date: string;
  now: string;
  source: "demo" | "live";
  note: string;
  agent: { mode: "not_configured" | "connected"; note: string };
  boxes: PcInfo[];
  pilot: PcPilot;
}
export interface OverviewKpis {
  reservations: number;
  cancelled: number;
  pending: number;
  revenue: number;
  occupied: number;
  maintenance: number;
  free: number;
  totalBoxes: number;
}

export interface Overview {
  date: string;
  today: string;
  reservations: ReservationRow[];
  boxes: BoxInfo[];
  kpis: OverviewKpis;
  upcoming: ReservationRow[];
}

export interface SiteSettings {
  id: number;
  opening_time: string;
  closing_time: string;
  slot_duration_minutes: number;
  allow_admin_extra_hours: number;
  transfer_alias: string;
}

export interface ProfileGamePlayed {
  game_id: string;
  title: string;
  count: number;
  last_played: string;
  is_active: number;
}

export interface ProfileFavoriteGame {
  game_id: string;
  title: string;
  is_active: number;
}

export interface Profile {
  id: string;
  username: string;
  full_name: string;
  phone: string;
  phone_display: string;
  phone_verified_at: string | null;
  role: "user" | "admin";
  is_demo: number;
  created_at: string;
  email: string | null;
  /** Legacy title-only favorites list kept for backward compatibility. */
  favorites: string[];
  /** F26: structured favorites with the archived flag (read-only). */
  favorite_games: ProfileFavoriteGame[];
  /** F26: non-cancelled reservations played, deduped per reservation. */
  games_played: ProfileGamePlayed[];
  must_change_password: number;
}

export interface DeleteUserResult {
  id: string;
  username: string;
  deleted: boolean;
  removed: {
    auth_sessions: number;
    auth_accounts: number;
    email_verification_tokens: number;
    game_favorites: number;
    welcome_tokens: number;
    password_reset_tokens: number;
  };
}

export interface UpdateUserPhoneInput {
  phone_area?: string;
  phone_number?: string;
  phone?: string;
}

export interface UpdateUserPhoneResult {
  id: string;
  username: string;
  phone: string;
  phone_display: string;
  phone_verified_at: string | null;
}

export interface UpdateUserIdentityInput {
  username: string;
  full_name: string;
}

export interface UpdateUserIdentityResult {
  id: string;
  username: string;
  full_name: string;
}

export interface WelcomePendingRow {
  profile_id: string;
  username: string;
  full_name: string;
  phone: string;
  phone_display: string;
  email: string | null;
  created_at: string;
  last_sent_at: string | null;
}

export interface WelcomeSendResult {
  profile_id: string;
  username: string;
  full_name: string;
  phone: string;
  phone_display: string;
  email: string | null;
  link: string;
  message: string;
  sent_at: string;
  whatsapp_digits: string;
}

export interface ResetPasswordResult {
  profile_id: string;
  username: string;
  temporary_password: string;
  must_change_password: number;
}

export interface Game {
  id: string;
  title: string;
  tagline: string;
  genre: string;
  subgenre: string;
  average_match_duration: string;
  learning_curve: string;
  official_tournaments: number;
  access_note: string | null;
  image_path: string;
  is_active: number;
  is_featured: number;
  position: number;
  platform_ids: string[];
  platforms: string[];
  formats: string[];
  perspectives: string[];
  updated_at?: string;
}

export interface PricingTier {
  player_count: number;
  label: string;
  hourly_price_ars: number;
  is_featured: number;
}

export interface Platform {
  id: string;
  name: string;
  is_active: number;
  position: number;
  updated_at?: string;
}

export interface GamesPayload {
  games: Game[];
  pricing: PricingTier[];
  platforms: Platform[];
}

export interface FavoriteGame {
  game_id: string;
  title: string;
  count: number;
}

export interface SiteContactRow {
  id: string;
  key: string;
  label: string;
  value: string;
  position: number;
  is_active: number;
  updated_at: string;
  derived?: boolean;
}

export interface ContentPayload {
  games: Game[];
  pricing: PricingTier[];
  platforms: Platform[];
  favorites: FavoriteGame[];
  favoritesIncludeDemo: boolean;
  site_settings: SiteSettings;
  contacts: SiteContactRow[];
}

export interface ClosureDay {
  date: string;
  reservations: number;
  cancelled: number;
  pending: number;
  revenue: number;
  expenses: number;
  net: number;
}

export interface ClosuresPayload {
  from: string;
  to: string;
  month: string | null;
  revenue: number;
  expenses: number;
  net: number;
  reservations: number;
  cancelled: number;
  pending: number;
  byDay: ClosureDay[];
}

export interface ExpenseCategory {
  id: string;
  name: string;
  position: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface ExpenseCategoryInput {
  name?: string;
  position?: number;
  is_active?: number;
}

export interface Expense {
  id: string;
  date: string;
  category_id: string;
  category_name: string;
  description: string;
  amount_ars: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExpenseInput {
  date?: string;
  category_id?: string;
  description?: string;
  amount_ars?: number;
  created_by?: string;
}

export interface HealthPayload {
  ok: boolean;
  version?: string;
  readonly: boolean;
  writes?: boolean;
  database: string;
  pragma?: { journal_mode: string; busy_timeout: number };
  now: string;
  counts: { profiles: number; games: number; boxes: number; reservations: number };
  migrations: { name: string; applied_at: string }[];
}
export type TeamPlayerInput =
  | { kind: "registered"; username: string }
  | { kind: "guest"; name: string; phone?: string };

export interface CreateReservationPayload {
  date: string;
  start_time: string;
  duration_hours: number;
  organizer_username: string;
  /** Slots besides the organizer; each is a registered profile or a guest. */
  team_players?: TeamPlayerInput[];
  /** Legacy registered-only list (kept for backwards compatibility). */
  player_usernames?: string[];
  team_size?: number;
  box_ids?: string[];
  game_ids?: string[];
  payment_approved: boolean;
  notes?: string | null;
}

export interface ApiErrorPayload {
  error: string;
  fields?: Record<string, string>;
}

export interface GamesAnalyticsTop {
  game_id: string;
  title: string;
  is_active: number;
  count: number;
}

export interface GamesAnalyticsZero {
  game_id: string;
  title: string;
}

export interface GamesAnalyticsPlatformShare {
  platform_id: string;
  name: string;
  count: number;
  share: number;
}

export interface GamesAnalytics {
  days: number;
  since: string;
  until: string;
  total_selections: number;
  total_reservations: number;
  top: GamesAnalyticsTop[];
  zero: GamesAnalyticsZero[];
  platform_share: GamesAnalyticsPlatformShare[];
}

export interface AvailabilityFreeBox {
  id: string;
  side: "A" | "B";
  number: number;
}

export interface AvailabilityPayload {
  date: string;
  start: string;
  durationHours: number;
  openingTime: string;
  closingTime: string;
  slotDurationMinutes: number;
  freeCount: number;
  totalBoxes: number;
  perSide: { A: number; B: number };
  bestRun: number;
  maxTeamSize: number;
  freeBoxes: AvailabilityFreeBox[];
  suggestedBoxes: string[];
  contiguous: boolean;
  warning: string | null;
}
export interface PlatformInput {
  id?: string;
  name: string;
  position?: number;
  is_active?: number;
}

export interface GameInput {
  id?: string;
  title: string;
  tagline?: string;
  genre: string;
  subgenre?: string;
  average_match_duration?: string;
  learning_curve?: string;
  official_tournaments?: number;
  access_note?: string | null;
  image_path?: string;
  is_active?: number;
  is_featured?: number;
  position?: number;
  platform_ids?: string[];
  formats?: string[];
  perspectives?: string[];
}

export interface PricingInput {
  label?: string;
  hourly_price_ars?: number;
  is_featured?: number;
}

export interface ContactInput {
  key?: string;
  label: string;
  value: string;
  position?: number;
  is_active?: number;
}

export interface SettingsInput {
  opening_time?: string;
  closing_time?: string;
  slot_duration_minutes?: number;
  allow_admin_extra_hours?: number;
  transfer_alias?: string;
}

export interface CreateUserInput {
  username: string;
  full_name: string;
  phone_area?: string;
  phone_number?: string;
  phone?: string;
  email: string;
  password: string;
}

export type MessageChannel = "email" | "copy";

export interface MessageTemplate {
  id: string;
  key: string;
  category: string;
  name: string;
  channel: MessageChannel;
  subject: string | null;
  body: string;
  placeholders: string;
  allowed_placeholders: string[];
  required_placeholders: string[];
  is_active: number;
  position: number;
  updated_at: string;
}

export type RecoveryLinkResult = WelcomeSendResult;

export interface ReservationMessage {
  recipient_type: "organizer" | "player";
  recipient_profile_id: string | null;
  recipient_name: string;
  recipient_phone: string | null;
  channel: MessageChannel;
  subject: string | null;
  body: string;
}

export interface ReservationMessagesPayload {
  reservation_id: string;
  date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  amount_ars: number;
  alias: string;
  alias_configured: boolean;
  organizer: string;
  registered_players: string[];
  guest_names: string[];
  messages: ReservationMessage[];
}

// F43: Buffet MVP

export type BuffetStockStatus = "ok" | "low" | "over" | "out";

export interface BuffetProduct {
  id: string;
  name: string;
  category: string;
  barcode: string | null;
  unit: string | null;
  cost_price_ars: number;
  margin_percent: number;
  sale_price_ars: number;
  stock_quantity: number;
  min_stock: number;
  max_stock: number | null;
  is_active: number;
  created_at: string;
  updated_at: string;
  suggested_price_ars: number;
  actual_margin_percent: number | null;
  units_sold_30d: number;
  avg_daily_sales: number;
  days_cover: number | null;
  stock_status: BuffetStockStatus;
  suggested_purchase: number;
}

export interface BuffetProductInput {
  name: string;
  category?: string;
  barcode?: string | null;
  unit?: string | null;
  cost_price_ars?: number;
  margin_percent?: number;
  sale_price_ars?: number;
  min_stock?: number;
  max_stock?: number | null;
  initial_stock?: number;
  is_active?: 0 | 1;
}

export type BuffetStockMode = "purchase" | "adjustment" | "waste";

export interface BuffetStockInput {
  mode: BuffetStockMode;
  quantity?: number;
  unit_cost_ars?: number;
  new_stock?: number;
  delta?: number;
  reason?: string;
}

export interface BuffetStockMovement {
  id: string;
  product_id: string;
  movement_type: "initial" | "purchase" | "sale" | "adjustment" | "waste" | "void_sale";
  quantity_delta: number;
  unit_cost_ars: number | null;
  reason: string | null;
  sale_id: string | null;
  created_at: string;
}

export type BuffetPaymentMethod = "cash" | "transfer";
export type BuffetSaleStatus = "completed" | "voided";

export interface BuffetSaleItem {
  id: string;
  sale_id: string;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price_ars: number;
  unit_cost_ars: number;
  subtotal_ars: number;
  cost_subtotal_ars: number;
}

export interface BuffetSale {
  id: string;
  sold_at: string;
  business_date: string;
  total_ars: number;
  payment_method: BuffetPaymentMethod;
  notes: string | null;
  status: BuffetSaleStatus;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
  items: BuffetSaleItem[];
}

export interface BuffetSaleInput {
  items: { product_id: string; quantity: number }[];
  payment_method: BuffetPaymentMethod;
  notes?: string;
}

export type BuffetReportPeriod = "today" | "month" | "30d";

export interface BuffetTopProduct {
  product_id: string;
  product_name: string;
  quantity: number;
  revenue_ars: number;
  cost_ars: number;
  profit_ars: number;
}

export interface BuffetReport {
  period: BuffetReportPeriod | "custom";
  from: string;
  to: string;
  business_date: string;
  sales_count: number;
  revenue_ars: number;
  cost_ars: number;
  gross_profit_ars: number;
  top_products: BuffetTopProduct[];
  inventory: {
    active_products: number;
    value_cost_ars: number;
    value_sale_ars: number;
  };
  alerts: {
    out_of_stock: BuffetProduct[];
    low_stock: BuffetProduct[];
    overstock: BuffetProduct[];
  };
  suggested_purchases: BuffetProduct[];
}