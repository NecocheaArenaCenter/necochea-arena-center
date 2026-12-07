import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import {
  formatPhoneDisplay,
  normalizePhone,
  normalizePhoneParts,
  splitStoredPhone,
} from "../lib/messages/phone.mjs";

type ReservationMessage = {
  recipient_type: "organizer" | "player";
  recipient_profile_id: string | null;
  recipient_name: string;
  recipient_phone: string | null;
  body: string;
};

type ReservationMessagesPayload = {
  messages: ReservationMessage[];
  registered_players: string[];
  guest_names: string[];
};

type AdminModule = {
  createReservationRecord: (body: Record<string, unknown>) => { id: string };
  updateSettingsRecord: (body: Record<string, unknown>) => Record<string, unknown>;
  reservationMessages: (id: string) => ReservationMessagesPayload;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

const DATE = "2030-02-10";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

function create(base: {
  start: string;
  teamSize: number;
  teamPlayers: Array<Record<string, unknown>>;
  boxes: string[];
}) {
  return admin.createReservationRecord({
    date: DATE,
    start_time: base.start,
    duration_hours: 1,
    organizer_username: "test_org",
    team_size: base.teamSize,
    payment_approved: true,
    team_players: base.teamPlayers,
    box_ids: base.boxes,
  });
}

beforeAll(async () => {
  context = await createTestDatabase();
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
  admin.updateSettingsRecord({ transfer_alias: "necochea.arena.mp" });
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

describe("F22 phone normalization", () => {
  it("accepts international AR mobiles with and without the 9", () => {
    expect(normalizePhone("+54 9 11 1234-5678")).toBe("5491112345678");
    expect(normalizePhone("54 9 11 1234-5678")).toBe("5491112345678");
    expect(normalizePhone("5491112345678")).toBe("5491112345678");
    expect(normalizePhone("0054 9 11 1234-5678")).toBe("5491112345678");
    expect(normalizePhone("+54 11 1234-5678")).toBe("5491112345678");
  });

  it("accepts local mobiles written with a leading 0 and the 15 separator", () => {
    expect(normalizePhone("011 15 1234-5678")).toBe("5491112345678");
    expect(normalizePhone("0 221 15 123-4567")).toBe("5492211234567");
  });

  it("accepts mobiles without a country code and bare national numbers", () => {
    expect(normalizePhone("9 11 1234 5678")).toBe("5491112345678");
    expect(normalizePhone("11 1234 5678")).toBe("5491112345678");
    expect(normalizePhone("221 123 4567")).toBe("5492211234567");
  });

  it("rejects demo placeholders, short numbers and empty input", () => {
    expect(normalizePhone("+54 9 000 000 0000")).toBeNull();
    expect(normalizePhone("5490000000000")).toBeNull();
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone(undefined)).toBeNull();
  });
});

describe("F22b signup phone helpers", () => {
  it("builds the stored value from an area code and a subscriber number", () => {
    expect(normalizePhoneParts("2262", "217319")).toBe("+5492262217319");
    expect(normalizePhoneParts("221", "1234567")).toBe("+5492211234567");
    expect(normalizePhoneParts("11", "12345678")).toBe("+5491112345678");
    expect(normalizePhoneParts(" 2262 ", "217-319")).toBe("+5492262217319");
  });

  it("rejects empty, short, long, zero-padded and filler parts", () => {
    expect(normalizePhoneParts("", "")).toBeNull();
    expect(normalizePhoneParts("2262", "12345")).toBeNull();
    expect(normalizePhoneParts("12345", "12345")).toBeNull();
    expect(normalizePhoneParts("011", "1234567")).toBeNull();
    expect(normalizePhoneParts("00", "00000000")).toBeNull();
    expect(normalizePhoneParts("11", "11111111")).toBeNull();
    expect(normalizePhoneParts(undefined, "1234567")).toBeNull();
  });

  it("splits stored values back into area and number", () => {
    expect(splitStoredPhone("+5492262217319")).toEqual({ area: "2262", number: "217319" });
    expect(splitStoredPhone("+54 9 2262 217319")).toEqual({ area: "2262", number: "217319" });
    expect(splitStoredPhone("54 9 2262 217319")).toEqual({ area: "2262", number: "217319" });
    expect(splitStoredPhone("5492262217319")).toEqual({ area: "2262", number: "217319" });
    expect(splitStoredPhone("+54 9 221 123-4567")).toEqual({ area: "221", number: "1234567" });
    expect(splitStoredPhone("+54 9 11 1234-5678")).toEqual({ area: "11", number: "12345678" });
    // Legacy local/trunk forms already stored in profiles.phone.
    expect(splitStoredPhone("011 15 4444-5678")).toEqual({ area: "11", number: "44445678" });
    expect(splitStoredPhone("0 221 15 123-4567")).toEqual({ area: "221", number: "1234567" });
    expect(splitStoredPhone("9 11 1234 5678")).toEqual({ area: "11", number: "12345678" });
  });

  it("returns null when the national part is not 10 digits", () => {
    expect(splitStoredPhone("")).toBeNull();
    expect(splitStoredPhone("54922622173")).toBeNull();
    expect(splitStoredPhone(null)).toBeNull();
    expect(splitStoredPhone(undefined)).toBeNull();
  });

  it("round-trips the display format", () => {
    expect(formatPhoneDisplay("+5492262217319")).toBe("+54 9 2262 217319");
    expect(formatPhoneDisplay("+54 9 2262 217319")).toBe("+54 9 2262 217319");
    expect(formatPhoneDisplay("5492262217319")).toBe("+54 9 2262 217319");
  });

  it("falls back to the original text when the value is unparseable", () => {
    expect(formatPhoneDisplay("sin teléfono")).toBe("sin teléfono");
    expect(formatPhoneDisplay(null)).toBe("");
  });
});

describe("F22 recipient phones in reservation messages", () => {
  let payload: ReservationMessagesPayload;

  beforeAll(async () => {
    await context.db.execute("UPDATE profiles SET phone = ? WHERE id = ?", [
      "+54 9 11 5555-1234",
      "p-test-org",
    ]);
    await context.db.execute("UPDATE profiles SET phone = ? WHERE id = ?", [
      "011 15 4444-5678",
      "p-test-a",
    ]);
    const reservation = create({
      start: "12:00",
      teamSize: 3,
      teamPlayers: [
        { kind: "registered", username: "test_a" },
        { kind: "guest", name: "Pedro Invitado", phone: "+54 9 221 555-6666" },
      ],
      boxes: ["A1", "A2", "A3"],
    });
    payload = admin.reservationMessages(reservation.id);
  });

  it("normalizes the organizer and registered player phones", () => {
    expect(payload.messages).toHaveLength(2);
    const organizer = payload.messages.find((message) => message.recipient_type === "organizer");
    const player = payload.messages.find((message) => message.recipient_type === "player");
    expect(organizer?.recipient_phone).toBe("5491155551234");
    expect(player?.recipient_name).toBe("test_a");
    expect(player?.recipient_phone).toBe("5491144445678");
  });

  it("keeps guests text-only and lists their names", () => {
    expect(payload.registered_players).toEqual(["test_a"]);
    expect(payload.guest_names).toEqual(["Pedro Invitado"]);
    expect(payload.messages.map((message) => message.recipient_name)).not.toContain("Pedro Invitado");
  });

  it("leaves a demo placeholder phone as null", () => {
    const reservation = create({
      start: "13:00",
      teamSize: 2,
      teamPlayers: [{ kind: "registered", username: "test_b" }],
      boxes: ["B1", "B2"],
    });
    const withDemoPhone = admin.reservationMessages(reservation.id);
    const player = withDemoPhone.messages.find((message) => message.recipient_name === "test_b");
    expect(player?.recipient_phone).toBeNull();
  });
});

describe("F22 source wiring", () => {
  it("selects organizer and roster phones in the admin server", () => {
    const server = readSource("admin/server.mjs");
    expect(server.includes("organizer_phone")).toBe(true);
    expect(server.includes("COALESCE(pr.phone")).toBe(true);
  });

  it("attaches recipient_phone in the message generator", () => {
    const generation = readSource("lib/messages/generation.mjs");
    expect(generation.includes("recipient_phone")).toBe(true);
    expect(generation.includes("normalizePhone")).toBe(true);
  });
});
