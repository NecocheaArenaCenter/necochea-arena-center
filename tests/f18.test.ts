import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type PcSession = {
  reservation_id: string;
  date: string;
  start_time: string;
  end_time: string;
  status: string;
  payment_status: string;
  organizer: string;
};

type PcInfo = {
  id: string;
  side: "A" | "B";
  number: number;
  state: string;
  schedule_state: string;
  agent: { status: string; online: boolean; last_seen: string | null; note: string };
  current_session: PcSession | null;
  next_reservations: PcSession[];
  maintenance: Array<{ start_time: string; end_time: string }>;
  controls: {
    enabled: boolean;
    requires_agent: boolean;
    note: string;
    actions: Array<{ id: string; label: string }>;
  };
};

type PcsPayload = {
  date: string;
  now: string;
  source: string;
  note: string;
  agent: { mode: string; note: string };
  boxes: PcInfo[];
};

type ReservationResult = {
  id: string;
  status: string;
  payment_status: string;
};

type AdminModule = {
  createReservationRecord: (body: Record<string, unknown>) => ReservationResult;
  pcsOverview: (date: string, now?: Date) => PcsPayload;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

function reservationBody(overrides: Record<string, unknown> = {}) {
  return {
    date: "2034-06-10",
    start_time: "12:00",
    duration_hours: 2,
    organizer_username: "test_org",
    team_size: 1,
    team_players: [],
    payment_approved: true,
    ...overrides,
  };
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

describe("F18 PCs overview API (read-only)", () => {
  it("returns the 12 boxes grouped A/B with agents not configured and controls disabled", () => {
    const payload = admin.pcsOverview("2034-06-10", new Date(2034, 5, 10, 11, 0));
    expect(payload.boxes).toHaveLength(12);
    expect(payload.boxes.map((box) => box.id)).toEqual([
      "A1",
      "A2",
      "A3",
      "A4",
      "A5",
      "A6",
      "B1",
      "B2",
      "B3",
      "B4",
      "B5",
      "B6",
    ]);
    expect(payload.boxes.filter((box) => box.side === "A")).toHaveLength(6);
    expect(payload.boxes.filter((box) => box.side === "B")).toHaveLength(6);
    expect(payload.source).toBe("demo");
    expect(payload.note).toContain("demostración");
    expect(payload.agent.mode).toBe("not_configured");
    for (const box of payload.boxes) {
      expect(box.agent.status).toBe("not_configured");
      expect(box.agent.online).toBe(false);
      expect(box.controls.enabled).toBe(false);
      expect(box.controls.requires_agent).toBe(true);
      expect(box.controls.note).toBe("Requiere agente en la PC");
      expect(box.controls.actions.map((action) => action.id)).toEqual([
        "lock",
        "unlock",
        "session_start",
        "session_end",
        "reboot",
        "maintenance",
        "recreate_child",
        "reset_system",
        "update_image",
      ]);
      expect(box.controls.actions.map((action) => action.label)).toEqual([
        "Bloquear",
        "Desbloquear",
        "Iniciar sesión",
        "Finalizar sesión",
        "Reiniciar",
        "Modo mantenimiento",
        "Recrear hijo",
        "Restablecer sistema",
        "Actualizar imagen",
      ]);
      const labels = box.controls.actions.map((action) => action.label).join(" ");
      expect(labels).not.toContain("Congelar");
      expect(labels).not.toContain("Descongelar");
    }
  });

  it("shows the current session and the next reservation for a PC", () => {
    const current = admin.createReservationRecord(
      reservationBody({ box_ids: ["A1"] })
    );
    const next = admin.createReservationRecord(
      reservationBody({
        start_time: "16:00",
        duration_hours: 1,
        organizer_username: "test_a",
        box_ids: ["A1"],
      })
    );

    const payload = admin.pcsOverview("2034-06-10", new Date(2034, 5, 10, 13, 0));
    const a1 = payload.boxes.find((box) => box.id === "A1");
    expect(a1).toBeDefined();
    expect(a1?.state).toBe("in_use");
    expect(a1?.current_session?.reservation_id).toBe(current.id);
    expect(a1?.current_session?.organizer).toBe("test_org");
    expect(a1?.next_reservations.map((row) => row.reservation_id)).toEqual([next.id]);

    const a2 = payload.boxes.find((box) => box.id === "A2");
    expect(a2?.state).toBe("free");
    expect(a2?.current_session).toBeNull();
  });

  it("marks a PC in maintenance from the maintenance window", async () => {
    await context.db.execute(
      "INSERT INTO box_maintenance (id, date, start_time, end_time) VALUES (?, ?, ?, ?)",
      ["m-f18", "2034-06-11", "12:00", "14:00"]
    );
    await context.db.execute(
      "INSERT INTO maintenance_boxes (maintenance_id, box_id) VALUES (?, ?)",
      ["m-f18", "A2"]
    );

    const payload = admin.pcsOverview("2034-06-11", new Date(2034, 5, 11, 9, 0));
    const a2 = payload.boxes.find((box) => box.id === "A2");
    expect(a2?.state).toBe("maintenance");
    expect(a2?.maintenance).toEqual([{ start_time: "12:00", end_time: "14:00" }]);
  });
});

describe("F18 panel skeleton wiring", () => {
  it("wires the PCs screen to the read-only /api/pcs endpoint", () => {
    const screen = readFileSync(new URL("../admin/src/screens/Boxes.tsx", import.meta.url), "utf8");
    const api = readFileSync(new URL("../admin/src/api.ts", import.meta.url), "utf8");
    expect(screen).toContain("fetchPcs");
    expect(screen).toContain("pc.controls.actions");
    expect(screen).toContain("disabled");
    expect(screen).toContain("Agente:");
    expect(api).toContain("/api/pcs");
  });

  it("exposes GET /api/pcs from the admin server", () => {
    const server = readFileSync(new URL("../admin/server.mjs", import.meta.url), "utf8");
    expect(server).toContain('url.pathname === "/api/pcs"');
    expect(server).toContain("function pcsOverview");
    expect(server).toContain("pcsOverview,");
  });

  it("registers the design document with the expected sections", () => {
    const doc = readFileSync(new URL("../docs/design/pc-control.md", import.meta.url), "utf8");
    expect(doc).toContain("status: active");
    expect(doc).toContain("# Control de las 12 PCs");
    expect(doc).toContain("## 5. Restauración: VHDX differencing elegido");
    expect(doc).toContain("VHDX differencing (ELEGIDA)");
    expect(doc).toContain("Modelo de tres niveles: abuelo -> padre -> hijo");
    expect(doc).toContain("Abuelo (PC de administración)");
    expect(doc).toContain("Padre (por PC gaming)");
    expect(doc).toContain("Hijo (por sesión)");
    expect(doc).toContain("Windows 10 Pro");
    expect(doc).toContain("Go single binary");
    expect(doc).toContain("tray app con auto-start");
    expect(doc).toContain("3100");
    expect(doc).toContain("Funciones del piloto (sin VHDX primero)");
    expect(doc).toContain("auto-login");
    expect(doc).toContain("UWF");
    expect(doc).toContain("Deep Freeze Enterprise");
    expect(doc).toContain("Dos padres recomendados");
    expect(doc).toContain("iSCSI");
    expect(doc).toContain("30-60 s");
    expect(doc).toContain("Home no soporta");
    expect(doc).toContain("## 11. Decisiones abiertas");

    const index = readFileSync(new URL("../docs/context/index.md", import.meta.url), "utf8");
    expect(index).toContain("design/pc-control.md");
  });
});