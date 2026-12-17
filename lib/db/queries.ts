import "server-only";
import type { DatabaseRow, DatabaseValue } from "@/lib/db/driver";
import type {
  BoxMaintenance,
  Game,
  GameFavorite,
  PcBox,
  Platform,
  PricingTier,
  Reservation,
} from "@/lib/mock-db/types";
import { getDatabase } from "@/lib/db/client";
import { evaluateAllocation } from "@/lib/reservations/allocation.mjs";
import { reservationHasStarted } from "@/lib/reservations/leave";

function stringValue(value: DatabaseValue, field: string): string {
  if (typeof value !== "string") {
    throw new Error(`Database field "${field}" must contain text.`);
  }
  return value;
}

function numberValue(value: DatabaseValue, field: string): number {
  if (typeof value !== "number") {
    throw new Error(`Database field "${field}" must contain a number.`);
  }
  return value;
}

function nullableStringValue(value: DatabaseValue, field: string): string | undefined {
  if (value === null) return undefined;
  return stringValue(value, field);
}

function learningCurveValue(value: DatabaseValue): Game["learningCurve"] {
  const learningCurve = stringValue(value, "learning_curve");
  if (
    learningCurve !== "Baja" &&
    learningCurve !== "Media" &&
    learningCurve !== "Alta" &&
    learningCurve !== "Muy alta" &&
    learningCurve !== "Variable"
  ) {
    throw new Error("A game has an invalid learning curve in the database.");
  }
  return learningCurve;
}

function boxSideValue(value: DatabaseValue): PcBox["side"] {
  const side = stringValue(value, "side");
  if (side !== "A" && side !== "B") {
    throw new Error("A PC box has an invalid side in the database.");
  }
  return side;
}

function reservationStatusValue(value: DatabaseValue): Reservation["status"] {
  const status = stringValue(value, "status");
  if (
    status !== "pending_payment" &&
    status !== "reserved" &&
    status !== "occupied" &&
    status !== "completed" &&
    status !== "cancelled"
  ) {
    throw new Error("A reservation has an invalid status in the database.");
  }
  return status;
}

function mapPricing(row: DatabaseRow): PricingTier {
  return {
    playerCount: numberValue(row.player_count, "player_count"),
    label: stringValue(row.label, "label"),
    hourlyPriceArs: numberValue(row.hourly_price_ars, "hourly_price_ars"),
    isFeatured: numberValue(row.is_featured, "is_featured") === 1,
  };
}

