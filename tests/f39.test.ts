import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PasswordInput } from "../app/password-input";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL("../" + relative, import.meta.url)), "utf8");
}

describe("F39 password visibility toggle component", () => {
  it("renders an accessible toggle button without remounting the input", () => {
    const source = readSource("app/password-input.tsx");
    expect(source.includes('"use client"')).toBe(true);
    expect(source.match(/<input/g)).toHaveLength(1);
    expect(source.includes('type={visible ? "text" : "password"}')).toBe(true);
    expect(source.includes('type="button"')).toBe(true);
    expect(source.includes("Mostrar contraseña")).toBe(true);
    expect(source.includes("Ocultar contraseña")).toBe(true);
    expect(source.includes("aria-label={toggleLabel}")).toBe(true);
    expect(source.includes("aria-pressed={visible}")).toBe(true);
    expect(source.includes("aria-controls={inputId}")).toBe(true);
    expect(source.includes("aria-hidden=\"true\"")).toBe(true);
    expect(source.match(/<svg/g)?.length).toBeGreaterThanOrEqual(2);
    expect(source.includes("{...props}")).toBe(true);
    expect(source.includes("ref={inputRef}")).toBe(true);
    expect(source.includes("useId")).toBe(true);
    expect(source.includes("setSelectionRange")).toBe(true);
    expect(source.includes("onMouseDown={(event) => event.preventDefault()}")).toBe(true);
    expect(source.includes("className={className ? `password-input__field ${className}` : \"password-input__field\"}")).toBe(true);
    expect(source.includes("event.preventDefault()")).toBe(true);
  });

  it("renders the password input with the toggle contract in SSR markup", () => {
    const html = renderToStaticMarkup(
      createElement(PasswordInput, {
        name: "password",
        autoComplete: "current-password",
        placeholder: "Tu contraseña",
        required: true,
        minLength: 8,
        maxLength: 128,
      })
    );
    expect(html).toContain('type="password"');
    expect(html).toContain('name="password"');
    expect(html.toLowerCase()).toContain('autocomplete="current-password"');
    expect(html).toContain('placeholder="Tu contraseña"');
    expect(html.toLowerCase()).toContain('minlength="8"');
    expect(html.toLowerCase()).toContain('maxlength="128"');
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-label="Mostrar contraseña"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toMatch(/aria-controls="[^"]+"/);
    expect(html).toContain("<svg");
    expect(html.includes("Ocultar contraseña")).toBe(false);
  });

  it("replaces every public password input and keeps its names and validation props", () => {
    const expectations: Array<[string, number, string[]]> = [
      ["app/auth-form.tsx", 1, ['name="password"', 'autoComplete={isRegister ? "new-password" : "current-password"}', "maxLength={128}", "required"]],
      ["app/cuenta/change-password-form.tsx", 3, ['name="current_password"', 'name="new_password"', 'name="repeat_password"', 'autoComplete="current-password"', 'autoComplete="new-password"', "minLength={8}", "maxLength={128}", "required"]],
      ["app/cuenta/cambiar-password/forced-change-password-form.tsx", 2, ['name="new_password"', 'name="repeat_password"', 'autoComplete="new-password"', "minLength={8}", "required"]],
      ["app/recuperar/reset-password-form.tsx", 2, ['name="new_password"', 'name="repeat_password"', 'autoComplete="new-password"', "minLength={8}", "maxLength={128}", "required"]],
    ];

    for (const [file, count, tokens] of expectations) {
      const source = readSource(file);
      expect(source.includes("PasswordInput"), file).toBe(true);
      expect(source.includes('type="password"'), file).toBe(false);
      expect(source.match(/<PasswordInput/g)?.length, file).toBe(count);
      for (const token of tokens) {
        expect(source.includes(token), `${file}: ${token}`).toBe(true);
      }
    }

    const forced = readSource("app/cuenta/cambiar-password/forced-change-password-form.tsx");
    expect(forced.includes("current_password")).toBe(false);
  });

  it("adds public toggle styles with positioning, padding and focus ring", () => {
    const css = readSource("app/globals.css");
    expect(css.includes(".password-input {")).toBe(true);
    expect(css.includes(".password-input .password-input__field")).toBe(true);
    expect(css.includes("padding-right: 44px")).toBe(true);
    expect(css.includes(".password-input__toggle {")).toBe(true);
    expect(css.includes("position: absolute")).toBe(true);
    expect(css.includes(".password-input__toggle:focus-visible")).toBe(true);
    expect(css.includes("outline: 2px solid var(--accent)")).toBe(true);
  });

  it("uses the admin PasswordInput in CreateUserModal with admin styles", () => {
    const component = readSource("admin/src/components/PasswordInput.tsx");
    expect(component.match(/<input/g)).toHaveLength(1);
    expect(component.includes('type={visible ? "text" : "password"}')).toBe(true);
    expect(component.includes('type="button"')).toBe(true);
    expect(component.includes("Mostrar contraseña")).toBe(true);
    expect(component.includes("Ocultar contraseña")).toBe(true);
    expect(component.includes("aria-label={toggleLabel}")).toBe(true);
    expect(component.includes("aria-pressed={visible}")).toBe(true);
    expect(component.includes("aria-controls={inputId}")).toBe(true);
    expect(component.match(/<svg/g)?.length).toBeGreaterThanOrEqual(2);
    expect(component.includes("{...props}")).toBe(true);
    expect(component.includes("setSelectionRange")).toBe(true);
    expect(component.includes("onMouseDown={(event) => event.preventDefault()}")).toBe(true);

    const modal = readSource("admin/src/components/CreateUserModal.tsx");
    expect(modal.includes('import { PasswordInput } from "./PasswordInput";')).toBe(true);
    expect(modal.includes("<PasswordInput")).toBe(true);
    expect(modal.includes('type="password"')).toBe(false);
    expect(modal.includes("value={password}")).toBe(true);
    expect(modal.includes("minLength={8}")).toBe(true);
    expect(modal.includes("maxLength={128}")).toBe(true);
    expect(modal.includes('autoComplete="new-password"')).toBe(true);
    expect(modal.includes("setPassword(event.target.value)")).toBe(true);

    const css = readSource("admin/src/styles.css");
    expect(css.includes(".password-input {")).toBe(true);
    expect(css.includes(".password-input .password-input__field")).toBe(true);
    expect(css.includes("padding-right: 44px")).toBe(true);
    expect(css.includes(".password-input__toggle {")).toBe(true);
    expect(css.includes(".password-input__toggle:focus-visible")).toBe(true);

  });
});

