import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

describe("F14 post-login landing", () => {
  it("sends a normal sign-in to home and keeps the forced change branch", () => {
    const source = readSource("app/auth/actions.ts");
    expect(source.includes('mustChangePassword ? "/?cuenta=cambiar-password" : "/"')).toBe(true);
    expect(source.includes('mustChangePassword ? "/cuenta/cambiar-password" : "/cuenta"')).toBe(
      false
    );
  });

  it("redirects email confirmation by mustChangePassword to the forced change or home", () => {
    const source = readSource("app/auth/welcome/actions.ts");
    expect(source.includes("consumeWelcomeToken")).toBe(true);
    expect(source.includes("consumeEmailVerificationToken")).toBe(true);
    expect(source.includes("mustChangePassword")).toBe(true);
    expect(source.includes('mustChangePassword ? "/?cuenta=cambiar-password" : "/"')).toBe(true);
  });

  it("selects must_change_password inside the email verification transaction", () => {
    const source = readSource("lib/auth/session.ts");
    const start = source.indexOf("export async function consumeEmailVerificationToken");
    const end = source.indexOf("export async function createSession");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const consume = source.slice(start, end);
    expect(consume.includes("email_verification_tokens")).toBe(true);
    expect(consume.includes("must_change_password")).toBe(true);
    expect(consume.includes("mustChangePassword")).toBe(true);
  });
});

describe("F14 profile intro copy", () => {
  it("removes the welcome line and keeps a neutral profile heading", () => {
    const source = readSource("app/cuenta/account-profile.tsx");
    expect(source.includes("Tu cuenta está lista")).toBe(false);
    expect(source.includes("Tu perfil")).toBe(true);
    expect(source.includes("<h1>Hola, <span>{profile.username}</span>.</h1>")).toBe(true);
  });
});
