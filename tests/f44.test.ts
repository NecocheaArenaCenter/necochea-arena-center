import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PasswordInput } from "../app/password-input";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL("../" + relative, import.meta.url)), "utf8");
}

function inputBlock(source: string, name: string) {
  const blocks = source.match(/<input\b[\s\S]*?\/>/g) ?? [];
  const block = blocks.find((candidate) => candidate.includes(`name="${name}"`));
  if (!block) throw new Error(`input ${name} not found`);
  return block;
}

describe("F44 mobile keyboard hardening for auth inputs", () => {
  it("disables autocapitalize, autocorrect and spellcheck on the login identifier input", () => {
    const source = readSource("app/auth-form.tsx");
    const identifier = inputBlock(source, "identifier");
    expect(identifier).toContain('autoCapitalize="none"');
    expect(identifier).toContain('autoCorrect="off"');
    expect(identifier).toContain("spellCheck={false}");
    expect(identifier).toContain('autoComplete="username"');
  });

  it("disables autocapitalize, autocorrect and spellcheck on the register username and email inputs", () => {
    const source = readSource("app/auth-form.tsx");
    const username = inputBlock(source, "username");
    expect(username).toContain('autoCapitalize="none"');
    expect(username).toContain('autoCorrect="off"');
    expect(username).toContain("spellCheck={false}");
    expect(username).toContain('autoComplete="username"');

    const email = inputBlock(source, "email");
    expect(email).toContain('autoCapitalize="none"');
    expect(email).toContain('autoCorrect="off"');
    expect(email).toContain("spellCheck={false}");
    expect(email).toContain('autoComplete="email"');
  });

  it("leaves fullName and phone inputs untouched", () => {
    const source = readSource("app/auth-form.tsx");
    for (const name of ["fullName", "phoneArea", "phoneNumber"]) {
      const block = inputBlock(source, name);
      expect(block.includes("autoCapitalize"), name).toBe(false);
      expect(block.includes("autoCorrect"), name).toBe(false);
      expect(block.includes("spellCheck"), name).toBe(false);
    }
  });

  it("sets keyboard-safe defaults on PasswordInput unless overridden", () => {
    const source = readSource("app/password-input.tsx");
    expect(source).toContain('autoCapitalize = "none"');
    expect(source).toContain('autoCorrect = "off"');
    expect(source).toContain("spellCheck = false");
    expect(source.includes("{...props}")).toBe(true);
    expect(source.includes("autoCapitalize={autoCapitalize}")).toBe(true);
    expect(source.includes("autoCorrect={autoCorrect}")).toBe(true);
    expect(source.includes("spellCheck={spellCheck}")).toBe(true);
    expect(source.includes('type={visible ? "text" : "password"}')).toBe(true);
    expect(source.includes("setSelectionRange")).toBe(true);
  });

  it("renders the password defaults in SSR markup", () => {
    const html = renderToStaticMarkup(
      createElement(PasswordInput, {
        name: "password",
        autoComplete: "current-password",
        required: true,
      })
    );
    const lower = html.toLowerCase();
    expect(lower).toContain('autocapitalize="none"');
    expect(lower).toContain('autocorrect="off"');
    expect(lower).toContain('spellcheck="false"');
    expect(lower).toContain('type="password"');
    expect(lower).toContain('name="password"');
    expect(lower).toContain('autocomplete="current-password"');
    expect(html).toContain('aria-label="Mostrar contraseña"');
  });

  it("allows callers to override the password input defaults", () => {
    const html = renderToStaticMarkup(
      createElement(PasswordInput, {
        name: "password",
        autoCapitalize: "sentences",
        autoCorrect: "on",
        spellCheck: true,
      })
    );
    const lower = html.toLowerCase();
    expect(lower).toContain('autocapitalize="sentences"');
    expect(lower).toContain('autocorrect="on"');
    expect(lower).toContain('spellcheck="true"');
  });
});
