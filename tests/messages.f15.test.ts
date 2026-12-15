import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import type {
  MessageTemplate,
  ReservationMessagesPayload,
  ReservationRow,
} from "../admin/src/types";

type AdminModule = {
  createReservationRecord: (body: Record<string, unknown>) => ReservationRow;
  updateSettingsRecord: (body: Record<string, unknown>) => Record<string, unknown>;
  listMessageTemplates: () => MessageTemplate[];
  reservationMessages: (id: string) => ReservationMessagesPayload;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

const ALIAS = "necochea.arena.mp";
const DATE = "2030-02-10";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

function create(base: {
  start: string;
  teamSize: number;
  teamPlayers: Array<Record<string, unknown>>;
  boxes: string[];
}): ReservationRow {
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
  admin.updateSettingsRecord({ transfer_alias: ALIAS });
});

afterAll(() => {
  admin.closeAdminDb();
  context.cleanup();
});

describe("F15 message catalog seed", () => {
  it("seeds the four active templates with category, channel and placeholders", () => {
    const templates = admin.listMessageTemplates();
    // validacion is retired by migration 0014 (the row stays, is_active = 0).
    expect(templates.map((template) => template.key).sort()).toEqual([
      "bienvenida",
      "jugador",
      "olvido",
      "organizador",
    ]);

    const byKey = new Map(templates.map((template) => [template.key, template]));
    expect(byKey.has("validacion")).toBe(false);

    expect(byKey.get("bienvenida")?.category).toBe("cuenta");
    expect(byKey.get("bienvenida")?.channel).toBe("copy");
    expect(byKey.get("bienvenida")?.placeholders).toContain("nick");
    expect(byKey.get("bienvenida")?.placeholders).toContain("link");
    expect(byKey.get("bienvenida")?.placeholders).toContain("sitio");
    expect(byKey.get("bienvenida")?.body).toContain("Creaste una cuenta");

    expect(byKey.get("olvido")?.channel).toBe("copy");
    expect(byKey.get("olvido")?.subject).toBeNull();
    expect(byKey.get("olvido")?.placeholders).toContain("link");
    expect(byKey.get("olvido")?.placeholders).toContain("sitio");
    expect(byKey.get("olvido")?.body).toContain("{link}");

    expect(byKey.get("organizador")?.category).toBe("reservas");
    expect(byKey.get("organizador")?.channel).toBe("copy");
    expect(byKey.get("organizador")?.subject).toBeNull();
    for (const placeholder of [
      "organizador",
      "bloque_jugadores",
      "lista_jugadores",
      "fecha",
      "hora",
      "monto",
      "alias",
    ]) {
      expect(byKey.get("organizador")?.placeholders).toContain(placeholder);
    }

    expect(byKey.get("jugador")?.channel).toBe("copy");
    for (const placeholder of ["invitado", "organizador", "bloque_otros", "otros_jugadores", "fecha", "hora"]) {
      expect(byKey.get("jugador")?.placeholders).toContain(placeholder);
    }
  });

  it("only offers copy-capable templates as active reservation messages", () => {
    const templates = admin.listMessageTemplates().filter((template) => template.is_active === 1);
    expect(templates).toHaveLength(4);
  });
});

describe("F15 messages for a team of 2", () => {
  let payload: ReservationMessagesPayload;

  beforeAll(() => {
    const reservation = create({
      start: "18:00",
      teamSize: 2,
      teamPlayers: [{ kind: "registered", username: "test_a" }],
      boxes: ["A1", "A2"],
    });
    payload = admin.reservationMessages(reservation.id);
  });

  it("creates one organizer message plus one per registered player", () => {
    expect(payload.messages).toHaveLength(2);
    expect(payload.messages.map((message) => message.recipient_type)).toEqual([
      "organizer",
      "player",
    ]);
    expect(payload.messages[1].recipient_name).toBe("test_a");
    expect(payload.guest_names).toEqual([]);
  });

  it("renders amount, alias and roster in the organizer message", () => {
    const body = payload.messages[0].body;
    expect(body).toContain("test_org");
    expect(body).toContain("test_a");
    expect(body).toContain("9.000");
    expect(body).toContain(ALIAS);
    expect(body).toContain("10/02/2030");
  });

  it("drops the organizer clause when only the organizer and the recipient remain", () => {
    const body = payload.messages[1].body;
    expect(body).toContain("test_a");
    expect(body).toContain("por parte de test_org");
    expect(body).not.toContain("También va a estar");
    expect(body).not.toContain("También van a estar");
    expect(body).not.toContain("{otros_jugadores}");
  });
});

