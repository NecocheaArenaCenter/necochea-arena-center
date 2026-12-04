import { loadEnvConfig } from "@next/env";
import type { InArgs, InStatement } from "@libsql/client/web";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createDatabaseClient } from "../lib/db/driver";
import { mockDatabase } from "../lib/mock-db/seed";

loadEnvConfig(process.cwd());

const databaseUrl = process.env.LIBSQL_URL || "file:./data/nac.db";
const authToken = process.env.LIBSQL_AUTH_TOKEN;

const isVercel = process.env.VERCEL === "1";
if ((process.env.NODE_ENV === "production" || isVercel) && !process.env.LIBSQL_URL) {
  throw new Error("LIBSQL_URL debe configurarse antes de preparar la base de producción.");
}

if (isVercel && databaseUrl.startsWith("file:")) {
  throw new Error("Vercel requiere una base Turso/libSQL remota; los archivos locales no persisten.");
}
if (!databaseUrl.startsWith("file:") && !authToken) {
  throw new Error("LIBSQL_AUTH_TOKEN es obligatorio para conectarse a una base libSQL remota.");
}

const database = createDatabaseClient(databaseUrl, authToken);

function statement(sql: string, args?: InArgs): InStatement {
  return args ? { sql, args } : { sql };
}

async function applyMigrations() {
  await database.execute(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);

  const migrationDirectory = join(process.cwd(), "db", "migrations");
  const migrationNames = readdirSync(migrationDirectory)
    .filter((name) => name.endsWith(".sql"))
    .sort();

  for (const migrationName of migrationNames) {
    const existing = await database.execute({
      sql: "SELECT name FROM schema_migrations WHERE name = ?",
      args: [migrationName],
    });
    if (existing.rows.length > 0) continue;

    const migrationSql = readFileSync(join(migrationDirectory, migrationName), "utf8");
    const statements = migrationSql
      .split(";")
      .map((sql) => sql.trim())
      .filter(Boolean)
      .map((sql) => statement(sql));
    statements.push(
      statement(
        "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
        [migrationName, new Date().toISOString()]
      )
    );
    await database.batch(statements, "write");
    console.info(`Applied database migration ${migrationName}.`);
  }
}

