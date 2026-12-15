import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import { TEMPLATE_DEFINITIONS } from "../lib/messages/templates.mjs";
import { renderWelcomeBody } from "../lib/auth/welcome-token.mjs";

type MessageTemplate = {
  key: string;
  channel: string;
  subject: string | null;
  body: string;
  placeholders: string;
  allowed_placeholders: string[];
  required_placeholders: string[];
  is_active: number;
};

type ReservationRow = { id: string; date: string };

type AdminModule = {
  createReservationRecord: (body: Record<string, unknown>) => ReservationRow;
  updateSettingsRecord: (body: Record<string, unknown>) => Record<string, unknown>;
  listMessageTemplates: () => MessageTemplate[];
  updateMessageTemplateRecord: (key: string, body: Record<string, unknown>) => MessageTemplate;
  resetMessageTemplateRecord: (key: string) => MessageTemplate;
  createRecoveryLinkRecord: (id: string) => {
    username: string;
    link: string;
    message: string;
    whatsapp_digits: string;
  };
  createUserRecord: (body: Record<string, unknown>) => { id: string; username: string };
  reservationMessages: (id: string) => {
    messages: Array<{ recipient_type: string; recipient_name: string; body: string }>;
  };
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

const DATE = "2030-02-10";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("status" in error)) return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : undefined;
}

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