describe("F15 messages for a team of 5 with guests", () => {
  let payload: ReservationMessagesPayload;

  beforeAll(() => {
    const reservation = create({
      start: "19:00",
      teamSize: 5,
      teamPlayers: [
        { kind: "registered", username: "test_a" },
        { kind: "registered", username: "test_b" },
        { kind: "guest", name: "Pedro Invitado" },
        { kind: "guest", name: "Lucia Sin Cuenta" },
      ],
      boxes: ["A1", "A2", "A3", "A4", "A5"],
    });
    payload = admin.reservationMessages(reservation.id);
  });

  it("targets organizer and registered players only", () => {
    expect(payload.messages).toHaveLength(3);
    expect(payload.registered_players).toEqual(["test_a", "test_b"]);
    expect(payload.guest_names).toEqual(["Pedro Invitado", "Lucia Sin Cuenta"]);
    const recipients = payload.messages.map((message) => message.recipient_name);
    expect(recipients).toEqual(["test_org", "test_a", "test_b"]);
    expect(recipients).not.toContain("Pedro Invitado");
    expect(recipients).not.toContain("Lucia Sin Cuenta");
  });

  it("lists guests in the organizer roster text", () => {
    const body = payload.messages[0].body;
    expect(body).toContain("Pedro Invitado");
    expect(body).toContain("Lucia Sin Cuenta");
    expect(body).toContain("test_a");
    expect(body).toContain("test_b");
    expect(body).toContain("20.000");
  });

  it("lists the other player and the guests in a player message, excluding the organizer and self", () => {
    const body = payload.messages.find((message) => message.recipient_name === "test_a")!.body;
    expect(body).toContain("Buenos días test_a");
    expect(body).toContain("test_org");
    expect(body).toContain("test_b");
    expect(body).toContain("Pedro Invitado");
    expect(body).toContain("Lucia Sin Cuenta");
    expect(body).toContain(
      "por parte de test_org. También van a estar test_b, Pedro Invitado, Lucia Sin Cuenta."
    );
    expect(body).not.toContain("También van a estar test_org");
  });

  it("keeps the template placeholders fully replaced", () => {
    for (const message of payload.messages) {
      expect(message.body).not.toMatch(/\{[a-z_]+\}/);
    }
  });
});

describe("F15 messages for a team of 3", () => {
  let payload: ReservationMessagesPayload;

  beforeAll(() => {
    const reservation = create({
      start: "22:00",
      teamSize: 3,
      teamPlayers: [
        { kind: "registered", username: "test_a" },
        { kind: "registered", username: "test_b" },
      ],
      boxes: ["B4", "B5", "B6"],
    });
    payload = admin.reservationMessages(reservation.id);
  });

  it("names only the other player in the singular clause", () => {
    const body = payload.messages.find((message) => message.recipient_name === "test_a")!.body;
    expect(body).toContain("También va a estar test_b");
    expect(body).not.toContain("También va a estar test_org");
    expect(body).not.toContain("También van a estar");
  });
});

describe("F15 messages for a team of 1 and empty alias", () => {
  it("drops the 'con ...' segment when the organizer plays alone", () => {
    const reservation = create({
      start: "20:00",
      teamSize: 1,
      teamPlayers: [],
      boxes: ["B1"],
    });
    const payload = admin.reservationMessages(reservation.id);
    expect(payload.messages).toHaveLength(1);
    expect(payload.messages[0].recipient_type).toBe("organizer");
    expect(payload.messages[0].body).not.toContain(" con ");
    expect(payload.messages[0].body).toContain("para jugar el día");
    expect(payload.messages[0].body).toContain("5.000");
  });

  it("renders the clear alias fallback when transfer_alias is empty", () => {
    admin.updateSettingsRecord({ transfer_alias: "" });
    const reservation = create({
      start: "21:00",
      teamSize: 2,
      teamPlayers: [{ kind: "registered", username: "test_a" }],
      boxes: ["B2", "B3"],
    });
    const payload = admin.reservationMessages(reservation.id);
    expect(payload.alias_configured).toBe(false);
    expect(payload.messages[0].body).toContain("alias a configurar");
    admin.updateSettingsRecord({ transfer_alias: ALIAS });
  });
});

describe("F15 source wiring", () => {
  it("exposes the catalog and per-reservation message routes", () => {
    const server = readSource("admin/server.mjs");
    expect(server.includes('"/api/messages"')).toBe(true);
    expect(server.includes("reservationMessages")).toBe(true);
    expect(server.includes("/messages$"));
  });

  it("wires the admin API client and Mensajes screen", () => {
    const api = readSource("admin/src/api.ts");
    expect(api.includes("fetchMessageTemplates")).toBe(true);
    expect(api.includes("fetchReservationMessages")).toBe(true);

    const copyButton = readSource("admin/src/components/CopyButton.tsx");
    expect(copyButton.includes("navigator.clipboard.writeText")).toBe(true);
    expect(copyButton.includes("Copiado")).toBe(true);
    const screen = readSource("admin/src/screens/Mensajes.tsx");
    expect(screen.includes("CopyButton")).toBe(true);
    expect(screen.includes("Alias de transferencia")).toBe(false);

    const content = readSource("admin/src/screens/Content.tsx");
    expect(content.includes("Alias de transferencia")).toBe(true);
    expect(content.includes("Sin configurar")).toBe(true);
    expect(content.includes("transfer_alias")).toBe(true);
    expect(content.includes("Mensaje de reserva")).toBe(false);
  });

  it("registers the nav item and the reservation messages modal", () => {
    const app = readSource("admin/src/App.tsx");
    expect(app.includes('id: "messages"')).toBe(true);
    expect(app.includes('label: "Mensajes"')).toBe(true);

    const reservations = readSource("admin/src/screens/Reservations.tsx");
    expect(reservations.includes("ReservationMessagesModal")).toBe(true);

    const modal = readSource("admin/src/components/ReservationMessagesModal.tsx");
    expect(modal.includes("Mensajes para enviar")).toBe(true);
    expect(modal.includes("fetchReservationMessages")).toBe(true);
  });
});