export async function getCatalogData() {
  const database = getDatabase();
  const [platformResult, gameResult, gamePlatformResult, formatResult, perspectiveResult, favoriteResult, pricingResult] =
    await Promise.all([
      database.execute("SELECT id, name, is_active FROM platforms WHERE is_active = 1 ORDER BY position"),
      database.execute("SELECT * FROM games WHERE is_active = 1 ORDER BY position"),
      database.execute("SELECT game_id, platform_id FROM game_platforms"),
      database.execute("SELECT game_id, format FROM game_team_formats ORDER BY position"),
      database.execute("SELECT game_id, perspective FROM game_perspectives ORDER BY position"),
      database.execute("SELECT profile_id, game_id, created_at FROM game_favorites"),
      database.execute("SELECT player_count, label, hourly_price_ars, is_featured FROM pricing_tiers ORDER BY player_count"),
    ]);

  const platformIdsByGame = new Map<string, string[]>();
  for (const row of gamePlatformResult.rows) {
    const gameId = stringValue(row.game_id, "game_id");
    const platformId = stringValue(row.platform_id, "platform_id");
    const platformIds = platformIdsByGame.get(gameId) ?? [];
    platformIds.push(platformId);
    platformIdsByGame.set(gameId, platformIds);
  }

  const formatsByGame = new Map<string, string[]>();
  for (const row of formatResult.rows) {
    const gameId = stringValue(row.game_id, "game_id");
    const formats = formatsByGame.get(gameId) ?? [];
    formats.push(stringValue(row.format, "format"));
    formatsByGame.set(gameId, formats);
  }

  const perspectivesByGame = new Map<string, string[]>();
  for (const row of perspectiveResult.rows) {
    const gameId = stringValue(row.game_id, "game_id");
    const perspectives = perspectivesByGame.get(gameId) ?? [];
    perspectives.push(stringValue(row.perspective, "perspective"));
    perspectivesByGame.set(gameId, perspectives);
  }

  const platforms: Platform[] = platformResult.rows.map((row) => ({
    id: stringValue(row.id, "id"),
    name: stringValue(row.name, "name"),
    isActive: numberValue(row.is_active, "is_active") === 1,
  }));
  const games: Game[] = gameResult.rows.map((row) => {
    const id = stringValue(row.id, "id");

    return {
      id,
      platformIds: platformIdsByGame.get(id) ?? [],
      title: stringValue(row.title, "title"),
      tagline: stringValue(row.tagline, "tagline"),
      genre: stringValue(row.genre, "genre"),
      subgenre: stringValue(row.subgenre, "subgenre"),
      teamFormats: formatsByGame.get(id) ?? [],
      averageMatchDuration: stringValue(row.average_match_duration, "average_match_duration"),
      perspectives: perspectivesByGame.get(id) ?? [],
      learningCurve: learningCurveValue(row.learning_curve),
      officialTournaments: numberValue(row.official_tournaments, "official_tournaments") === 1,
      accessNote: nullableStringValue(row.access_note, "access_note"),
      imagePath: stringValue(row.image_path, "image_path"),
      isActive: numberValue(row.is_active, "is_active") === 1,
      isFeatured: numberValue(row.is_featured, "is_featured") === 1,
    };
  });
  const favorites: GameFavorite[] = favoriteResult.rows.map((row) => ({
    profileId: stringValue(row.profile_id, "profile_id"),
    gameId: stringValue(row.game_id, "game_id"),
    createdAt: stringValue(row.created_at, "created_at"),
  }));
  const pricing = pricingResult.rows.map(mapPricing);

  return { platforms, games, favorites, pricing };
}

