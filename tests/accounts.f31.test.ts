import { NextRequest } from "next/server";
import type { ReactElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseClient } from "../lib/db/driver";
import { createPasswordHash } from "../lib/auth/password";
import { buildWelcomeLink, createWelcomeToken } from "../lib/auth/welcome-token.mjs";
import { createTestDatabase, type TestDatabase } from "./helpers/test-db";

const dbRef = vi.hoisted(() => ({ db: null as DatabaseClient | null }));
const createSessionMock = vi.hoisted(() => vi.fn());
const consumeEmailVerificationTokenMock = vi.hoisted(() => vi.fn());
const redirectMock = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  })
);

vi.mock("@/lib/db/client", () => ({
  getDatabase: () => dbRef.db,
}));

vi.mock("@/lib/auth/session", () => ({
  createSession: createSessionMock,
  consumeEmailVerificationToken: consumeEmailVerificationTokenMock,
}));

vi.mock("next/navigation", () => ({
  redirect: redirectMock,
}));

import WelcomePage, { metadata } from "../app/auth/welcome/page";
import { activateWelcomeAction } from "../app/auth/welcome/actions";
import { GET as callbackGET } from "../app/auth/callback/route";

const CREATED_AT = "2030-01-01T00:00:00.000Z";
const SITE_URL = "https://necocheaarenacenter.com.ar";

type WelcomeContentProps = {
  searchParams: Promise<{ token?: string | string[] }>;
};

type WelcomePageElement = ReactElement<{
  children: {
    type: (props: WelcomeContentProps) => Promise<ReactElement>;
    props: WelcomeContentProps;
  };
}>;

let context: TestDatabase;

async function insertPendingAccount(
  suffix: string,
  options: { mustChangePassword?: boolean } = {}
): Promise<{ profileId: string; username: string; email: string }> {
  const profileId = `p-f31-${suffix}`;
  const username = `f31_${suffix}`;
  const email = `f31_${suffix}@example.com`;

  await context.db.execute(
    `INSERT INTO profiles (id, username, full_name, phone, role, is_demo, created_at)
     VALUES (?, ?, ?, ?, 'user', 0, ?)`,
    [profileId, username, `F31 ${suffix}`, "+5492262217319", CREATED_AT]
  );
  await context.db.execute(
    `INSERT INTO auth_accounts
       (profile_id, email, password_hash, email_verified_at, must_change_password, created_at)
     VALUES (?, ?, ?, NULL, ?, ?)`,
    [
      profileId,
      email,
      await createPasswordHash("oldpass123"),
      options.mustChangePassword ? 1 : 0,
      CREATED_AT,
    ]
  );

  return { profileId, username, email };
}

async function insertWelcomeToken(profileId: string) {
  const token = createWelcomeToken();
  await context.db.execute(
    `INSERT INTO welcome_tokens
       (id, profile_id, token_hash, expires_at, used_at, sent_at, created_at)
     VALUES (?, ?, ?, ?, NULL, NULL, ?)`,
    [token.id, profileId, token.tokenHash, token.expiresAt, token.createdAt]
  );
  return token;
}

async function accountState(profileId: string, tokenId?: string) {
  const profile = await context.db.execute({
    sql: "SELECT phone_verified_at FROM profiles WHERE id = ?",
    args: [profileId],
  });
  const account = await context.db.execute({
    sql: "SELECT email_verified_at FROM auth_accounts WHERE profile_id = ?",
    args: [profileId],
  });
  const token = tokenId
    ? await context.db.execute({
        sql: "SELECT used_at FROM welcome_tokens WHERE id = ?",
        args: [tokenId],
      })
    : null;
  return {
    phoneVerifiedAt: profile.rows[0]?.phone_verified_at ?? null,
    emailVerifiedAt: account.rows[0]?.email_verified_at ?? null,
    usedAt: token?.rows[0]?.used_at ?? null,
  };
}

function collectStrings(node: unknown, found: string[] = [], seen = new WeakSet<object>()): string[] {
  if (typeof node === "string") {
    found.push(node);
    return found;
  }
  if (typeof node === "number") {
    found.push(String(node));
    return found;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectStrings(item, found, seen);
    return found;
  }
  if (node && typeof node === "object") {
    if (seen.has(node)) return found;
    seen.add(node);
    const props = (node as { props?: Record<string, unknown> }).props;
    if (props) {
      if (typeof props.value === "string") found.push(props.value);
      if (props.children !== undefined) collectStrings(props.children, found, seen);
    }
  }
  return found;
}

function tokenForm(token: string) {
  const form = new FormData();
  form.set("token", token);
  return form;
}

beforeAll(async () => {
  context = await createTestDatabase();
  dbRef.db = context.db;
});

afterAll(() => {
  context.cleanup();
});