function createReservation(start: string, teamSize: number, teamPlayers: Array<Record<string, unknown>>) {
  return admin.createReservationRecord({
    date: DATE,
    start_time: start,
    duration_hours: 1,
    organizer_username: "test_org",
    team_size: teamSize,
    payment_approved: true,
    team_players: teamPlayers,
    box_ids: Array.from({ length: teamSize }, (_, index) => (index < 6 ? "A" + (index + 1) : "B" + (index - 5))),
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

describe("F24 merged WhatsApp template catalog", () => {
  it("retires validacion and keeps one bienvenida with nick, link and sitio", () => {
    const templates = admin.listMessageTemplates();
    expect(templates.map((template) => template.key).sort()).toEqual([
      "bienvenida",
      "jugador",
      "olvido",
      "organizador",
    ]);
    const byKey = new Map(templates.map((template) => [template.key, template]));

    const bienvenida = byKey.get("bienvenida")!;
    expect(bienvenida.channel).toBe("copy");
    expect(bienvenida.placeholders).toContain("nick");
    expect(bienvenida.placeholders).toContain("link");
    expect(bienvenida.placeholders).toContain("sitio");
    expect(bienvenida.allowed_placeholders).toEqual(["nick", "link", "sitio"]);
    expect(bienvenida.required_placeholders).toEqual(["nick", "link"]);

    const olvido = byKey.get("olvido")!;
    expect(olvido.channel).toBe("copy");
    expect(olvido.subject).toBeNull();
    expect(olvido.body).toContain("{link}");
    expect(olvido.body).not.toContain("{nick_link}");
  });

  it("exposes the conditional block placeholders to the editor", () => {
    const byKey = new Map(admin.listMessageTemplates().map((template) => [template.key, template]));
    expect(byKey.get("organizador")?.allowed_placeholders).toContain("bloque_jugadores");
    expect(byKey.get("jugador")?.allowed_placeholders).toContain("bloque_otros");
  });
});

describe("F24 editable template bodies", () => {
  it("saves a valid body and exposes the used placeholders", () => {
    const body =
      "Hola {organizador}, el {fecha} a las {hora} pagas {monto} en {alias}. Jugadores:{bloque_jugadores}.";
    const updated = admin.updateMessageTemplateRecord("organizador", { body });
    expect(updated.body).toBe(body);
    expect(updated.placeholders).toContain("bloque_jugadores");
    expect(updated.placeholders).toContain("monto");
  });

  it("rejects an edit that drops a required placeholder", () => {
    const body =
      "Hola {organizador}, el {fecha} a las {hora} en {alias}. Jugadores:{bloque_jugadores}.";
    const error = caught(() => admin.updateMessageTemplateRecord("organizador", { body }));
    expect(statusOf(error)).toBe(400);
    expect((error as { message?: string }).message).toContain("monto");
  });

  it("rejects an unknown placeholder", () => {
    const body =
      "Hola {organizador}, el {fecha} a las {hora} pagas {monto} en {alias}. {desconocido} Jugadores:{bloque_jugadores}.";
    const error = caught(() => admin.updateMessageTemplateRecord("organizador", { body }));
    expect(statusOf(error)).toBe(400);
    expect((error as { message?: string }).message).toContain("desconocido");
  });

  it("restores the default body", () => {
    const updated = admin.resetMessageTemplateRecord("organizador");
    expect(updated.body).toBe(TEMPLATE_DEFINITIONS.organizador.body);
    expect(updated.placeholders).toContain("bloque_jugadores");
  });

  it("generates reservation messages from an edited body", () => {
    const body =
      "Hola {organizador}, el {fecha} a las {hora} pagas {monto} en {alias}. Jugadores:{bloque_jugadores}.";
    admin.updateMessageTemplateRecord("organizador", { body });
    const reservation = createReservation("18:00", 2, [{ kind: "registered", username: "test_a" }]);
    const organizer = admin.reservationMessages(reservation.id).messages[0];
    expect(organizer.recipient_type).toBe("organizer");
    expect(organizer.body).toContain("Hola test_org");
    expect(organizer.body).toContain("Jugadores: con test_a.");
    admin.resetMessageTemplateRecord("organizador");
  });
});

describe("F24 conditional roster edge cases after editing", () => {
  const body =
    "Hola {invitado}, te espera {organizador} el {fecha} a las {hora}.{bloque_otros} Fin.";

  it("drops the block for a team of two, uses singular for three and plural for five", () => {
    admin.updateMessageTemplateRecord("jugador", { body });

    const two = createReservation("12:00", 2, [{ kind: "registered", username: "test_a" }]);
    const twoBody = admin
      .reservationMessages(two.id)
      .messages.find((message) => message.recipient_name === "test_a")!.body;
    expect(twoBody).toBe(
      "Hola test_a, te espera test_org el 10/02/2030 a las 12:00. Fin."
    );
    expect(twoBody).not.toContain("Tambi\u00e9n");

    const three = createReservation("13:00", 3, [
      { kind: "registered", username: "test_a" },
      { kind: "registered", username: "test_b" },
    ]);
    const threeBody = admin
      .reservationMessages(three.id)
      .messages.find((message) => message.recipient_name === "test_a")!.body;
    expect(threeBody).toContain("Tambi\u00e9n va a estar test_b.");

    const five = createReservation("14:00", 5, [
      { kind: "registered", username: "test_a" },
      { kind: "registered", username: "test_b" },
      { kind: "guest", name: "Pedro Invitado" },
      { kind: "guest", name: "Lucia Sin Cuenta" },
    ]);
    const fiveBody = admin
      .reservationMessages(five.id)
      .messages.find((message) => message.recipient_name === "test_a")!.body;
    expect(fiveBody).toContain(
      "Tambi\u00e9n van a estar test_b, Pedro Invitado, Lucia Sin Cuenta."
    );

    admin.resetMessageTemplateRecord("jugador");
  });

  it("keeps the legacy literal segment behavior for plain placeholders", () => {
    admin.updateMessageTemplateRecord("jugador", {
      body: "Hola {invitado}, te espera {organizador} el {fecha} a las {hora}. Tambi\u00e9n van a estar {otros_jugadores}. Fin.",
    });

    const two = createReservation("15:00", 2, [{ kind: "registered", username: "test_a" }]);
    const twoBody = admin
      .reservationMessages(two.id)
      .messages.find((message) => message.recipient_name === "test_a")!.body;
    expect(twoBody).not.toContain("Tambi\u00e9n");

    const three = createReservation("16:00", 3, [
      { kind: "registered", username: "test_a" },
      { kind: "registered", username: "test_b" },
    ]);
    const threeBody = admin
      .reservationMessages(three.id)
      .messages.find((message) => message.recipient_name === "test_a")!.body;
    expect(threeBody).toContain("Tambi\u00e9n va a estar test_b");

    admin.resetMessageTemplateRecord("jugador");
  });
});

describe("F24 WhatsApp-assisted password recovery", () => {
  it("renders the olvido template with the one-time /recuperar link", async () => {
    const user = admin.createUserRecord({
      username: "recovery_user",
      full_name: "Recovery User",
      phone_area: "2262",
      phone_number: "217319",
      email: "recovery@example.com",
      password: "secret123",
    });
    const result = admin.createRecoveryLinkRecord(user.id);
    expect(result.link).toContain("/recuperar/");
    expect(result.message).toContain(user.username);
    expect(result.message).toContain(result.link);
    expect(result.whatsapp_digits).toBe("5492262217319");

    const rows = await context.db.execute({
      sql: "SELECT used_at FROM password_reset_tokens WHERE account_id = ?",
      args: [user.id],
    });
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].used_at).toBeNull();

    const second = admin.createRecoveryLinkRecord(user.id);
    expect(second.link).not.toBe(result.link);
    const after = await context.db.execute({
      sql: "SELECT used_at FROM password_reset_tokens WHERE account_id = ? ORDER BY created_at",
      args: [user.id],
    });
    expect(after.rows).toHaveLength(2);
    expect(after.rows[0].used_at).not.toBeNull();
    expect(after.rows[1].used_at).toBeNull();
  });

  it("renders nick and site in the welcome body", () => {
    expect(
      renderWelcomeBody("Hola {nick}: {link} ({sitio})", "https://x/y", {
        nick: "ana",
        siteUrl: "https://nac.example",
      })
    ).toBe("Hola ana: https://x/y (https://nac.example)");
  });
});

describe("F24 source wiring", () => {
  it("exposes template edit, reset and recovery endpoints", () => {
    const server = readSource("admin/server.mjs");
    expect(server.includes("updateMessageTemplateRecord")).toBe(true);
    expect(server.includes("resetMessageTemplateRecord")).toBe(true);
    expect(server.includes("createRecoveryLinkRecord")).toBe(true);
    expect(server.includes("recovery-link")).toBe(true);
  });

  it("wires the editable templates, send-all queue and recovery UI", () => {
    const api = readSource("admin/src/api.ts");
    expect(api.includes("updateMessageTemplate")).toBe(true);
    expect(api.includes("resetMessageTemplate")).toBe(true);
    expect(api.includes("createRecoveryLink")).toBe(true);

    const screen = readSource("admin/src/screens/Mensajes.tsx");
    expect(screen.includes("Restaurar por defecto")).toBe(true);
    expect(screen.includes("allowed_placeholders")).toBe(true);

    const modal = readSource("admin/src/components/ReservationMessagesModal.tsx");
    expect(modal.includes("Enviar todos")).toBe(true);
    expect(modal.includes("Copiar todos")).toBe(true);
    expect(modal.includes("Marcar todos como enviados")).toBe(true);
    expect(modal.includes("openWhatsApp")).toBe(true);
    expect(modal.includes("WHATSAPP_WINDOW_NAME")).toBe(true);

    const whatsapp = readSource("admin/src/whatsapp.ts");
    expect(whatsapp.includes("web.whatsapp.com")).toBe(true);

    const recovery = readSource("admin/src/components/RecoveryLinkModal.tsx");
    expect(recovery.includes("WHATSAPP_WINDOW_NAME")).toBe(true);

    const users = readSource("admin/src/screens/Users.tsx");
    expect(users.includes("RecoveryLinkModal")).toBe(true);
  });
});