export async function getCalendarData(
  today: string,
  canViewPastDays: boolean,
  viewer: { id: string } | null
) {
  const database = getDatabase();
  const [profileResult, boxResult, maintenanceResult, maintenanceBoxResult,
    reservationResult, reservationPlayerResult, reservationBoxResult, pricingResult, gameResult,
    settingsResult] =
    await Promise.all([
      database.execute("SELECT id, username, is_demo FROM profiles ORDER BY username"),
      database.execute("SELECT id, side, number FROM pc_boxes ORDER BY side, number"),
      database.execute(
        canViewPastDays
          ? "SELECT id, date, start_time, end_time FROM box_maintenance"
          : "SELECT id, date, start_time, end_time FROM box_maintenance WHERE date >= ?",
        canViewPastDays ? [] : [today]
      ),
      database.execute("SELECT maintenance_id, box_id FROM maintenance_boxes"),
      database.execute(
        canViewPastDays
          ? "SELECT * FROM reservations"
          : "SELECT * FROM reservations WHERE date >= ?",
        canViewPastDays ? [] : [today]
      ),
      database.execute("SELECT reservation_id, profile_id FROM reservation_players ORDER BY position"),
      database.execute("SELECT reservation_id, box_id FROM reservation_boxes ORDER BY position"),
      database.execute("SELECT player_count, label, hourly_price_ars, is_featured FROM pricing_tiers ORDER BY player_count"),
      database.execute("SELECT id, title FROM games WHERE is_active = 1 ORDER BY position, title"),
      database.execute(
        `SELECT opening_time, closing_time, slot_duration_minutes
         FROM site_settings WHERE id = 1`
      ),
    ]);

  type CalendarProfile = { id: string; username: string; isDemo: boolean };
  const allProfiles: CalendarProfile[] = profileResult.rows.map((row) => ({
    id: stringValue(row.id, "id"),
    username: stringValue(row.username, "username"),
    isDemo: numberValue(row.is_demo, "is_demo") === 1,
  }));

  const boxes: PcBox[] = boxResult.rows.map((row) => ({
    id: stringValue(row.id, "id"),
    side: boxSideValue(row.side),
    number: numberValue(row.number, "number"),
  }));

  const maintenanceBoxesById = new Map<string, string[]>();
  for (const row of maintenanceBoxResult.rows) {
    const maintenanceId = stringValue(row.maintenance_id, "maintenance_id");
    const boxIds = maintenanceBoxesById.get(maintenanceId) ?? [];
    boxIds.push(stringValue(row.box_id, "box_id"));
    maintenanceBoxesById.set(maintenanceId, boxIds);
  }
  const maintenance: BoxMaintenance[] = maintenanceResult.rows.map((row) => {
    const id = stringValue(row.id, "id");
    return {
      id,
      date: stringValue(row.date, "date"),
      startTime: stringValue(row.start_time, "start_time"),
      endTime: stringValue(row.end_time, "end_time"),
      boxIds: maintenanceBoxesById.get(id) ?? [],
    };
  });

  const reservationPlayersById = new Map<string, (string | null)[]>();
  for (const row of reservationPlayerResult.rows) {
    const reservationId = stringValue(row.reservation_id, "reservation_id");
    const profileIds = reservationPlayersById.get(reservationId) ?? [];
    // A null profile_id is a guest slot. Keep the position so the calendar can
    // still map each PC to its player and render "Invitado" without PII.
    profileIds.push(row.profile_id === null ? null : stringValue(row.profile_id, "profile_id"));
    reservationPlayersById.set(reservationId, profileIds);
  }
  const reservationBoxesById = new Map<string, string[]>();
  for (const row of reservationBoxResult.rows) {
    const reservationId = stringValue(row.reservation_id, "reservation_id");
    const boxIds = reservationBoxesById.get(reservationId) ?? [];
    boxIds.push(stringValue(row.box_id, "box_id"));
    reservationBoxesById.set(reservationId, boxIds);
  }

  const reservations: Reservation[] = reservationResult.rows.map((row) => {
    const id = stringValue(row.id, "id");
    const status = reservationStatusValue(row.status);
    const paymentMethod = nullableStringValue(row.payment_method, "payment_method") ?? null;
    const source = stringValue(row.source, "source");
    if (paymentMethod !== null && paymentMethod !== "cash" && paymentMethod !== "transfer") {
      throw new Error(`Database reservation "${id}" has an invalid payment method.`);
    }
    if (source !== "online" && source !== "admin") {
      throw new Error(`Database reservation "${id}" has an invalid source.`);
    }

    return {
      id,
      date: stringValue(row.date, "date"),
      startTime: stringValue(row.start_time, "start_time"),
      endTime: stringValue(row.end_time, "end_time"),
      durationHours: numberValue(row.duration_hours, "duration_hours"),
      organizerProfileId: stringValue(row.organizer_profile_id, "organizer_profile_id"),
      playerProfileIds: reservationPlayersById.get(id) ?? [],
      boxIds: reservationBoxesById.get(id) ?? [],
      status,
      paymentMethod,
      hourlyPriceArs: numberValue(row.hourly_price_ars, "hourly_price_ars"),
      totalPriceArs: numberValue(row.total_price_ars, "total_price_ars"),
      source,
    };
  });

  const visibleReservationIds = new Set(reservations.map((reservation) => reservation.id));
  const referencedProfileIds = new Set<string>();
  for (const reservation of reservations) {
    referencedProfileIds.add(reservation.organizerProfileId);
  }
  for (const row of reservationPlayerResult.rows) {
    const reservationId = stringValue(row.reservation_id, "reservation_id");
    if (!visibleReservationIds.has(reservationId)) continue;
    if (row.profile_id === null) continue;
    referencedProfileIds.add(stringValue(row.profile_id, "profile_id"));
  }

  // Logged-in viewers can search the public calendar directory for tooltips, but
  // the teammate autocomplete only offers real accounts (is_demo = 0) because
  // public reservations resolve invitees to registered profiles. Anonymous
  // visitors get no invite directory (C2); their playerOptions are limited to
  // usernames already referenced by visible reservations.
  const playerOptions = viewer
    ? allProfiles.map((profile) => ({ id: profile.id, username: profile.username }))
    : allProfiles
        .filter((profile) => referencedProfileIds.has(profile.id))
        .map((profile) => ({ id: profile.id, username: profile.username }));
  const inviteOptions = viewer
    ? allProfiles
        .filter((profile) => !profile.isDemo)
        .map((profile) => ({
          id: profile.id,
          username: profile.username,
          isDemo: profile.isDemo,
        }))
    : [];

  const settings = settingsResult.rows[0];
  if (!settings) {
    throw new Error("Missing required NAC site settings in the database.");
  }

  return {
    playerOptions,
    inviteOptions,
    boxes,
    maintenance,
    reservations,
    pricing: pricingResult.rows.map(mapPricing),
    games: gameResult.rows.map((row) => ({
      id: stringValue(row.id, "id"),
      title: stringValue(row.title, "title"),
    })),
    openingTime: stringValue(settings.opening_time, "opening_time"),
    closingTime: stringValue(settings.closing_time, "closing_time"),
    slotDurationMinutes: numberValue(settings.slot_duration_minutes, "slot_duration_minutes"),
  };
}

