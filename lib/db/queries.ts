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

export async function getCalendarData(today: string, canViewPastDays: boolean) {
  const database = getDatabase();
  const [profileResult, inviteProfileResult, boxResult, maintenanceResult, maintenanceBoxResult,
    reservationResult, reservationPlayerResult, reservationBoxResult, pricingResult, settingsResult] =
    await Promise.all([
      database.execute("SELECT id, username FROM profiles ORDER BY username"),
      database.execute("SELECT id, username FROM profiles WHERE is_demo = 0 ORDER BY username"),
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
      database.execute(
        `SELECT opening_time, closing_time, slot_duration_minutes
         FROM site_settings WHERE id = 1`
      ),
    ]);

  const playerOptions = profileResult.rows.map((row) => ({
    id: stringValue(row.id, "id"),
    username: stringValue(row.username, "username"),
  }));
  const inviteOptions = inviteProfileResult.rows.map((row) => ({
    id: stringValue(row.id, "id"),
    username: stringValue(row.username, "username"),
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

  const reservationPlayersById = new Map<string, string[]>();
  for (const row of reservationPlayerResult.rows) {
    const reservationId = stringValue(row.reservation_id, "reservation_id");
    const profileIds = reservationPlayersById.get(reservationId) ?? [];
    profileIds.push(stringValue(row.profile_id, "profile_id"));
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
    openingTime: stringValue(settings.opening_time, "opening_time"),
    closingTime: stringValue(settings.closing_time, "closing_time"),
    slotDurationMinutes: numberValue(settings.slot_duration_minutes, "slot_duration_minutes"),
  };
}
