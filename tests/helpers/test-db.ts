import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createDatabaseClient,
  type DatabaseClient,
  type InStatement,
} from "../../lib/db/driver";
import { hashAgentToken } from "../../lib/pc-agent/registry.mjs";

export type TestDatabase = {
  db: DatabaseClient;
  dbPath: string;
  cleanup: () => void;
};

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MIGRATIONS_DIR = join(REPO_ROOT, "db", "migrations");

async function applyMigrations(db: DatabaseClient): Promise<void> {
  await db.execute(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name TEXT PRIMARY KEY,
       applied_at TEXT NOT NULL
     )`
  );
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    const statements: InStatement[] = sql
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => ({ sql: part }));
    statements.push({
      sql: "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
      args: [file, new Date().toISOString()],
    });
    await db.batch(statements, "write");
  }
}

async function seedFixtures(db: DatabaseClient): Promise<void> {
  const createdAt = "2030-01-01T00:00:00.000Z";
  const profiles: Array<[string, string, string]> = [
    ["p-test-org", "test_org", "Test Organizer"],
    ["p-test-a", "test_a", "Test Player A"],
    ["p-test-b", "test_b", "Test Player B"],
  ];
  for (const [id, username, fullName] of profiles) {
    await db.execute(
      `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
       VALUES (?, ?, ?, ?, 'user', 0, ?)`,
      [id, username, fullName, "+54 9 000 000 0000", createdAt]
    );
  }

  for (const side of ["A", "B"] as const) {
    for (let number = 1; number <= 6; number += 1) {
      await db.execute("INSERT INTO pc_boxes (id, side, number) VALUES (?, ?, ?)", [
        `${side}${number}`,
        side,
        number,
      ]);
    }
  }

  const prices = [5000, 9000, 14000, 18000, 20000, 24000];
  for (let playerCount = 1; playerCount <= prices.length; playerCount += 1) {
    await db.execute(
      "INSERT INTO pricing_tiers (player_count, label, hourly_price_ars, is_featured) VALUES (?, ?, ?, ?)",
      [playerCount, `Tier ${playerCount}`, prices[playerCount - 1], playerCount === 5 ? 1 : 0]
    );
  }

  await db.execute(
    `INSERT INTO site_settings (id, opening_time, closing_time, slot_duration_minutes, allow_admin_extra_hours)
     VALUES (1, '12:00', '23:00', 60, 0)`
  );
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const directory = mkdtempSync(join(tmpdir(), "nac-f1-"));
  const dbPath = join(directory, "nac.db");
  const url = `file:${dbPath.replace(/\\/g, "/")}`;
  const db = createDatabaseClient(url);
  await applyMigrations(db);
  await seedFixtures(db);
  return {
    db,
    dbPath,
    cleanup: () => {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

export type TestAgentInput = {
  id?: string;
  displayName?: string;
  hostname?: string;
  ip?: string;
  token?: string;
};

/**
 * Upserts a pilot agent row for F19 tests and returns the plain token. The
 * upsert only rotates token_hash so previously queued commands are preserved.
 */
export async function registerTestAgent(
  db: DatabaseClient,
  overrides: TestAgentInput = {}
): Promise<string> {
  const agent = {
    id: "DarioPC",
    displayName: "DarioPC",
    hostname: "DarioPC",
    ip: "192.168.1.8",
    token: "a".repeat(64),
    ...overrides,
  };
  await db.execute(
    `INSERT INTO pc_agents
       (id, hostname, display_name, ip, token_hash, last_seen, state, agent_mode,
        version, uptime_seconds, locked, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, 'idle', 'tray', '', 0, 0, ?)
     ON CONFLICT(id) DO UPDATE SET token_hash = excluded.token_hash`,
    [
      agent.id,
      agent.hostname,
      agent.displayName,
      agent.ip,
      hashAgentToken(agent.token),
      "2030-01-01T00:00:00.000Z",
    ]
  );
  return agent.token;
}