export type UserFavorite = { id: string; title: string; imagePath: string };

export async function getUserFavorites(profileId: string): Promise<UserFavorite[]> {
  const database = getDatabase();
  const result = await database.execute({
    sql: `SELECT g.id, g.title, g.image_path
          FROM game_favorites f
          JOIN games g ON g.id = f.game_id
          WHERE f.profile_id = ?
          ORDER BY f.created_at, g.title`,
    args: [profileId],
  });

  return result.rows.map((row) => ({
    id: stringValue(row.id, "id"),
    title: stringValue(row.title, "title"),
    imagePath: stringValue(row.image_path, "image_path"),
  }));
}

export type AccountExtras = {
  address: string;
  pendingEmail: string | null;
};

// `profiles.address` and `auth_accounts.pending_email` ship with migration 0005.
export async function getAccountExtras(profileId: string): Promise<AccountExtras> {
  const database = getDatabase();
  const result = await database.execute({
    sql: `SELECT p.address, a.pending_email
          FROM profiles p
          LEFT JOIN auth_accounts a ON a.profile_id = p.id
          WHERE p.id = ?`,
    args: [profileId],
  });
  const row = result.rows[0];
  if (!row) return { address: "", pendingEmail: null };

  const address = typeof row.address === "string" ? row.address : "";
  const pendingEmail =
    typeof row.pending_email === "string" && row.pending_email.length > 0
      ? row.pending_email
      : null;
  return { address, pendingEmail };
}

export type AttendanceStatus = "pending" | "confirmed";

export type UserReservationPlayer = {
  profileId: string | null;
  username: string;
  position: number;
  isOrganizer: boolean;
  isGuest: boolean;
  attendanceStatus: AttendanceStatus;
  attendanceRespondedAt?: string;
};

export type UserReservationBox = { id: string; side: "A" | "B"; number: number };

export type UserReservationEvent = {
  id: string;
  type: string;
  message: string;
  createdAt: string;
  readAt: string | null;
};

export type UserReservation = {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  durationHours: number;
  organizerProfileId: string;
  organizerUsername: string;
  status: "pending_payment" | "reserved" | "occupied" | "completed" | "cancelled";
  paymentStatus: "pending" | "approved" | "rejected" | "expired" | "refunded" | "partially_refunded";
  paymentMethod: "cash" | "transfer" | "mercadopago" | null;
  totalPriceArs: number;
  endDate: string;
  boxes: UserReservationBox[];
  /** Whether the assigned PCs form a same-side contiguous run (F10). */
  contiguous: boolean;
  /** Organizer-facing warning when the PCs are not contiguous; null otherwise. */
  contiguityWarning: string | null;
  players: UserReservationPlayer[];
  /** Roster slots with no player that the organizer still has to fill. */
  emptySlots: number;
  /** Organizer-only unread "player left" notices; empty for invited players. */
  events: UserReservationEvent[];
  /** An invited registered player can leave until the reservation starts. */
  canLeave: boolean;
  viewerRole: "organizer" | "guest";
};

