import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function readSource(relative: string) {
  return readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), "utf8");
}

describe("F20 account panel over the home", () => {
  it("routes normal and forced logins to the home panel query", () => {
    const actions = readSource("app/auth/actions.ts");
    expect(actions.includes('redirect(mustChangePassword ? "/?cuenta=cambiar-password" : "/");')).toBe(
      true
    );
    expect(actions.includes('"/cuenta/cambiar-password" : "/"')).toBe(false);

    const welcome = readSource("app/auth/welcome/actions.ts");
    expect(
      welcome.includes('mustChangePassword ? "/?cuenta=cambiar-password" : "/"')
    ).toBe(true);
  });

  it("redirects the old account pages into the panel query", () => {
    const account = readSource("app/cuenta/page.tsx");
    expect(account.includes('"/?cuenta=perfil"')).toBe(true);
    expect(account.includes('"/?cuenta=cambiar-password"')).toBe(true);
    expect(account.includes("getCurrentProfile")).toBe(true);

    const change = readSource("app/cuenta/cambiar-password/page.tsx");
    expect(change.includes('redirect("/?cuenta=cambiar-password")')).toBe(true);
    expect(change.includes('redirect("/?cuenta=perfil")')).toBe(true);

    const reservations = readSource("app/cuenta/reservas/page.tsx");
    expect(reservations.includes('redirect("/?cuenta=reservas")')).toBe(true);
  });

  it("reads the cuenta query on the home and opens the panel", () => {
    const page = readSource("app/page.tsx");
    expect(page.includes("cuenta?: string")).toBe(true);
    expect(page.includes('cuenta === "perfil"')).toBe(true);
    expect(page.includes('cuenta === "reservas"')).toBe(true);
    expect(page.includes('cuenta === "cambiar-password"')).toBe(true);
    expect(page.includes("accountView = \"cambiar-password\"")).toBe(true);
    expect(page.includes("initialAccountView={accountView}")).toBe(true);
  });

  it("keeps the panel accessible from the header and closes back to the home URL", () => {
    const dialog = readSource("app/auth-dialog.tsx");
    expect(dialog.includes("initialAccountView")).toBe(true);
    expect(dialog.includes("useRouter")).toBe(true);
    expect(dialog.includes('router.replace("/", { scroll: false })')).toBe(true);
    expect(dialog.includes('window.location.search).has("cuenta")')).toBe(true);
    expect(dialog.includes("initialView={accountView}")).toBe(true);
  });

  it("supports the forced password change inside the panel and returns to the profile tab", () => {
    const panel = readSource("app/cuenta/account-panel.tsx");
    expect(panel.includes("export type AccountPanelView")).toBe(true);
    expect(panel.includes("forcedPasswordChange")).toBe(true);
    expect(panel.includes("ForcedChangePasswordForm")).toBe(true);
    expect(panel.includes('event.key === "Escape"')).toBe(true);
    expect(panel.includes("event.target === event.currentTarget")).toBe(true);
    expect(panel.includes('document.body.style.overflow = "hidden"')).toBe(true);

    const actions = readSource("app/cuenta/actions.ts");
    expect(actions.includes('redirect("/?cuenta=perfil")')).toBe(true);
  });
});

describe("F20 Juegos anchors the platform catalog", () => {
  it("points the header Juegos link at #catalogo", () => {
    const page = readSource("app/page.tsx");
    expect(page.includes("<NavScrollSpy />")).toBe(true);
    const nav = readSource("app/nav-scrollspy.tsx");
    expect(nav.includes('href="#catalogo"')).toBe(true);
    expect(nav.includes("Juegos")).toBe(true);
    expect(nav.includes('href="#juegos"')).toBe(false);
  });

  it("puts the anchor on the platform grid below the platform notice", () => {
    const catalog = readSource("app/game-catalog.tsx");
    const notice = catalog.indexOf("game-platform-notice");
    const anchor = catalog.indexOf('id="catalogo"');
    expect(notice).toBeGreaterThan(-1);
    expect(anchor).toBeGreaterThan(notice);
    expect(catalog.includes('aria-label="Los cinco juegos con más favoritos"')).toBe(false);
    expect(catalog.includes("rail-hint")).toBe(false);
    expect(catalog.includes("popularGames")).toBe(false);
  });

  it("adds scroll margin for the fixed header on desktop and mobile", () => {
    const css = readSource("app/globals.css");
    expect(css.includes("#catalogo")).toBe(true);
    const anchorRules = css.match(/#catalogo \{/g) ?? [];
    expect(anchorRules.length).toBeGreaterThanOrEqual(2);
  });
});