import { once } from "node:events";
import { readFileSync, statSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

type AdminModule = {
  dataVersion: () => string;
  createUserRecord: (body: Record<string, unknown>) => { id: string; username: string };
  startAdminServer: (options?: { host?: string; port?: number }) => Server;
  stopAdminServer: () => Promise<void>;
  closeAdminDb: () => void;
};

let context: TestDatabase;
let admin: AdminModule;

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

function serverPort(server: Server): number {
  const address = server.address() as AddressInfo | null;
  if (!address || typeof address === "string") throw new Error("No server port");
  return address.port;
}

beforeAll(async () => {
  context = await createTestDatabase();
  process.env.ADMIN_DB_PATH = context.dbPath;
  const specifier = new URL("../admin/server.mjs", import.meta.url).href;
  admin = (await import(/* @vite-ignore */ specifier)) as AdminModule;
});

afterAll(async () => {
  await admin.stopAdminServer();
  admin.closeAdminDb();
  context.cleanup();
});

describe("F35 /api/data-version signature", () => {
  it("changes after external writes to profiles, welcome tokens, reservations, slots and events", async () => {
    const base = admin.dataVersion();
    expect(base).toMatch(/^[0-9a-f]{32}$/);
    expect(admin.dataVersion()).toBe(base);

    await context.db.execute({
      sql: `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
            VALUES (?, ?, ?, ?, 'user', 0, ?)`,
      args: [
        "p-f35-ext",
        "f35_ext_user",
        "F35 External",
        "+5492262000001",
        "2031-01-01T00:00:00.000Z",
      ],
    });
    const afterProfile = admin.dataVersion();
    expect(afterProfile).not.toBe(base);

    await context.db.execute({
      sql: `INSERT INTO welcome_tokens (id, profile_id, token_hash, expires_at, created_at)
            VALUES (?, ?, ?, ?, ?)`,
      args: [
        "wt-f35-1",
        "p-f35-ext",
        "hash-f35-1",
        "2031-01-08T00:00:00.000Z",
        "2031-01-01T00:00:01.000Z",
      ],
    });
    const afterWelcome = admin.dataVersion();
    expect(afterWelcome).not.toBe(afterProfile);

    await context.db.execute({
      sql: `INSERT INTO reservations
             (id, date, end_date, start_time, end_time, duration_hours, organizer_profile_id,
              status, payment_method, payment_status, visibility, hourly_price_ars,
              total_price_ars, extras_total_ars, final_amount_ars, source, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'online', ?, ?)`,
      args: [
        "r-f35-ext",
        "2031-02-01",
        "2031-02-01",
        "18:00",
        "19:00",
        1,
        "p-test-org",
        "pending_payment",
        "transfer",
        "pending",
        "public",
        9000,
        9000,
        "2031-01-01T00:00:02.000Z",
        "2031-01-01T00:00:02.000Z",
      ],
    });
    const afterReservation = admin.dataVersion();
    expect(afterReservation).not.toBe(afterWelcome);

    await context.db.execute({
      sql: `INSERT INTO reservation_slots (date, box_id, slot_start, reservation_id)
            VALUES (?, ?, ?, ?)`,
      args: ["2031-02-01", "A1", "18:00", "r-f35-ext"],
    });
    const afterSlot = admin.dataVersion();
    expect(afterSlot).not.toBe(afterReservation);

    await context.db.execute({
      sql: `INSERT INTO reservation_events (id, reservation_id, type, actor_role, message, created_at)
            VALUES (?, ?, ?, 'admin', ?, ?)`,
      args: [
        "ev-f35-1",
        "r-f35-ext",
        "reservation.created",
        "Evento externo F35",
        "2031-01-01T00:00:03.000Z",
      ],
    });
    const afterEvent = admin.dataVersion();
    expect(afterEvent).not.toBe(afterSlot);
  });

  it("also changes after writes made through the admin connection", () => {
    const before = admin.dataVersion();
    admin.createUserRecord({
      username: "f35_admin_written",
      full_name: "F35 Admin Written",
      phone_area: "2262",
      phone_number: "765432",
      email: "f35_admin_written@example.com",
      password: "secret123",
    });
    expect(admin.dataVersion()).not.toBe(before);
  });

  it("serves JSON with Cache-Control no-store on loopback and reflects external writes", async () => {
    const server = admin.startAdminServer({ host: "127.0.0.1", port: 0 });
    if (!server.listening) await once(server, "listening");
    const port = serverPort(server);
    const url = `http://127.0.0.1:${port}/api/data-version`;

    const first = await fetch(url);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toContain("application/json");
    expect(first.headers.get("cache-control")).toBe("no-store");
    const firstBody = (await first.json()) as { signature: string };
    expect(firstBody.signature).toMatch(/^[0-9a-f]{32}$/);
    expect(firstBody.signature).toBe(admin.dataVersion());

    await context.db.execute({
      sql: `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
            VALUES (?, ?, ?, ?, 'user', 0, ?)`,
      args: [
        "p-f35-http",
        "f35_http_user",
        "F35 HTTP",
        "+5492262000002",
        "2031-01-01T00:00:04.000Z",
      ],
    });

    const second = await fetch(url);
    expect(second.status).toBe(200);
    expect(second.headers.get("cache-control")).toBe("no-store");
    const secondBody = (await second.json()) as { signature: string };
    expect(secondBody.signature).not.toBe(firstBody.signature);
  });
});

describe("F35 admin auto-refresh wiring", () => {
  it("declares the endpoint, SQLite signature pieces and no-store response", () => {
    const server = readSource("admin/server.mjs");
    expect(server).toContain('"/api/data-version"');
    expect(server).toContain("PRAGMA data_version");
    expect(server).toContain("FROM reservations");
    expect(server).toContain("FROM reservation_events");
    expect(server).toContain("FROM reservation_slots");
    expect(server).toContain("FROM profiles");
    expect(server).toContain("FROM welcome_tokens");
    expect(server).toContain("COALESCE(MAX(created_at)");
    expect(server).toContain('"Cache-Control": "no-store"');
    expect(server).toContain("dataVersion,");
  });

  it("adds the client fetch helper and a visibility/pause-aware polling hook", () => {
    const api = readSource("admin/src/api.ts");
    expect(api).toContain("export const fetchDataVersion");
    expect(api).toContain('"/api/data-version"');

    const hook = readSource("admin/src/useDataVersion.ts");
    expect(hook).toContain("DATA_VERSION_POLL_MS = 3000");
    expect(hook).toContain("visibilitychange");
    expect(hook).toContain("document.visibilityState");
    expect(hook).toContain("paused");
    expect(hook).toMatch(/setTimeout/);
    expect(hook).toMatch(/clearTimeout/);
    expect(hook).toMatch(/catch/);
    expect(hook).toMatch(/setTick\(/);
    expect(hook).toMatch(/removeEventListener\("visibilitychange"/);
  });

  it("wires the tick into Dashboard, Reservations, Users and the sidebar health count", () => {
    const dashboard = readSource("admin/src/screens/Dashboard.tsx");
    expect(dashboard).toContain('import { useDataVersion } from "../useDataVersion"');
    expect(dashboard).toContain("useDataVersion(detailBox !== null || welcomeOpen)");
    expect(dashboard).toContain("[date, refreshToken, dataTick]");
    expect(dashboard).toContain("useApi(fetchPendingWelcomes, [refreshToken, dataTick])");

    const reservations = readSource("admin/src/screens/Reservations.tsx");
    expect(reservations).toContain('import { useDataVersion } from "../useDataVersion"');
    expect(reservations).toContain(
      "useDataVersion(selected !== null || messagesRow !== null || newOpen)"
    );
    expect(reservations).toContain("[date, refreshToken, dataTick]");

    const users = readSource("admin/src/screens/Users.tsx");
    expect(users).toContain('import { useDataVersion } from "../useDataVersion"');
    expect(users).toContain("creating || detail !== null || resetting !== null || recovering !== null || deleting !== null");
    expect(users).toContain("useDataVersion(paused)");
    expect(users).toContain("useApi(fetchProfiles, [reloadKey, dataTick])");

    const app = readSource("admin/src/App.tsx");
    expect(app).toContain('import { useDataVersion } from "./useDataVersion"');
    expect(app).toContain("const healthTick = useDataVersion()");
    expect(app).toContain("useApi(fetchHealth, [healthTick])");
  });
});

describe("F35 custom favicon assets", () => {
  function pngSize(relative: string) {
    const buffer = readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)));
    expect(buffer.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), size: buffer.length };
  }

  it("provides 512x512 app icon, 180x180 apple icon and a multi-size ICO", () => {
    const source = pngSize("public/images/favicon.png");
    expect(source.width).toBe(512);
    expect(source.height).toBe(512);

    const icon = pngSize("app/icon.png");
    expect(icon.width).toBe(512);
    expect(icon.height).toBe(512);
    expect(icon.size).toBe(source.size);

    const apple = pngSize("app/apple-icon.png");
    expect(apple.width).toBe(180);
    expect(apple.height).toBe(180);

    const icoPath = fileURLToPath(new URL("../app/favicon.ico", import.meta.url));
    const ico = readFileSync(icoPath);
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    expect(count).toBe(3);
    const sizes: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const entry = 6 + i * 16;
      sizes.push(ico.readUInt8(entry));
    }
    expect(sizes).toEqual([16, 32, 48]);
    expect(statSync(icoPath).size).toBeLessThan(15086);
  });
});