type UserReservationPaymentStatus = UserReservation["paymentStatus"];
type UserReservationPaymentMethod = UserReservation["paymentMethod"];

function reservationPaymentStatusValue(value: DatabaseValue): UserReservationPaymentStatus {
  const status = stringValue(value, "payment_status");
  if (
    status !== "pending" &&
    status !== "approved" &&
    status !== "rejected" &&
    status !== "expired" &&
    status !== "refunded" &&
    status !== "partially_refunded"
  ) {
    throw new Error("A reservation has an invalid payment status in the database.");
  }
  return status;
}

function attendanceStatusValue(value: DatabaseValue): AttendanceStatus {
  if (value === null || value === undefined) return "pending";
  const status = stringValue(value, "attendance_status");
  if (status !== "pending" && status !== "confirmed") {
    throw new Error("A reservation player has an invalid attendance status in the database.");
  }
  return status;
}

function reservationPaymentMethodValue(value: DatabaseValue): UserReservationPaymentMethod {
  if (value === null) return null;
  const method = stringValue(value, "payment_method");
  if (method !== "cash" && method !== "transfer" && method !== "mercadopago") {
    throw new Error("A reservation has an invalid payment method in the database.");
  }
  return method;
}

// User-scoped read: membership (organizer or listed player) is the access rule for a
// participant-owned reservations. `visibility` governs the public calendar, not a
// participant-owned booking, so it is intentionally not filtered here.
export async function getUserReservations(
  profileId: string,
  options: { now?: Date } = {}
): Promise<UserReservation[]> {
  const database = getDatabase();
  const now = options.now ?? new Date();
  const reservationResult = await database.execute({
    sql: `SELECT r.*, p.username AS organizer_username
          FROM reservations r
          JOIN profiles p ON p.id = r.organizer_profile_id
          WHERE r.organizer_profile_id = ?
             OR r.id IN (SELECT reservation_id FROM reservation_players WHERE profile_id = ?)
          ORDER BY r.date, r.start_time`,
    args: [profileId, profileId],
  });

  if (reservationResult.rows.length === 0) return [];

  const reservationIds = reservationResult.rows.map((row) => stringValue(row.id, "id"));
  const placeholders = reservationIds.map(() => "?").join(",");

  const [playerResult, boxResult, eventResult] = await Promise.all([
    database.execute({
      sql: `SELECT rp.reservation_id, rp.profile_id, rp.position, rp.guest_name,
                   rp.attendance_status, rp.attendance_responded_at, p.username
            FROM reservation_players rp
            LEFT JOIN profiles p ON p.id = rp.profile_id
            WHERE rp.reservation_id IN (${placeholders})
            ORDER BY rp.position`,
      args: reservationIds,
    }),
    database.execute({
      sql: `SELECT rb.reservation_id, rb.box_id, b.side, b.number
            FROM reservation_boxes rb
            JOIN pc_boxes b ON b.id = rb.box_id
            WHERE rb.reservation_id IN (${placeholders})
            ORDER BY rb.position`,
      args: reservationIds,
    }),
    database.execute({
      sql: `SELECT id, reservation_id, type, message, created_at, read_at
            FROM reservation_events
            WHERE reservation_id IN (${placeholders})
              AND type = 'reservation.player_left'
              AND read_at IS NULL
            ORDER BY created_at`,
      args: reservationIds,
    }),
  ]);

  const playersByReservation = new Map<string, UserReservationPlayer[]>();
  for (const row of playerResult.rows) {
    const reservationId = stringValue(row.reservation_id, "reservation_id");
    const players = playersByReservation.get(reservationId) ?? [];
    const isGuest = row.profile_id === null;
    const profileId = isGuest ? null : stringValue(row.profile_id, "profile_id");
    const guestName =
      row.guest_name === null || row.guest_name === undefined
        ? null
        : stringValue(row.guest_name, "guest_name");
    players.push({
      profileId,
      username: isGuest ? guestName ?? "Invitado" : stringValue(row.username, "username"),
      position: numberValue(row.position, "position"),
      isOrganizer: false,
      isGuest,
      attendanceStatus: attendanceStatusValue(row.attendance_status),
      attendanceRespondedAt:
        row.attendance_responded_at === null || row.attendance_responded_at === undefined
          ? undefined
          : stringValue(row.attendance_responded_at, "attendance_responded_at"),
    });
    playersByReservation.set(reservationId, players);
  }

  const boxesByReservation = new Map<string, UserReservationBox[]>();
  for (const row of boxResult.rows) {
    const reservationId = stringValue(row.reservation_id, "reservation_id");
    const boxes = boxesByReservation.get(reservationId) ?? [];
    boxes.push({
      id: stringValue(row.box_id, "box_id"),
      side: boxSideValue(row.side),
      number: numberValue(row.number, "number"),
    });
    boxesByReservation.set(reservationId, boxes);
  }

  const eventsByReservation = new Map<string, UserReservationEvent[]>();
  for (const row of eventResult.rows) {
    const reservationId = stringValue(row.reservation_id, "reservation_id");
    const events = eventsByReservation.get(reservationId) ?? [];
    events.push({
      id: stringValue(row.id, "id"),
      type: stringValue(row.type, "type"),
      message:
        row.message === null || row.message === undefined ? "" : stringValue(row.message, "message"),
      createdAt: stringValue(row.created_at, "created_at"),
      readAt:
        row.read_at === null || row.read_at === undefined ? null : stringValue(row.read_at, "read_at"),
    });
    eventsByReservation.set(reservationId, events);
  }

  return reservationResult.rows.map((row) => {
    const id = stringValue(row.id, "id");
    const organizerProfileId = stringValue(row.organizer_profile_id, "organizer_profile_id");
    const isOrganizer = organizerProfileId === profileId;
    const status = reservationStatusValue(row.status);
    const boxes = boxesByReservation.get(id) ?? [];
    const allocation = evaluateAllocation(boxes);
    const players = (playersByReservation.get(id) ?? []).map((player) => {
      const playerIsOrganizer =
        player.profileId !== null && player.profileId === organizerProfileId;
      return {
        ...player,
        isOrganizer: playerIsOrganizer,
        // The organizer is always confirmed, even for new admin-created rows that
        // only carry the column default, so admin code does not need to change.
        attendanceStatus: playerIsOrganizer ? "confirmed" : player.attendanceStatus,
      } satisfies UserReservationPlayer;
    });

    return {
      id,
      date: stringValue(row.date, "date"),
      startTime: stringValue(row.start_time, "start_time"),
      endTime: stringValue(row.end_time, "end_time"),
      durationHours: numberValue(row.duration_hours, "duration_hours"),
      organizerProfileId,
      endDate:
        typeof row.end_date === "string" && row.end_date.length > 0
          ? row.end_date
          : stringValue(row.date, "date"),
      organizerUsername: stringValue(row.organizer_username, "organizer_username"),
      status,
      paymentStatus: reservationPaymentStatusValue(row.payment_status),
      paymentMethod: reservationPaymentMethodValue(row.payment_method),
      totalPriceArs: numberValue(row.total_price_ars, "total_price_ars"),
      boxes,
      contiguous: allocation.contiguous,
      contiguityWarning: allocation.warning,
      players,
      emptySlots: Math.max(0, boxes.length - players.length),
      events: isOrganizer ? eventsByReservation.get(id) ?? [] : [],
      canLeave:
        !isOrganizer &&
        (status === "pending_payment" || status === "reserved" || status === "occupied") &&
        !reservationHasStarted(
          stringValue(row.date, "date"),
          stringValue(row.start_time, "start_time"),
          now
        ),
      viewerRole: isOrganizer ? "organizer" : "guest",
    } satisfies UserReservation;
  });
}
export async function getPlatforms(): Promise<Platform[]> {
  const database = getDatabase();
  const result = await database.execute(
    "SELECT id, name, is_active FROM platforms WHERE is_active = 1 ORDER BY position"
  );
  return result.rows.map((row) => ({
    id: stringValue(row.id, "id"),
    name: stringValue(row.name, "name"),
    isActive: numberValue(row.is_active, "is_active") === 1,
  }));
}