async function seedInitialData() {
  const seedName = "initial-nac-fixtures";
  const existing = await database.execute({
    sql: "SELECT name FROM database_seeds WHERE name = ?",
    args: [seedName],
  });

  if (existing.rows.length > 0) return;

  const statements: InStatement[] = [];
  const add = (sql: string, args: InArgs) => {
    statements.push({ sql, args });
  };
  const createdAt = new Date().toISOString();

  for (const profile of mockDatabase.profiles) {
    add(
      `INSERT OR IGNORE INTO profiles
        (id, username, full_name, phone, role, is_demo, created_at)
        VALUES (?, ?, ?, ?, ?, 1, ?)`,
      [profile.id, profile.username, profile.fullName, profile.phone, profile.role, createdAt]
    );
  }

  for (const [position, platform] of mockDatabase.platforms.entries()) {
    add(
      "INSERT OR IGNORE INTO platforms (id, name, is_active, position) VALUES (?, ?, ?, ?)",
      [platform.id, platform.name, Number(platform.isActive), position]
    );
  }

  for (const [position, game] of mockDatabase.games.entries()) {
    add(
      `INSERT OR IGNORE INTO games
        (id, title, tagline, genre, subgenre, average_match_duration, learning_curve,
         official_tournaments, access_note, image_path, is_active, is_featured, position)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        game.id,
        game.title,
        game.tagline,
        game.genre,
        game.subgenre,
        game.averageMatchDuration,
        game.learningCurve,
        Number(game.officialTournaments),
        "accessNote" in game ? game.accessNote : null,
        game.imagePath,
        Number(game.isActive),
        Number(game.isFeatured),
        position,
      ]
    );

    game.platformIds.forEach((platformId) =>
      add(
        "INSERT OR IGNORE INTO game_platforms (game_id, platform_id) VALUES (?, ?)",
        [game.id, platformId]
      )
    );
    game.teamFormats.forEach((format, position) =>
      add(
        "INSERT OR IGNORE INTO game_team_formats (game_id, position, format) VALUES (?, ?, ?)",
        [game.id, position, format]
      )
    );
    game.perspectives.forEach((perspective, position) =>
      add(
        "INSERT OR IGNORE INTO game_perspectives (game_id, position, perspective) VALUES (?, ?, ?)",
        [game.id, position, perspective]
      )
    );
  }

  for (const tier of mockDatabase.pricing) {
    add(
      `INSERT OR IGNORE INTO pricing_tiers
        (player_count, label, hourly_price_ars, is_featured) VALUES (?, ?, ?, ?)`,
      [tier.playerCount, tier.label, tier.hourlyPriceArs, Number(tier.isFeatured)]
    );
  }

  for (const favorite of mockDatabase.favorites) {
    add(
      "INSERT OR IGNORE INTO game_favorites (profile_id, game_id, created_at) VALUES (?, ?, ?)",
      [favorite.profileId, favorite.gameId, favorite.createdAt]
    );
  }

  for (const box of mockDatabase.boxes) {
    add(
      "INSERT OR IGNORE INTO pc_boxes (id, side, number) VALUES (?, ?, ?)",
      [box.id, box.side, box.number]
    );
  }

  for (const block of mockDatabase.maintenance) {
    add(
      `INSERT OR IGNORE INTO box_maintenance (id, date, start_time, end_time)
        VALUES (?, ?, ?, ?)`,
      [block.id, block.date, block.startTime, block.endTime]
    );
    block.boxIds.forEach((boxId) =>
      add(
        "INSERT OR IGNORE INTO maintenance_boxes (maintenance_id, box_id) VALUES (?, ?)",
        [block.id, boxId]
      )
    );
  }

  for (const reservation of mockDatabase.reservations) {
    add(
      `INSERT OR IGNORE INTO reservations
        (id, date, end_date, start_time, end_time, duration_hours, organizer_profile_id, status,
         payment_method, payment_status, hourly_price_ars, total_price_ars, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        reservation.id,
        reservation.date,
        reservation.date,
        reservation.startTime,
        reservation.endTime,
        reservation.durationHours,
        reservation.organizerProfileId,
        reservation.status,
        reservation.paymentMethod,
        reservation.status === "pending_payment" ? "pending" : "approved",
        reservation.hourlyPriceArs,
        reservation.totalPriceArs,
        reservation.source,
        createdAt,
      ]
    );
    reservation.playerProfileIds.forEach((profileId, position) =>
      add(
        "INSERT OR IGNORE INTO reservation_players (reservation_id, profile_id, position) VALUES (?, ?, ?)",
        [reservation.id, profileId, position]
      )
    );
    reservation.boxIds.forEach((boxId, position) =>
      add(
        "INSERT OR IGNORE INTO reservation_boxes (reservation_id, box_id, position) VALUES (?, ?, ?)",
        [reservation.id, boxId, position]
      )
    );

    const [startHour, startMinute] = reservation.startTime.split(":").map(Number);
    for (let slot = 0; slot < reservation.durationHours; slot += 1) {
      const minutes = startHour * 60 + startMinute + slot * mockDatabase.settings.slotDurationMinutes;
      const slotStart = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
      reservation.boxIds.forEach((boxId) =>
        add(
          "INSERT OR IGNORE INTO reservation_slots (date, box_id, slot_start, reservation_id) VALUES (?, ?, ?, ?)",
          [reservation.date, boxId, slotStart, reservation.id]
        )
      );
    }
  }

  for (const session of mockDatabase.playSessions) {
    add(
      `INSERT OR IGNORE INTO play_sessions
        (id, profile_id, game_id, reservation_id, date, duration_minutes, box_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        session.id,
        session.profileId,
        session.gameId,
        session.reservationId,
        session.date,
        session.durationMinutes,
        session.boxId,
      ]
    );
  }

  add(
    `INSERT OR IGNORE INTO site_settings
      (id, opening_time, closing_time, slot_duration_minutes, allow_admin_extra_hours)
      VALUES (1, ?, ?, ?, ?)`,
    [
      mockDatabase.settings.openingTime,
      mockDatabase.settings.closingTime,
      mockDatabase.settings.slotDurationMinutes,
      Number(mockDatabase.settings.allowAdminExtraHours),
    ]
  );
  add(
    "INSERT INTO database_seeds (name, applied_at) VALUES (?, ?)",
    [seedName, new Date().toISOString()]
  );

  await database.batch(statements, "write");
  console.info("Inserted initial NAC catalog and calendar fixtures.");
}

async function main() {
  try {
    await applyMigrations();
    await seedInitialData();
  } finally {
    database.close();
  }
}

main().catch((error: unknown) => {
  console.error("Could not prepare the NAC database.", error);
  process.exitCode = 1;
});