beforeEach(() => {
  createSessionMock.mockClear();
  redirectMock.mockClear();
  consumeEmailVerificationTokenMock.mockReset();
  consumeEmailVerificationTokenMock.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("F31 welcome link and legacy callback", () => {
  it("builds the welcome confirmation link", () => {
    const link = buildWelcomeLink(SITE_URL, "tok en/with+chars");
    expect(link.startsWith(SITE_URL + "/auth/welcome?token=")).toBe(true);
    expect(new URL(link).searchParams.get("token")).toBe("tok en/with+chars");
  });

  it("redirects legacy callback requests to the domain confirmation page without consuming", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE_URL);
    const account = await insertPendingAccount("legacy");
    const token = await insertWelcomeToken(account.profileId);

    const response = await callbackGET(
      new NextRequest(`http://localhost:3000/auth/callback?token=${encodeURIComponent(token.token)}`)
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      `${SITE_URL}/auth/welcome?token=${encodeURIComponent(token.token)}`
    );
    expect(response.headers.get("location")).not.toContain("localhost");
    expect(createSessionMock).not.toHaveBeenCalled();
    expect(await accountState(account.profileId, token.id)).toEqual({
      phoneVerifiedAt: null,
      emailVerifiedAt: null,
      usedAt: null,
    });
  });

  it("redirects a legacy callback without token to the domain login error", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE_URL);
    const response = await callbackGET(
      new NextRequest("http://localhost:3000/auth/callback")
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      `${SITE_URL}/login?error=confirmation`
    );
    expect(response.headers.get("location")).not.toContain("localhost");
  });
});

describe("F31 welcome confirmation page", () => {
  it("renders the confirmation button and does not consume the token on GET", async () => {
    const account = await insertPendingAccount("page");
    const token = await insertWelcomeToken(account.profileId);

    const page = WelcomePage({
      searchParams: Promise.resolve({ token: token.token }),
    }) as unknown as WelcomePageElement;
    const content = page.props.children;
    const rendered = await content.type(content.props);
    const text = collectStrings(rendered).join("\n");

    expect(text).toContain("Activar mi cuenta");
    expect(text).toContain(token.token);
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
    expect(await accountState(account.profileId, token.id)).toEqual({
      phoneVerifiedAt: null,
      emailVerifiedAt: null,
      usedAt: null,
    });

    await expect(activateWelcomeAction(tokenForm(token.token))).rejects.toThrow(
      "NEXT_REDIRECT:/"
    );
    expect(createSessionMock).toHaveBeenCalledWith(account.profileId);
  });

  it("redirects a missing token to the relative login error", async () => {
    const page = WelcomePage({ searchParams: Promise.resolve({}) }) as unknown as WelcomePageElement;
    const content = page.props.children;
    await expect(content.type(content.props)).rejects.toThrow(
      "NEXT_REDIRECT:/login?error=confirmation"
    );
    expect(redirectMock).toHaveBeenCalledWith("/login?error=confirmation");
  });
});

describe("F31 welcome activation action", () => {
  it("consumes the token, marks the account verified, creates a session and redirects home", async () => {
    const account = await insertPendingAccount("activate");
    const token = await insertWelcomeToken(account.profileId);

    await expect(activateWelcomeAction(tokenForm(token.token))).rejects.toThrow(
      "NEXT_REDIRECT:/"
    );

    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(createSessionMock).toHaveBeenCalledWith(account.profileId);
    const state = await accountState(account.profileId, token.id);
    expect(state.phoneVerifiedAt).not.toBeNull();
    expect(state.emailVerifiedAt).not.toBeNull();
    expect(state.usedAt).not.toBeNull();
  });

  it("sends must_change_password accounts to the forced password change", async () => {
    const account = await insertPendingAccount("change", { mustChangePassword: true });
    const token = await insertWelcomeToken(account.profileId);

    await expect(activateWelcomeAction(tokenForm(token.token))).rejects.toThrow(
      "NEXT_REDIRECT:/?cuenta=cambiar-password"
    );
    expect(createSessionMock).toHaveBeenCalledWith(account.profileId);
  });

  it("rejects invalid and already-used tokens", async () => {
    await expect(activateWelcomeAction(tokenForm("not-a-token"))).rejects.toThrow(
      "NEXT_REDIRECT:/login?error=confirmation"
    );
    expect(createSessionMock).not.toHaveBeenCalled();

    const account = await insertPendingAccount("used");
    const token = await insertWelcomeToken(account.profileId);
    await expect(activateWelcomeAction(tokenForm(token.token))).rejects.toThrow(
      "NEXT_REDIRECT:/"
    );
    createSessionMock.mockClear();

    await expect(activateWelcomeAction(tokenForm(token.token))).rejects.toThrow(
      "NEXT_REDIRECT:/login?error=confirmation"
    );
    expect(createSessionMock).not.toHaveBeenCalled();
  });

  it("rejects a concurrent second submit (double click)", async () => {
    const account = await insertPendingAccount("double");
    const token = await insertWelcomeToken(account.profileId);

    const results = await Promise.allSettled([
      activateWelcomeAction(tokenForm(token.token)),
      activateWelcomeAction(tokenForm(token.token)),
    ]);
    const messages = results.map((result) =>
      result.status === "rejected" ? String(result.reason) : "resolved"
    );

    expect(messages.sort()).toEqual(
      ["Error: NEXT_REDIRECT:/", "Error: NEXT_REDIRECT:/login?error=confirmation"].sort()
    );
    expect(createSessionMock).toHaveBeenCalledTimes(1);
    expect(createSessionMock).toHaveBeenCalledWith(account.profileId);
  });

  it("redirects a missing form token to the login error", async () => {
    await expect(activateWelcomeAction(new FormData())).rejects.toThrow(
      "NEXT_REDIRECT:/login?error=confirmation"
    );
    expect(createSessionMock).not.toHaveBeenCalled();
  });
});