export async function getFavoriteCounts(): Promise<Record<string, number>> {
  const database = getDatabase();
  const result = await database.execute(
    "SELECT game_id, COUNT(*) AS total FROM game_favorites GROUP BY game_id"
  );
  const counts: Record<string, number> = {};
  for (const row of result.rows) {
    counts[stringValue(row.game_id, "game_id")] = numberValue(row.total, "total");
  }
  return counts;
}

// Full ficha data for a set of games, preserving the caller's id order. Used by
// the user area to open the same detail sheet the catalog renders.
export async function getGamesByIds(ids: readonly string[]): Promise<Game[]> {
  if (ids.length === 0) return [];
  const database = getDatabase();
  const placeholders = ids.map(() => "?").join(", ");
  const [gameResult, platformResult, formatResult, perspectiveResult] = await Promise.all([
    database.execute({
      sql: `SELECT * FROM games WHERE id IN (${placeholders})`,
      args: [...ids],
    }),
    database.execute({
      sql: `SELECT game_id, platform_id FROM game_platforms WHERE game_id IN (${placeholders}) ORDER BY game_id`,
      args: [...ids],
    }),
    database.execute({
      sql: `SELECT game_id, format FROM game_team_formats WHERE game_id IN (${placeholders}) ORDER BY game_id, position`,
      args: [...ids],
    }),
    database.execute({
      sql: `SELECT game_id, perspective FROM game_perspectives WHERE game_id IN (${placeholders}) ORDER BY game_id, position`,
      args: [...ids],
    }),
  ]);

  const platformIdsByGame = new Map<string, string[]>();
  for (const row of platformResult.rows) {
    const gameId = stringValue(row.game_id, "game_id");
    const platformIds = platformIdsByGame.get(gameId) ?? [];
    platformIds.push(stringValue(row.platform_id, "platform_id"));
    platformIdsByGame.set(gameId, platformIds);
  }

  const formatsByGame = new Map<string, string[]>();
  for (const row of formatResult.rows) {
    const gameId = stringValue(row.game_id, "game_id");
    const formats = formatsByGame.get(gameId) ?? [];
    formats.push(stringValue(row.format, "format"));
    formatsByGame.set(gameId, formats);
  }

  const perspectivesByGame = new Map<string, string[]>();
  for (const row of perspectiveResult.rows) {
    const gameId = stringValue(row.game_id, "game_id");
    const perspectives = perspectivesByGame.get(gameId) ?? [];
    perspectives.push(stringValue(row.perspective, "perspective"));
    perspectivesByGame.set(gameId, perspectives);
  }

  const byId = new Map<string, Game>();
  for (const row of gameResult.rows) {
    const id = stringValue(row.id, "id");
    byId.set(id, {
      id,
      platformIds: platformIdsByGame.get(id) ?? [],
      title: stringValue(row.title, "title"),
      tagline: stringValue(row.tagline, "tagline"),
      genre: stringValue(row.genre, "genre"),
      subgenre: stringValue(row.subgenre, "subgenre"),
      teamFormats: formatsByGame.get(id) ?? [],
      averageMatchDuration: stringValue(row.average_match_duration, "average_match_duration"),
      perspectives: perspectivesByGame.get(id) ?? [],
      learningCurve: learningCurveValue(row.learning_curve),
      officialTournaments: numberValue(row.official_tournaments, "official_tournaments") === 1,
      accessNote: nullableStringValue(row.access_note, "access_note"),
      imagePath: stringValue(row.image_path, "image_path"),
      isActive: numberValue(row.is_active, "is_active") === 1,
      isFeatured: numberValue(row.is_featured, "is_featured") === 1,
    });
  }

  return ids
    .map((id) => byId.get(id))
    .filter((game): game is Game => game !== undefined);
}

