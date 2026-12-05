import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import { formatSiteHours } from "../lib/site-hours";

type PlatformRow = {
  id: string;
  name: string;
  is_active: number;
  position: number;
};

type GameRow = {
  id: string;
  title: string;
  is_active: number;
  platform_ids: string[];
  platforms: string[];
};

type PricingRow = {
  player_count: number;
  label: string;
  hourly_price_ars: number;
  is_featured: number;
};

type ContactRow = {
  id: string;
  key: string;
  label: string;
  value: string;
  position: number;
  is_active: number;
};

type SettingsRow = {
  id: number;
  opening_time: string;
  closing_time: string;
  slot_duration_minutes: number;
  allow_admin_extra_hours: number;
  transfer_alias: string;
};

type ContentPayload = {
  site_settings: SettingsRow;
  contacts: Array<{ key: string; value: string; derived?: boolean }>;
};

type AdminModule = {
  createPlatformRecord: (body: Record<string, unknown>) => PlatformRow;
  updatePlatformRecord: (id: string, body: Record<string, unknown>) => PlatformRow;
  createGameRecord: (body: Record<string, unknown>) => GameRow;
  updateGameRecord: (id: string, body: Record<string, unknown>) => GameRow;
  archiveGameRecord: (id: string) => GameRow;
  updatePricingRecord: (playerCount: number, body: Record<string, unknown>) => PricingRow;
  upsertContactRecord: (body: Record<string, unknown>) => ContactRow;
  updateContactRecord: (id: string, body: Record<string, unknown>) => ContactRow;
  setContactActive: (id: string, active: number) => ContactRow;
  reorderContacts: (body: Record<string, unknown>) => ContactRow[];
  allContacts: () => ContactRow[];
  updateSettingsRecord: (body: Record<string, unknown>) => SettingsRow;
  content: (includeDemo: boolean) => ContentPayload;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

beforeAll(async () => {
  context = await createTestDatabase();
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

describe("F7 content admin writes", () => {
  it("seeds the base five contacts and allows editing them", () => {
    const keys = admin.allContacts().map((contact) => contact.key);
    expect(keys).toEqual(
      expect.arrayContaining(["address", "hours", "instagram", "whatsapp", "map"])
    );
    const address = admin.allContacts().find((contact) => contact.key === "address");
    expect(address).toBeTruthy();
    const updated = admin.updateContactRecord(address!.id, { value: "Nueva direccion 123" });
    expect(updated.key).toBe("address");
    expect(updated.value).toBe("Nueva direccion 123");
  });

  it("creates a platform and a game, updates it and archives it without deleting references", async () => {
    const platform = admin.createPlatformRecord({ name: "Test Platform" });
    expect(platform.id).toBe("test-platform");

    const game = admin.createGameRecord({
      title: "Test Game",
      genre: "Shooter",
      platform_ids: [platform.id],
      formats: ["5v5"],
      perspectives: ["Primera persona"],
      learning_curve: "Media",
      official_tournaments: 1,
    });
    expect(game.platform_ids).toContain(platform.id);
    expect(game.platforms).toContain("Test Platform");

    await context.db.execute(
      "INSERT INTO game_favorites (profile_id, game_id, created_at) VALUES (?, ?, ?)",
      ["p-test-a", game.id, "2030-01-01T00:00:00.000Z"]
    );

    const updated = admin.updateGameRecord(game.id, { title: "Test Game 2", is_featured: 1 });
    expect(updated.title).toBe("Test Game 2");

    const archived = admin.archiveGameRecord(game.id);
    expect(archived.is_active).toBe(0);

    const rows = await context.db.execute("SELECT id FROM games WHERE id = ?", [game.id]);
    expect(rows.rows).toHaveLength(1);
    const favorites = await context.db.execute(
      "SELECT game_id FROM game_favorites WHERE game_id = ?",
      [game.id]
    );
    expect(favorites.rows).toHaveLength(1);
  });

  it("rejects a game that references a missing platform", () => {
    let error: unknown;
    try {
      admin.createGameRecord({ title: "Broken", genre: "Test", platform_ids: ["missing"] });
    } catch (caught) {
      error = caught;
    }
    expect(statusOf(error)).toBe(422);
  });

  it("updates a tariff price and keeps a single featured tier", () => {
    const five = admin.updatePricingRecord(5, {
      label: "Team 5",
      hourly_price_ars: 21000,
      is_featured: 1,
    });
    expect(five.hourly_price_ars).toBe(21000);
    expect(five.is_featured).toBe(1);

    const three = admin.updatePricingRecord(3, { is_featured: 1 });
    expect(three.is_featured).toBe(1);
    expect(admin.updatePricingRecord(5, {}).is_featured).toBe(0);
  });

  it("upserts, edits, hides and reorders optional contacts", () => {
    const facebook = admin.upsertContactRecord({
      key: "facebook",
      label: "Facebook",
      value: "https://facebook.com/nac",
    });
    expect(facebook.key).toBe("facebook");

    const edited = admin.updateContactRecord(facebook.id, {
      value: "https://facebook.com/nac2",
    });
    expect(edited.value).toBe("https://facebook.com/nac2");

    const hidden = admin.setContactActive(facebook.id, 0);
    expect(hidden.is_active).toBe(0);

    const ids = admin.allContacts().map((contact) => contact.id);
    const reversed = [...ids].reverse();
    const reordered = admin.reorderContacts({ order: reversed });
    expect(reordered.map((contact) => contact.id)).toEqual(reversed);
  });

  it("rejects contact keys outside the allowed catalog", () => {
    let error: unknown;
    try {
      admin.upsertContactRecord({ key: "twitter", label: "Twitter", value: "nac" });
    } catch (caught) {
      error = caught;
    }
    expect(statusOf(error)).toBe(400);
  });
});

describe("F7 unified site hours", () => {
  it("formats the derived hours text", () => {
    expect(formatSiteHours("09:00", "23:00")).toBe("Todos los días · 09:00 - 23:00");
  });

  it("updates site settings and derives the contact hours text", async () => {
    const updated = admin.updateSettingsRecord({
      opening_time: "10:00",
      closing_time: "22:00",
      slot_duration_minutes: 45,
      allow_admin_extra_hours: 1,
    });
    expect(updated.opening_time).toBe("10:00");
    expect(updated.closing_time).toBe("22:00");
    expect(updated.slot_duration_minutes).toBe(45);
    expect(updated.allow_admin_extra_hours).toBe(1);

    const rows = await context.db.execute(
      "SELECT opening_time, closing_time, slot_duration_minutes, allow_admin_extra_hours FROM site_settings WHERE id = 1"
    );
    expect(rows.rows[0].opening_time).toBe("10:00");
    expect(rows.rows[0].slot_duration_minutes).toBe(45);

    const expected = formatSiteHours("10:00", "22:00");
    const derived = await context.db.execute(
      "SELECT value FROM site_contacts WHERE key = 'hours'"
    );
    expect(derived.rows[0].value).toBe(expected);

    const payload = admin.content(true);
    expect(payload.site_settings.opening_time).toBe("10:00");
    const hours = payload.contacts.find((contact) => contact.key === "hours");
    expect(hours?.value).toBe(expected);
    expect(hours?.derived).toBe(true);
  });

  it("rejects invalid settings values with per-field errors", () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ opening_time: "25:00" }, "opening_time"],
      [{ opening_time: "10:00", closing_time: "09:00" }, "closing_time"],
      [{ slot_duration_minutes: 50 }, "slot_duration_minutes"],
    ];
    for (const [body, field] of cases) {
      let error: unknown;
      try {
        admin.updateSettingsRecord(body);
      } catch (caught) {
        error = caught;
      }
      expect(statusOf(error)).toBe(400);
      const fields = (error as { fields?: Record<string, string> }).fields ?? {};
      expect(fields[field]).toBeTruthy();
    }
  });

  it("blocks editing the derived hours contact through the contacts API", () => {
    const hours = admin.allContacts().find((contact) => contact.key === "hours");
    expect(hours).toBeTruthy();
    let error: unknown;
    try {
      admin.updateContactRecord(hours!.id, { value: "texto libre" });
    } catch (caught) {
      error = caught;
    }
    expect(statusOf(error)).toBe(400);
  });
});
