import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseClient } from "../lib/db/driver";
import { createPasswordHash } from "../lib/auth/password";
import {
  PASSWORD_RESET_TTL_MINUTES,
  createPasswordResetRequest,
} from "../lib/auth/password-reset";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";
import { GET } from "../app/recuperar/[token]/route";

const dbRef = vi.hoisted(() => ({ db: null as DatabaseClient | null }));
const createSessionMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db/client", () => ({
  getDatabase: () => dbRef.db,
}));

vi.mock("@/lib/auth/session", () => ({
  createSession: createSessionMock,
}));

const PROFILE_ID = "p-f21-route";
const USERNAME = "route_user";
const EMAIL = "route_user@example.com";

let context: TestDatabase;
let rawToken = "";

function setCookieHeader(response: Response) {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const cookies = headers.getSetCookie?.() ?? [];
  return cookies.length > 0 ? cookies.join("\n") : (headers.get("set-cookie") ?? "");
}

beforeAll(async () => {
  context = await createTestDatabase();
  dbRef.db = context.db;

  const createdAt = "2030-01-01T00:00:00.000Z";
  await context.db.execute(
    `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
     VALUES (?, ?, ?, ?, 'user', 0, ?)`,
    [PROFILE_ID, USERNAME, "Route User", "+54 9 000 000 0000", createdAt]
  );
  await context.db.execute(
    `INSERT INTO auth_accounts
       (profile_id, email, password_hash, email_verified_at, must_change_password, created_at)
     VALUES (?, ?, ?, ?, 0, ?)`,
    [PROFILE_ID, EMAIL, await createPasswordHash("oldpass123"), createdAt, createdAt]
  );

  const request = await createPasswordResetRequest(context.db, USERNAME);
  rawToken = request.token ?? "";
  expect(request.created).toBe(true);
});

afterAll(() => {
  context.cleanup();
});

beforeEach(() => {
  createSessionMock.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("F21 reset link route", () => {
  it("opens a short-lived session and stores the HttpOnly reset cookie", async () => {
    const response = await GET(
      new NextRequest(`http://localhost:3000/recuperar/${rawToken}`),
      { params: Promise.resolve({ token: rawToken }) }
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/?cuenta=cambiar-password&reset=1"
    );

    const setCookie = setCookieHeader(response);
    expect(setCookie).toContain(`nac_reset=${rawToken}`);
    expect(setCookie.toLowerCase()).toContain("httponly");
    expect(setCookie.toLowerCase()).toContain("samesite=lax");

    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(createSessionMock).toHaveBeenCalledWith(PROFILE_ID, {
      ttlSeconds: PASSWORD_RESET_TTL_MINUTES * 60,
    });
  });

  it("redirects an invalid token back to the request page", async () => {
    const response = await GET(
      new NextRequest("http://localhost:3000/recuperar/invalid-token"),
      { params: Promise.resolve({ token: "invalid-token" }) }
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/recuperar?error=invalid"
    );
    expect(createSessionMock).not.toHaveBeenCalled();
  });

  it("keeps reset redirects on the configured site domain", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://necocheaarenacenter.com.ar");

    const valid = await GET(
      new NextRequest(`http://localhost:3000/recuperar/${rawToken}`),
      { params: Promise.resolve({ token: rawToken }) }
    );
    expect(valid.status).toBe(307);
    expect(valid.headers.get("location")).toBe(
      "https://necocheaarenacenter.com.ar/?cuenta=cambiar-password&reset=1"
    );
    expect(valid.headers.get("location")).not.toContain("localhost");

    const invalid = await GET(
      new NextRequest("http://localhost:3000/recuperar/invalid-token"),
      { params: Promise.resolve({ token: "invalid-token" }) }
    );
    expect(invalid.status).toBe(307);
    expect(invalid.headers.get("location")).toBe(
      "https://necocheaarenacenter.com.ar/recuperar?error=invalid"
    );
  });
});