export type UserPlayedGame = {
  id: string;
  title: string;
  count: number;
  lastPlayed: string;
  isActive: boolean;
};

/**
 * Games played by a profile, derived from non-cancelled reservations where the
 * profile is the organizer or a registered player, joined to reservation_games.
 * Archived games stay in the history with their title.
 */
export async function getUserPlayedGames(profileId: string): Promise<UserPlayedGame[]> {
  const database = getDatabase();
  const result = await database.execute({
    sql: `WITH participant AS (
            SELECT r.id AS reservation_id, r.organizer_profile_id AS profile_id, r.date AS date
              FROM reservations r
             WHERE r.status <> 'cancelled' AND r.organizer_profile_id = ?
            UNION
            SELECT rp.reservation_id, rp.profile_id, r.date
              FROM reservation_players rp
              JOIN reservations r ON r.id = rp.reservation_id
             WHERE r.status <> 'cancelled' AND rp.profile_id = ?
          )
          SELECT rg.game_id, COALESCE(g.title, rg.game_id) AS title,
                 COALESCE(g.is_active, 0) AS is_active,
                 COUNT(DISTINCT pa.reservation_id) AS count, MAX(pa.date) AS last_played
            FROM participant pa
            JOIN reservation_games rg ON rg.reservation_id = pa.reservation_id
            LEFT JOIN games g ON g.id = rg.game_id
           GROUP BY rg.game_id
           ORDER BY count DESC, last_played DESC, title COLLATE NOCASE`,
    args: [profileId, profileId],
  });

  return result.rows.map((row) => ({
    id: stringValue(row.game_id, "game_id"),
    title: stringValue(row.title, "title"),
    count: numberValue(row.count, "count"),
    lastPlayed: stringValue(row.last_played, "last_played"),
    isActive: numberValue(row.is_active, "is_active") === 1,
  }));
}

export type UserAreaData = {
  address: string;
  pendingEmail: string | null;
  favorites: UserFavorite[];
  favoriteGames: Game[];
  platforms: Platform[];
  favoriteCounts: Record<string, number>;
  reservations: UserReservation[];
  playedGames: UserPlayedGame[];
};

export async function getUserAreaData(profileId: string): Promise<UserAreaData> {
  const [extras, favorites, platforms, favoriteCounts, reservations, playedGames] =
    await Promise.all([
      getAccountExtras(profileId),
      getUserFavorites(profileId),
      getPlatforms(),
      getFavoriteCounts(),
      getUserReservations(profileId),
      getUserPlayedGames(profileId),
    ]);
  const favoriteGames = await getGamesByIds(favorites.map((favorite) => favorite.id));
  return {
    ...extras,
    favorites,
    favoriteGames,
    platforms,
    favoriteCounts,
    reservations,
    playedGames,
  };
}

export type SiteContact = {
  id: string;
  key: string;
  label: string;
  value: string;
  position: number;
  isActive: boolean;
};

export async function getSiteContacts(): Promise<SiteContact[]> {
  const database = getDatabase();
  const result = await database.execute(
    "SELECT id, key, label, value, position, is_active FROM site_contacts WHERE is_active = 1 ORDER BY position, key"
  );
  return result.rows.map((row) => ({
    id: stringValue(row.id, "id"),
    key: stringValue(row.key, "key"),
    label: stringValue(row.label, "label"),
    value: stringValue(row.value, "value"),
    position: numberValue(row.position, "position"),
    isActive: numberValue(row.is_active, "is_active") === 1,
  }));
}

export type SiteSettingsData = {
  openingTime: string;
  closingTime: string;
  slotDurationMinutes: number;
  allowAdminExtraHours: boolean;
  transferAlias: string;
};

export async function getSiteSettings(): Promise<SiteSettingsData> {
  const database = getDatabase();
  const result = await database.execute(
    `SELECT opening_time, closing_time, slot_duration_minutes, allow_admin_extra_hours, transfer_alias
       FROM site_settings WHERE id = 1`
  );
  const row = result.rows[0];
  if (!row) throw new Error("Missing required NAC site settings in the database.");
  return {
    openingTime: stringValue(row.opening_time, "opening_time"),
    closingTime: stringValue(row.closing_time, "closing_time"),
    slotDurationMinutes: numberValue(row.slot_duration_minutes, "slot_duration_minutes"),
    allowAdminExtraHours: numberValue(row.allow_admin_extra_hours, "allow_admin_extra_hours") === 1,
    transferAlias: typeof row.transfer_alias === "string" ? row.transfer_alias : "",
  };
}
